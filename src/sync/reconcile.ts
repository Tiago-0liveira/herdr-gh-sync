import type { Store } from "../store/store.ts";
import type { EventHub } from "../hub/events.ts";
import type { GitHubClient } from "./github.ts";
import type { CycleReport, Json } from "../shared/types.ts";
import { GUARD_LIMIT } from "./guard.ts";
import { readAll, refreshBoardMeta } from "./init.ts";
import { pullOne } from "./cycle.ts";

export interface ReconcileDeps { store: Store; gh: GitHubClient; events: EventHub; hubLogin: string; log?: (l: Record<string, unknown>) => void }

/**
 * The nightly full read: catches what an incremental pull can't see (deleted issues and comments,
 * removals from the Project, transfers, missed edits). More than 20 gone → nothing applied until force.
 */
export async function reconcile(deps: ReconcileDeps, opts: { force?: boolean } = {}): Promise<{ gone: string[]; held: boolean }> {
  const { store, gh } = deps;
  const log = deps.log ?? ((l) => console.log(JSON.stringify(l)));
  const publish = (type: "issue.updated" | "issue.created" | "comment.created" | "comment.updated" | "comment.deleted", id: string) => {
    const issue = store.getIssue(id);
    if (issue) deps.events.publish(type, { issue: store.view(issue) as unknown as Json, by: null });
  };
  await refreshBoardMeta(store, gh, { createMissing: false });
  const { snaps, seen } = await readAll(gh, (n, a) => store.worthReading(n, a));
  const onBoard = new Set(seen.keys()); // every item, read or not: a skipped issue is still on the board

  // Who left the board, and why.
  const missing = store.allIssueIds().map((id) => store.getIssue(id)!).filter((i) => i.nodeId && !i.gone && !onBoard.has(i.nodeId));
  const why = new Map<string, string>();
  if (missing.length) {
    const found = new Map((await gh.issueDetails(missing.map((i) => i.nodeId!))).map((s) => [s.nodeId, s]));
    const repo = store.meta.get("repo");
    for (const i of missing) {
      const s = found.get(i.nodeId!);
      why.set(i.id, !s ? "deleted on GitHub" : repo && s.repo !== repo ? "transferred out" : "removed from the Project");
    }
  }
  const gone = [...why.keys()];
  const held = gone.length > GUARD_LIMIT && !opts.force;
  if (held) log({ level: "warn", msg: "reconcile held: too many issues gone", count: gone.length });
  else {
    for (const [id, reason] of why) {
      store.markGone(id, reason);
      log({ dir: "pull", issue: id, field: "gone", reason });
      publish("issue.updated", id);
    }
  }

  // Everything still on the board goes through the normal pull rules (re-adds come back here).
  const report: CycleReport = { startedAt: "", finishedAt: "", pulled: 0, pushed: 0, held: 0, failed: 0, conflicts: 0, points: 0 };
  for (const s of snaps) {
    const wasGone = store.findByNode(s.nodeId)?.gone;
    const id = pullOne(deps, s, publish, log, report);
    if (!id) continue;
    store.setSeen(id, seen.get(s.nodeId)!);
    if (wasGone) { log({ dir: "pull", issue: id, field: "back" }); publish("issue.updated", id); }
  }
  store.meta.set("lastReconcile", store.now().toISOString());
  return { gone, held };
}
