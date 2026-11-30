import type { Store } from "../store/store.ts";
import type { GitHubClient } from "./github.ts";
import type { GhIssue, ListedIssue, RepoLabel } from "../shared/types.ts";
import type { RepoMeta } from "./github.ts";
import { assignedQuery, closedSince } from "./plan.ts";

/** Saves the repo's labels and the Project's name (none: the key is removed). */
export function saveRepoMeta(store: Store, meta: RepoMeta) {
  store.meta.set("labels", JSON.stringify(meta.labels));
  store.meta.set("project", meta.project ? JSON.stringify(meta.project) : null);
}

/** The saved labels that carry a color. Labels saved before v2 were bare names: those count as unknown. */
export function savedLabels(raw: string | null): RepoLabel[] {
  const list = raw ? (JSON.parse(raw) as unknown[]) : [];
  return list.filter((l): l is RepoLabel => !!l && typeof l === "object" && typeof (l as RepoLabel).color === "string");
}

/**
 * True when a pulled issue carries a label the hub has no color for, or the saved list predates colors
 * (then even a cycle that pulled nothing re-reads them, once): the cases that pay 1 point to re-read the labels.
 */
export function labelsStale(store: Store, snaps: GhIssue[]): boolean {
  const raw = store.meta.get("labels");
  const known = new Set([...savedLabels(raw).map((l) => l.name), ...unlistedLabels(store)]);
  const legacy = raw ? (JSON.parse(raw) as unknown[]).some((l) => typeof l === "string") : false;
  return legacy || snaps.some((s) => s.labels.some((l) => !known.has(l)));
}

/** Labels a fresh repo read still lacked (it reads the first 100): known, so they don't trigger another read every cycle. */
export function noteUnlistedLabels(store: Store, snaps: GhIssue[]) {
  const known = new Set([...savedLabels(store.meta.get("labels")).map((l) => l.name), ...unlistedLabels(store)]);
  const missing = [...new Set(snaps.flatMap((s) => s.labels).filter((l) => !known.has(l)))];
  if (missing.length) store.meta.set("labelsUnlisted", JSON.stringify([...unlistedLabels(store), ...missing]));
}
const unlistedLabels = (store: Store): string[] => JSON.parse(store.meta.get("labelsUnlisted") ?? "[]");

/** Every page of one assigned-issues search. */
export async function searchAll(gh: GitHubClient, query: string): Promise<ListedIssue[]> {
  const out: ListedIssue[] = [];
  let after: string | null = null;
  do {
    const page = await gh.searchAssigned(query, after);
    out.push(...page.items);
    after = page.endCursor;
  } while (after);
  return out;
}

/** Details of `nodeIds` (batched by the client), each with every comment page. */
export async function detailsOf(gh: GitHubClient, nodeIds: string[]): Promise<GhIssue[]> {
  const snaps = nodeIds.length ? await gh.issueDetails(nodeIds) : [];
  for (const s of snaps) {
    while (s.commentsEndCursor) {
      const more = await gh.moreComments(s.nodeId, s.commentsEndCursor);
      s.comments.push(...more.comments);
      s.commentsEndCursor = more.endCursor;
    }
  }
  return snaps;
}

/**
 * The first import, reads only: the board metadata, then every open issue assigned to the hub's login plus those
 * closed in the last ARCHIVE_DAYS, each read in full. Issues met already in Done enter Done at their closedAt.
 */
export async function initHub(deps: { store: Store; gh: GitHubClient; repo: string }): Promise<{ issues: number; comments: number }> {
  const { store, gh, repo } = deps;
  const startedAt = store.now().toISOString();
  const login = await gh.viewerLogin();
  store.meta.set("hubLogin", login);
  store.meta.set("fieldDefs", JSON.stringify(await gh.projectFields()));
  store.meta.set("assignable", JSON.stringify(await gh.assignableUsers()));
  saveRepoMeta(store, await gh.repoMeta());
  const open = await searchAll(gh, assignedQuery(repo, login, { state: "open" }));
  const closed = await searchAll(gh, assignedQuery(repo, login, { state: "closed", since: closedSince(null, store.now()) }));
  const rows = new Map([...open, ...closed].map((r) => [r.nodeId, r]));
  const snaps = await detailsOf(gh, [...rows.keys()]);
  let comments = 0;
  store.tx(() => {
    for (const s of snaps) {
      store.upsertFromGitHub(s, rows.get(s.nodeId)!);
      comments += s.comments.length;
    }
    store.meta.set("repo", repo);
    store.meta.set("lastCycleAt", startedAt);
  });
  return { issues: snaps.length, comments };
}
