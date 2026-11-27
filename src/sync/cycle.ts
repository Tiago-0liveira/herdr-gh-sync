import type { Store } from "../store/store.ts";
import type { EventHub } from "../hub/events.ts";
import type { GitHubClient } from "./github.ts";
import { itemsQuery, searchSince } from "./github.ts";
import type { CycleReport, FieldName, GhIssue, Json, Link, SyncStatus } from "../shared/types.ts";
import { GitHubError } from "../shared/errors.ts";
import { canonLink, ghFieldMap, linkKey } from "./fields.ts";
import { labelsStale, noteUnlistedLabels, saveRepoMeta } from "./init.ts";

/** How many cycles GET /sync keeps in `recent`. */
export const RECENT_CYCLES = 12;

export interface Clock { now(): Date; sleep(ms: number): Promise<void> }
export interface CycleDeps {
  store: Store; gh: GitHubClient; events: EventHub; clock: Clock; hubLogin: string;
  log?: (line: Record<string, unknown>) => void;
}

export const BUDGET_FLOOR = 0.1;

/** One sync cycle, reads only: budget → pull → apply → broadcast. GitHub's value wins every field. */
export async function runCycle(deps: CycleDeps): Promise<CycleReport> {
  const { store, gh, clock } = deps;
  const log = deps.log ?? ((l) => console.log(JSON.stringify(l)));
  const startedAt = clock.now().toISOString();
  const points0 = gh.pointsUsed();
  const report: CycleReport = { startedAt, finishedAt: startedAt, pulled: 0, points: 0 };
  const finish = () => {
    report.finishedAt = clock.now().toISOString();
    report.points = gh.pointsUsed() - points0;
    store.meta.set("lastCycle", JSON.stringify(report));
    const recent = JSON.parse(store.meta.get("recentCycles") ?? "[]") as SyncStatus["recent"];
    const entry = { at: report.startedAt, durationMs: Date.parse(report.finishedAt) - Date.parse(report.startedAt), points: report.points, pulled: report.pulled };
    store.meta.set("recentCycles", JSON.stringify([entry, ...recent].slice(0, RECENT_CYCLES)));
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

  // 2–4. Pull: items scan, search, details of the union; each snapshot is applied as it is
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
  return finish();
}

// ---------------------------------------------------------------------------- pull

/** Applies one snapshot to the store: GitHub wins every field, link and comment. Returns the hub id, or null when the issue is new or not ours. */
export function pullOne(deps: Pick<CycleDeps, "store">, s: GhIssue, publish: (t: any, id: string, by?: string | null) => void, log: (l: Record<string, unknown>) => void, report: CycleReport): string | null {
  const { store } = deps;
  const hub = store.findByNode(s.nodeId);
  if (!hub) {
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
  // A PR's state, review or checks can change with nothing else on the issue: that alone is worth an update.
  let changed = JSON.stringify(s.prs) !== prsBefore;
  if (changed) log({ dir: "pull", issue: id, field: "prs" });
  const before = hub.fields;
  const after = store.applyPull(id, ghFieldMap(s)).fields;
  for (const f of Object.keys(after) as FieldName[]) {
    if (JSON.stringify(before[f] ?? null) === JSON.stringify(after[f] ?? null)) continue;
    log({ dir: "pull", issue: id, field: f, value: after[f] ?? null });
    changed = true;
  }
  const cs = store.syncComments(id, s.comments, { complete: s.comments.length < 100 && !s.commentsEndCursor });
  for (const c of cs.created) { log({ dir: "pull", issue: id, field: "comment", comment: c.id }); publish("comment.created", id); }
  for (const c of cs.updated) { log({ dir: "pull", issue: id, field: "comment", comment: c.id, op: "edit" }); publish("comment.updated", id); }
  for (const c of cs.deleted) { log({ dir: "pull", issue: id, field: "comment", comment: c.id, op: "delete" }); publish("comment.deleted", id); }
  if (cs.created.length || cs.updated.length || cs.deleted.length) changed = true;
  // Links: GitHub's set, as this read gave it.
  const G = s.links.map(canonLink);
  if (keys(G) !== keys(store.getLinks(id))) {
    store.putLinks(s.nodeId, G);
    changed = true;
    log({ dir: "pull", issue: id, field: "links" });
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
