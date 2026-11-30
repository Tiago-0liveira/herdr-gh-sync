import type { Store } from "../store/store.ts";
import type { EventHub } from "../hub/events.ts";
import type { GitHubClient } from "./github.ts";
import type { CycleReport, EventType, GhIssue, HubIssue, Json, ListedIssue, ProjectFieldDef, SyncStatus } from "../shared/types.ts";
import { GitHubError } from "../shared/errors.ts";
import { classifyError } from "./errors.ts";
import { ARCHIVE_DAYS, assignedQuery, closedSince, detailsWanted, expired, leavers, optionsStale } from "./plan.ts";
import { detailsOf, labelsStale, noteUnlistedLabels, saveRepoMeta, searchAll } from "./init.ts";

/** How many cycles GET /sync keeps in `recent`. */
export const RECENT_CYCLES = 12;
export const BUDGET_FLOOR = 0.1;
export const LEFT_SCOPE = "left the scope";
export const AGED_OUT = `older than ${ARCHIVE_DAYS} days`;
const DAY_MS = 86_400_000;

export interface Clock { now(): Date; sleep(ms: number): Promise<void> }
export interface CycleDeps {
  store: Store; gh: GitHubClient; events: EventHub; clock: Clock; hubLogin: string; repo: string;
  log?: (line: Record<string, unknown>) => void;
}

/**
 * One sync cycle, reads only: budget → the two assigned searches → (options) → details of what moved → apply →
 * leavers → expired → broadcast. GitHub wins every field. A transient error before the apply pauses with nothing applied.
 */
export async function runCycle(deps: CycleDeps): Promise<CycleReport> {
  const { store, gh, clock } = deps;
  const log = deps.log ?? ((l) => console.log(JSON.stringify(l)));
  const startedAt = clock.now().toISOString();
  const points0 = gh.pointsUsed();
  const report: CycleReport = { startedAt, finishedAt: startedAt, pulled: 0, gone: 0, expired: 0, points: 0 };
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
  const pause = (reason: "budget" | "unreachable", error?: unknown) => {
    report.paused = reason;
    if (reason === "unreachable") report.error = classifyError(error ?? "GitHub unreachable");
    if (!store.meta.get("pausedSince")) store.meta.set("pausedSince", startedAt);
    store.meta.set("pausedReason", reason);
    log({ level: "warn", msg: "sync paused", reason, error: error instanceof Error ? error.message : error });
    return finish();
  };
  const publish = (type: EventType, issue: HubIssue) => deps.events.publish(type, { issue: issue as unknown as Json, by: null });

  // 1. Budget
  try {
    const rl = await gh.rateLimit();
    if (rl.remaining < rl.limit * BUDGET_FLOOR) return pause("budget");
    store.meta.set("budget", JSON.stringify(rl));
  } catch (e) {
    if (e instanceof GitHubError && !e.permanent) return pause("unreachable", e);
    throw e;
  }

  // 2–5. Read everything before applying anything
  let open: ListedIssue[], closed: ListedIssue[], snaps: GhIssue[];
  try {
    open = await searchAll(gh, assignedQuery(deps.repo, deps.hubLogin, { state: "open" }));
    closed = await searchAll(gh, assignedQuery(deps.repo, deps.hubLogin, { state: "closed", since: closedSince(store.meta.get("lastCycleAt"), clock.now()) }));
    const held = new Map(store.heldRefs().map((h) => [h.nodeId, h]));
    // After a long outage the closed search reaches past Archive's window: those issues would only be purged again.
    const cutoff = clock.now().getTime() - ARCHIVE_DAYS * DAY_MS;
    closed = closed.filter((r) => held.has(r.nodeId) || r.closedAt === null || Date.parse(r.closedAt) >= cutoff);
    const listed = [...new Map([...open, ...closed].map((r) => [r.nodeId, r])).values()];
    // After a Project switch the fields are cleared: read the new Project's (free without a Project).
    if (store.meta.get("fieldDefs") === null) store.meta.set("fieldDefs", JSON.stringify(await gh.projectFields()));
    const defs = JSON.parse(store.meta.get("fieldDefs") ?? "[]") as ProjectFieldDef[];
    const options = defs.find((f) => f.name === "Status")?.options.map((o) => o.name) ?? [];
    if (optionsStale(listed.map((r) => r.status), options)) {
      store.meta.set("fieldDefs", JSON.stringify(await gh.projectFields()));
      log({ msg: "status options re-read" });
    }
    snaps = await detailsOf(gh, detailsWanted(listed, held));
    if (labelsStale(store, snaps)) { saveRepoMeta(store, await gh.repoMeta()); noteUnlistedLabels(store, snaps); }
    open = listed.filter((r) => r.state === "OPEN");
    closed = listed.filter((r) => r.state === "CLOSED");
    store.meta.set("projectHeld", JSON.stringify(heldPerProject(listed)));
  } catch (e) {
    if (e instanceof GitHubError && !e.permanent) return pause("unreachable", e);
    throw e;
  }

  // 6. Apply each listed row: a details read is upserted (its links replace the stored set), the rest take the row.
  const byNode = new Map(snaps.map((s) => [s.nodeId, s]));
  for (const row of [...open, ...closed]) {
    const s = byNode.get(row.nodeId);
    if (s) {
      const before = store.findByNode(s.nodeId);
      const r = store.upsertFromGitHub(s, row);
      const id = r.issue.id;
      if (r.created) {
        log({ dir: "pull", issue: id, field: "create" });
        publish("issue.created", r.issue);
      } else if (r.changed) {
        for (const f of Object.keys(r.issue.fields) as (keyof HubIssue["fields"])[]) {
          if (JSON.stringify(before?.fields[f] ?? null) !== JSON.stringify(r.issue.fields[f] ?? null)) log({ dir: "pull", issue: id, field: f, value: r.issue.fields[f] ?? null });
        }
        if (JSON.stringify(before?.links ?? []) !== JSON.stringify(r.issue.links)) log({ dir: "pull", issue: id, field: "links" });
        publish("issue.updated", r.issue);
      }
      for (const [type, list] of [["comment.created", r.comments.created], ["comment.updated", r.comments.updated], ["comment.deleted", r.comments.deleted]] as const) {
        for (const c of list) { log({ dir: "pull", issue: id, field: "comment", comment: c.id, op: type.slice(8) }); publish(type, r.issue); }
      }
      if (r.flagCleared) { log({ dir: "pull", issue: id, field: "needsYou", reason: "closed" }); publish("needs_you", r.issue); }
      if (r.created || r.changed || r.comments.created.length || r.comments.updated.length || r.comments.deleted.length) report.pulled++;
    } else {
      const r = store.applyListed(row);
      if (r?.changed) {
        log({ dir: "pull", issue: r.issue.id, field: "listed", status: r.issue.fields.Status ?? null, state: r.issue.fields.state ?? null });
        publish("issue.updated", r.issue);
        if (r.flagCleared) { log({ dir: "pull", issue: r.issue.id, field: "needsYou", reason: "closed" }); publish("needs_you", r.issue); }
        report.pulled++;
      }
    }
  }

  // 7. Open issues that dropped out of both searches leave the scope, unless claimed.
  const openNodes = new Set(open.map((r) => r.nodeId)), closedNodes = new Set(closed.map((r) => r.nodeId));
  const heldNow = store.heldRefs(), left = leavers(heldNow, openNodes, closedNodes);
  const heldOpen = heldNow.filter((h) => h.state === "OPEN" && !h.gone).length;
  // They still leave (a claimed one stays): the warning is there for one bad, empty search.
  if (left.length > heldOpen / 2) log({ level: "warn", msg: "many issues left the scope", left: left.length, held: heldOpen });
  for (const id of left) {
    store.markGone(id, LEFT_SCOPE);
    log({ dir: "pull", issue: id, field: "gone", reason: LEFT_SCOPE });
    publish("issue.updated", store.getIssue(id)!);
    report.gone++;
  }

  // 8. Closed issues past Archive's window: a last event, then they leave the store.
  for (const id of expired(store.heldRefs(), clock.now())) {
    publish("issue.updated", { ...store.getIssue(id)!, gone: AGED_OUT });
    store.purge(id);
    log({ dir: "pull", issue: id, field: "purge", reason: AGED_OUT });
    report.expired++;
  }

  // 9. Marks
  store.meta.set("lastCycleAt", startedAt);
  store.meta.set("pausedSince", null);
  store.meta.set("pausedReason", null);
  return finish();
}

/** How many listed (held) issues have an item on each Project, by Project id. */
export function heldPerProject(listed: ListedIssue[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of listed) for (const id of new Set(r.projects ?? [])) out[id] = (out[id] ?? 0) + 1;
  return out;
}
