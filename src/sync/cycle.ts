import type { Store } from "../store/store.ts";
import type { EventHub } from "../hub/events.ts";
import type { GitHubClient } from "./github.ts";
import { itemsQuery, searchSince } from "./github.ts";
import type { CycleReport, FieldMap, FieldName, GhIssue, Json, Link, SyncStatus } from "../shared/types.ts";

/** How many cycles GET /sync keeps in `recent`. */
export const RECENT_CYCLES = 12;
import { ISSUE_FIELDS, PROJECT_FIELDS, isFieldName } from "../shared/types.ts";
import { GitHubError, ScopeError } from "../shared/errors.ts";
import { ghFieldMap } from "./fields.ts";
import { diffIssue } from "./diff.ts";
import { canonLink, linkKey, mergeLinks } from "./links.ts";
import { coalesce, type Push } from "./coalesce.ts";
import { applyGuard } from "./guard.ts";
import { labelsStale, noteUnlistedLabels, saveRepoMeta } from "./init.ts";
import { conflictComment, findIssueMarker, withIssueMarker } from "./markers.ts";

export interface Clock { now(): Date; sleep(ms: number): Promise<void> }
export interface CycleDeps {
  store: Store; gh: GitHubClient; events: EventHub; clock: Clock; hubLogin: string;
  log?: (line: Record<string, unknown>) => void;
  /** How long until the next cycle; used for nextTryAt of transient failures. */
  intervalMs?: number;
}

export const MUTATION_GAP_MS = 1000;
export const BUDGET_FLOOR = 0.1;
const HUB_ONLY: FieldName[] = ["Worker", "Created by"];
const ISSUE_LEVEL = ISSUE_FIELDS.filter((f) => f !== "state" && f !== "stateReason") as FieldName[];

class StopPushing extends Error {}

/** One sync cycle: budget → pull → diff → push → settle → broadcast. */
export async function runCycle(deps: CycleDeps, opts: { force?: boolean; dryRun?: boolean } = {}): Promise<CycleReport> {
  const { store, gh, clock, hubLogin } = deps;
  const log = deps.log ?? ((l) => console.log(JSON.stringify(l)));
  const startedAt = clock.now().toISOString();
  const points0 = gh.pointsUsed();
  const report: CycleReport = { startedAt, finishedAt: startedAt, pulled: 0, pushed: 0, held: 0, failed: 0, conflicts: 0, points: 0 };
  const finish = () => {
    report.finishedAt = clock.now().toISOString();
    report.points = gh.pointsUsed() - points0;
    if (!opts.dryRun) {
      store.meta.set("lastCycle", JSON.stringify(report));
      const recent = JSON.parse(store.meta.get("recentCycles") ?? "[]") as SyncStatus["recent"];
      const entry = { at: report.startedAt, durationMs: Date.parse(report.finishedAt) - Date.parse(report.startedAt), points: report.points, pushed: report.pushed, pulled: report.pulled };
      store.meta.set("recentCycles", JSON.stringify([entry, ...recent].slice(0, RECENT_CYCLES)));
    }
    log({ msg: "cycle", ...report });
    return report;
  };
  const pause = (reason: "budget" | "unreachable", error?: string) => {
    report.paused = reason;
    if (!store.meta.get("pausedSince")) store.meta.set("pausedSince", startedAt);
    store.meta.set("pausedReason", reason);
    log({ level: "warn", msg: "sync paused", reason, error });
    return finish();
  };
  const publish = (type: "issue.updated" | "issue.created" | "comment.created" | "comment.updated" | "comment.deleted", id: string, by: string | null = null) => {
    const issue = store.getIssue(id);
    if (issue) deps.events.publish(type, { issue: store.view(issue) as unknown as Json, by });
  };

  // 1. Budget
  try {
    const rl = await gh.rateLimit();
    if (rl.remaining < rl.limit * BUDGET_FLOOR) return pause("budget");
    store.meta.set("budget", JSON.stringify(rl));
  } catch (e) {
    if (e instanceof GitHubError && !e.permanent) return pause("unreachable", e.message);
    throw e;
  }

  // 2–4. Pull: items scan, search, details of the union
  const detailed = new Map<string, GhIssue>(); // hub id → snapshot
  const read = new Set<string>(); // hub ids of every issue whose details came back, new ones included
  try {
    const lastItems = store.meta.get("lastItemsPull");
    const lastSearch = store.meta.get("lastSearchPull");
    const want = new Set<string>();
    const seen = new Map<string, string>(); // node → item timestamp
    let after: string | null = null;
    do {
      const page = await gh.listItems({ query: lastItems ? itemsQuery(lastItems) : undefined, after });
      for (const it of page.items) {
        const known = store.findByNode(it.issueNodeId);
        if (known && store.seenAt(known.id) === it.updatedAt && !store.isGone(known.id)) continue;
        if (!store.worthReading(it.issueNodeId, it.assignees)) continue; // someone else's: no details read
        want.add(it.issueNodeId);
        seen.set(it.issueNodeId, it.updatedAt);
      }
      after = page.endCursor;
    } while (after);
    // Open PRs saved before they carried a node id are never in the refresh: detail their issues once (converges).
    const noIds = store.prsWithoutIds();
    for (const n of noIds) want.add(n);
    if (lastSearch) {
      let sAfter: string | null = null;
      do {
        const page = await gh.searchIssues(searchSince(lastSearch), sAfter);
        for (const h of page.items) if (store.worthReading(h.nodeId, h.assignees)) want.add(h.nodeId);
        sAfter = page.endCursor;
      } while (sAfter);
    }
    const snaps = want.size ? await gh.issueDetails([...want]) : [];
    const back = new Set(snaps.map((s) => s.nodeId));
    store.missedPrsWithoutIds(noIds.filter((n) => !back.has(n)));
    for (const s of snaps) {
      while (s.commentsEndCursor) {
        const more = await gh.moreComments(s.nodeId, s.commentsEndCursor);
        s.comments.push(...more.comments);
        s.commentsEndCursor = more.endCursor;
      }
      const id = pullOne(deps, s, publish, log, report);
      const known = id ?? store.findByNode(s.nodeId)?.id;
      if (known) read.add(known);
      if (id) {
        detailed.set(id, s);
        const ts = seen.get(s.nodeId);
        if (ts) store.setSeen(id, ts);
      }
    }
    if (labelsStale(store, snaps)) { saveRepoMeta(store, await gh.repoMeta()); noteUnlistedLabels(store, snaps); }
    try { await refreshOpenPrs(deps, read, publish, log, report); } catch (e) {
      // A permanent answer about the refresh (an odd node, a schema change) must not stop the sync; transient ones pause.
      if (!(e instanceof GitHubError) || !e.permanent) throw e;
      log({ level: "error", msg: "pr refresh failed", error: e.message, permanent: true });
    }
    store.meta.set("lastItemsPull", startedAt);
    store.meta.set("lastSearchPull", startedAt);
  } catch (e) {
    if (e instanceof GitHubError && !e.permanent) return pause("unreachable", e.message);
    throw e;
  }
  store.meta.set("pausedSince", null);
  store.meta.set("pausedReason", null);

  // Conflicts and settles for detailed issues (pulls were applied in pullOne).
  const conflicts = new Map<string, { field: FieldName; gh: Json }[]>();
  for (const [id, snap] of detailed) {
    const cs = diffFor(store, id, snap).conflicts;
    if (cs.length) { conflicts.set(id, cs.map((c) => ({ field: c.field, gh: c.gh }))); report.conflicts += cs.length; }
  }

  // 5. Push
  const nextTryAt = new Date(clock.now().getTime() + (deps.intervalMs ?? 300_000)).toISOString();
  const pending = () => store.pendingChanges().filter((c) => !store.isGone(c.issue));
  const settleDropped = (ids: number[]) => { if (!opts.dryRun) store.markChanges(ids, "pushed"); };
  const base = (issue: string, f: FieldName) => store.base(issue, f);

  if (opts.dryRun) {
    const plan = combineState(store, coalesce(pending(), base));
    const { send, held } = applyGuard(plan, { force: !!opts.force });
    report.planned = send.map((p) => describe(store, p));
    report.held = held.length;
    for (const [id, cs] of conflicts) report.planned.push(`${label(store, id)} conflict comment (${cs.map((c) => c.field).join(", ")})`);
    return finish();
  }

  let sent = 0;
  const mutate = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (sent++ > 0) await clock.sleep(MUTATION_GAP_MS);
    return fn();
  };
  const pushedIssues = new Set<string>();
  /** Runs one push; maps failures onto its changes. Transient failures stop the rest of the cycle's pushes. */
  const attempt = async (p: Push, fn: () => Promise<void>) => {
    try {
      await fn();
      store.markChanges(p.changeIds, "pushed");
      report.pushed++;
      pushedIssues.add(p.issue);
      log({ dir: "push", issue: p.issue, field: p.field, value: p.value, changes: p.changeIds });
    } catch (e) {
      if (e instanceof StopPushing) throw e;
      const permanent = e instanceof ScopeError || (e instanceof GitHubError && e.permanent) || !(e instanceof GitHubError);
      const msg = (e as Error).message;
      if (permanent) { store.markChanges(p.changeIds, "failed", msg); report.failed++; pushedIssues.add(p.issue); }
      else store.markChanges(p.changeIds, "pending", msg, { nextTryAt });
      log({ level: permanent ? "error" : "warn", msg: "push failed", issue: p.issue, field: p.field, error: msg, permanent });
      if (!permanent) throw new StopPushing(msg);
    }
  };

  try {
    // 5a. Creates first: find the marker, else create; add to the Project; set fields.
    for (const p of coalesce(pending(), base).filter((x) => x.field === "create")) {
      await attempt(p, () => pushCreate(deps, p.issue, mutate));
    }
    // 5b. Everything else, coalesced against the bases the creates just settled.
    const pushes = combineState(store, coalesce(pending(), base, settleDropped));
    const { send, held } = applyGuard(pushes, { force: !!opts.force });
    report.held = held.length;
    for (const h of held) log({ level: "warn", msg: "held by guard", issue: h.issue, field: h.field });
    const byKind = (k: (p: Push) => boolean) => send.filter(k);
    const fieldPushes = byKind((p) => isFieldName(p.field) && p.field !== "state" && p.field !== "stateReason");
    // Issue-level fields of one issue share one updateIssue.
    const issueLevel = new Map<string, Push[]>();
    for (const p of fieldPushes) {
      if (ISSUE_LEVEL.includes(p.field as FieldName)) issueLevel.set(p.issue, [...(issueLevel.get(p.issue) ?? []), p]);
    }
    const doneGroups = new Set<string>();
    for (const p of fieldPushes) {
      const issue = store.getIssue(p.issue)!;
      if (!issue.nodeId) continue; // not on GitHub yet; its create is still pending
      if (ISSUE_LEVEL.includes(p.field as FieldName)) {
        if (doneGroups.has(p.issue)) continue;
        doneGroups.add(p.issue);
        const group = issueLevel.get(p.issue)!;
        const patch: FieldMap = {};
        for (const g of group) patch[g.field as FieldName] = g.value;
        const merged: Push = { issue: p.issue, field: group.map((g) => g.field).join(",") as Push["field"], value: patch as Json, changeIds: group.flatMap((g) => g.changeIds) };
        await attempt(merged, async () => {
          await mutate(() => gh.updateIssue(issue.nodeId!, patch));
          for (const g of group) store.setBase(p.issue, g.field as FieldName, g.value);
        });
      } else {
        if (!issue.itemId) continue;
        await attempt(p, async () => {
          await mutate(() => gh.setProjectField(issue.itemId!, p.field as FieldName, p.value));
          store.setBase(p.issue, p.field as FieldName, p.value);
        });
      }
    }
    // One conflict comment per issue per cycle, holding GitHub's values.
    for (const [id, cs] of conflicts) {
      const issue = store.getIssue(id)!;
      try {
        const c = await mutate(() => gh.addComment(issue.nodeId!, conflictComment(cs)));
        store.recordConflicts(id, cs.map((x) => ({ field: x.field, ghValue: x.gh, commentId: c.id })));
      } catch (e) {
        store.recordConflicts(id, cs.map((x) => ({ field: x.field, ghValue: x.gh, commentId: null })));
        if (e instanceof GitHubError && !e.permanent) throw new StopPushing(e.message);
      }
    }
    // Links: three-way merge per issue, for detailed issues and issues with queued link changes.
    await pushLinks(deps, detailed, send.filter((p) => p.field === "link"), mutate, attempt);
    // Comments, with marker dedupe already done by the pull.
    for (const p of send.filter((x) => x.field === "comment")) await pushComment(deps, p, mutate, attempt);
    // Closes and reopens (through the guard above).
    for (const p of send.filter((x) => x.field === "close" || x.field === "state")) {
      const issue = store.getIssue(p.issue)!;
      if (!issue.nodeId) continue;
      await attempt(p, async () => {
        if (p.field === "close") {
          const reason = ((p.value as { reason: string | null }).reason ?? "COMPLETED") as string;
          await mutate(() => gh.closeIssue(issue.nodeId!, reason));
          store.setBase(p.issue, "state", "CLOSED");
          store.setBase(p.issue, "stateReason", reason);
        } else {
          await mutate(() => gh.reopenIssue(issue.nodeId!));
          store.setBase(p.issue, "state", "OPEN");
          store.setBase(p.issue, "stateReason", issue.fields.stateReason ?? null);
        }
      });
    }
  } catch (e) {
    if (!(e instanceof StopPushing)) throw e;
  }

  // 6–7. Settle and broadcast
  store.touchAllMatched();
  for (const id of pushedIssues) publish("issue.updated", id);
  return finish();
}

// ---------------------------------------------------------------------------- pull

/** Applies one snapshot to the store. Returns the hub id, or null when the issue is not ours. */
export function pullOne(deps: Pick<CycleDeps, "store" | "hubLogin">, s: GhIssue, publish: (t: any, id: string, by?: string | null) => void, log: (l: Record<string, unknown>) => void, report: CycleReport): string | null {
  const { store, hubLogin } = deps;
  let hub = store.findByNode(s.nodeId);
  if (!hub) {
    // A hub-born issue whose create was sent but never recorded: trust the marker only from the hub's own login.
    const marker = s.author === hubLogin ? findIssueMarker(s.body) : null;
    const local = marker ? store.getIssue(marker) : null;
    if (local && !local.nodeId) {
      store.setGitHubIds(local.id, { nodeId: s.nodeId, number: s.number, itemId: s.itemId });
      log({ msg: "linked hub-born issue by marker", issue: local.id, number: s.number });
      return null; // its pending create finishes the job
    }
    if (!s.itemId) return null; // not on the board
    if (!store.inScope(s.assignees)) return null; // assigned to someone outside the scope
    const created = store.upsertFromGitHub(s, { asBase: true });
    report.pulled++;
    log({ dir: "pull", issue: created.id, field: "create" });
    publish("issue.created", created.id);
    return null;
  }
  const id = hub.id;
  const prsBefore = JSON.stringify(hub.prs);
  store.upsertFromGitHub(s, { asBase: false });
  const d = diffFor(store, id, s);
  // A PR's state, review or checks can change with nothing else on the issue: that alone is worth an update.
  let changed = JSON.stringify(s.prs) !== prsBefore;
  if (changed) log({ dir: "pull", issue: id, field: "prs" });
  if (Object.keys(d.pull).length) {
    store.applyPull(id, d.pull);
    for (const f of Object.keys(d.pull)) log({ dir: "pull", issue: id, field: f, value: d.pull[f as FieldName] });
    // Pending changes for a pulled field are no-ops now (hub was at base).
    supersede(store, id, Object.keys(d.pull) as FieldName[]);
    changed = true;
  }
  const ghMap = ghFieldMap(s);
  for (const f of d.settle) { store.setBase(id, f, ghMap[f] ?? null); supersede(store, id, [f]); }
  const cs = store.syncComments(id, s.comments, hubLogin, { complete: s.comments.length < 100 && !s.commentsEndCursor });
  for (const c of cs.created) { log({ dir: "pull", issue: id, field: "comment", comment: c.id }); publish("comment.created", id); }
  for (const c of cs.updated) { log({ dir: "pull", issue: id, field: "comment", comment: c.id, op: "edit" }); publish("comment.updated", id); }
  for (const c of cs.deleted) { log({ dir: "pull", issue: id, field: "comment", comment: c.id, op: "delete" }); publish("comment.deleted", id); }
  if (cs.created.length || cs.updated.length || cs.deleted.length) changed = true;
  // Links: the hub's view becomes the merge; the base becomes GitHub's current set, so the push phase
  // sends exactly the hub's own additions and removals (merge(G, R, G) = R).
  const B = store.linkBase(s.nodeId), H = store.getLinks(id), G = s.links.map(canonLink);
  if (keys(G) !== keys(B)) {
    const m = mergeLinks(B, H, G);
    store.putLinks(s.nodeId, m.result);
    store.setLinkBase(s.nodeId, G);
    if (keys(m.result) !== keys(H)) { changed = true; log({ dir: "pull", issue: id, field: "links" }); }
  }
  if (changed) { report.pulled++; publish("issue.updated", id); }
  return id;
}

/**
 * Reviews and checks change without touching the issue, so the incremental pull misses them: re-read every
 * open linked PR of the issues this cycle did not read details of, in one batched call, and publish only on a change.
 */
async function refreshOpenPrs(deps: Pick<CycleDeps, "store" | "gh">, read: ReadonlySet<string>, publish: (t: "issue.updated", id: string) => void, log: (l: Record<string, unknown>) => void, report: CycleReport) {
  const { store, gh } = deps;
  const open = store.openPrs().filter((o) => !read.has(o.issue));
  const ids = [...new Set(open.flatMap((o) => o.prs.filter((p) => p.state === "OPEN" && p.id).map((p) => p.id!)))];
  if (!ids.length) return;
  const fresh = new Map((await gh.pullStatus(ids)).filter((p) => p.id).map((p) => [p.id!, p]));
  for (const o of open) {
    const next = o.prs.map((p) => (p.id && fresh.has(p.id) ? fresh.get(p.id)! : p));
    if (store.setPrs(o.issue, next)) {
      log({ dir: "pull", issue: o.issue, field: "prs" });
      report.pulled++;
      publish("issue.updated", o.issue);
    }
  }
}

function keys(ls: Link[]) { return ls.map(canonLink).map(linkKey).sort().join("|"); }

/** Three-way diff of one issue, with the hub-only fields held at base (GitHub never moves them). */
function diffFor(store: Store, id: string, s: GhIssue) {
  const base = store.baseMap(id);
  const ghMap = ghFieldMap(s);
  for (const f of HUB_ONLY) ghMap[f] = base[f] ?? null;
  return diffIssue(base, store.fields(id), ghMap);
}

function supersede(store: Store, id: string, fields: FieldName[]) {
  const ids = store.pendingChanges().filter((c) => c.issue === id && fields.includes(c.field as FieldName)).map((c) => c.id);
  if (ids.length) store.markChanges(ids, "pushed");
}

// ---------------------------------------------------------------------------- push helpers

type Mutate = <T>(fn: () => Promise<T>) => Promise<T>;
type Attempt = (p: Push, fn: () => Promise<void>) => Promise<void>;

async function pushCreate(deps: CycleDeps, id: string, mutate: Mutate) {
  const { store, gh, hubLogin } = deps;
  let issue = store.getIssue(id)!;
  const f = issue.fields;
  if (!issue.nodeId) {
    const recent = await gh.recentIssues(50);
    const mine = recent.find((r) => r.author === hubLogin && findIssueMarker(r.body) === id);
    const made = mine ?? (await mutate(() => gh.createIssue({ title: String(f.title ?? ""), body: withIssueMarker(String(f.body ?? ""), id) })));
    store.setGitHubIds(id, { nodeId: made.nodeId, number: made.number });
    issue = store.getIssue(id)!;
  }
  if (!issue.itemId) {
    const { itemId } = await mutate(() => gh.addToProject(issue.nodeId!));
    store.setItem(id, itemId);
    issue = store.getIssue(id)!;
  }
  const patch: FieldMap = {};
  for (const k of ["labels", "assignees", "milestone"] as FieldName[]) {
    const v = f[k];
    if (v !== null && !(Array.isArray(v) && v.length === 0)) patch[k] = v;
  }
  if (Object.keys(patch).length) await mutate(() => gh.updateIssue(issue.nodeId!, patch));
  for (const k of PROJECT_FIELDS) if (f[k] !== null && f[k] !== undefined) await mutate(() => gh.setProjectField(issue.itemId!, k, f[k]!));
  if (f.state === "CLOSED") await mutate(() => gh.closeIssue(issue.nodeId!, String(f.stateReason ?? "COMPLETED")));
  for (const k of [...ISSUE_FIELDS, ...PROJECT_FIELDS] as FieldName[]) store.setBase(id, k, f[k] ?? null);
  if (f.state !== "CLOSED") store.setBase(id, "stateReason", null);
  store.setLinkBase(issue.nodeId!, []);
}

async function pushComment(deps: CycleDeps, p: Push, mutate: Mutate, attempt: Attempt) {
  const { store, gh } = deps;
  const v = p.value as { op: "create" | "edit" | "delete"; commentId: number };
  const c = store.getComment(v.commentId);
  const issue = store.getIssue(c.issue)!;
  if (!issue.nodeId) return; // waits for its issue's create
  const text = () => store.hubCommentText(c.hubUser ?? c.author, c.issue, c.body, c.id);
  await attempt(p, async () => {
    if (v.op === "create") {
      if (c.ghId || c.deleted) return;
      const made = await mutate(() => gh.addComment(issue.nodeId!, text()));
      store.markCommentPosted(c.id, made);
    } else if (v.op === "edit") {
      if (!c.nodeId || c.deleted) return; // the create (or the delete) carries the latest state
      await mutate(() => gh.updateComment(c.nodeId!, text()));
    } else if (c.nodeId) {
      await mutate(() => gh.deleteComment(c.nodeId!));
    }
  });
}

async function pushLinks(deps: CycleDeps, detailed: Map<string, GhIssue>, linkPushes: Push[], mutate: Mutate, attempt: Attempt) {
  const { store, gh } = deps;
  const ids = new Set<string>([...detailed.keys(), ...linkPushes.map((p) => p.issue)]);
  const done = new Set<string>();
  for (const id of ids) {
    const issue = store.getIssue(id);
    if (!issue?.nodeId) continue;
    const node = issue.nodeId;
    const ghLinks = detailed.get(id)?.links ?? store.linkBase(node);
    const m = mergeLinks(store.linkBase(node), store.getLinks(id), ghLinks);
    const changeIds = linkPushes.filter((p) => p.issue === id).flatMap((p) => p.changeIds);
    const ops = [...m.addToGh.map((l) => ["add", l] as const), ...m.removeFromGh.map((l) => ["remove", l] as const)]
      .filter(([op, l]) => !done.has(`${op}:${linkKey(l)}`));
    if (!ops.length && !changeIds.length) { store.putLinks(node, m.result); store.setLinkBase(node, m.result); continue; }
    const p: Push = { issue: id, field: "link", value: ops.map(([op, l]) => ({ op, ...l })) as unknown as Json, changeIds };
    await attempt(p, async () => {
      for (const [op, l] of ops) {
        await mutate(() => (op === "add" ? gh.addLink(l) : gh.removeLink(l)));
        done.add(`${op}:${linkKey(l)}`);
      }
      store.putLinks(node, m.result);
      store.setLinkBase(node, m.result);
    });
  }
}

/** Folds state and stateReason pushes of one issue into one close or reopen push. */
function combineState(store: Store, pushes: Push[]): Push[] {
  const out: Push[] = [];
  const byIssue = new Map<string, Push>();
  for (const p of pushes) {
    if (p.field !== "state" && p.field !== "stateReason") { out.push(p); continue; }
    const fields = store.fields(p.issue);
    const prev = byIssue.get(p.issue);
    if (prev) { prev.changeIds.push(...p.changeIds); continue; }
    const np: Push = fields.state === "CLOSED"
      ? { issue: p.issue, field: "close", value: { reason: (fields.stateReason as string | null) ?? "COMPLETED" }, changeIds: [...p.changeIds] }
      : { issue: p.issue, field: "state", value: "OPEN", changeIds: [...p.changeIds] };
    byIssue.set(p.issue, np);
    out.push(np);
  }
  return out;
}

function label(store: Store, id: string) {
  const n = store.getIssue(id)?.number;
  return n ? `#${n}` : id;
}

function describe(store: Store, p: Push): string {
  if (p.field === "create") return `create ${p.issue}`;
  if (p.field === "comment") return `${label(store, p.issue)} comment ${(p.value as { op: string }).op}`;
  if (p.field === "link") return `${label(store, p.issue)} links`;
  if (p.field === "close") return `${label(store, p.issue)} close (${(p.value as { reason: string }).reason})`;
  if (p.field === "state") return `${label(store, p.issue)} reopen`;
  return `${label(store, p.issue)} ${p.field} → ${JSON.stringify(p.value)}`;
}

