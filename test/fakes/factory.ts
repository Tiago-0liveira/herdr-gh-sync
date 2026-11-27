import type { GhIssue, ListedIssue } from "../../src/shared/types.ts";
import type { Store } from "../../src/store/store.ts";

export const REPO = "Tiago-0liveira/herdr-gh-sync-sandbox";

export function ghIssue(n: number, over: Partial<GhIssue> = {}): GhIssue {
  return {
    nodeId: `I_${n}`, number: n, repo: REPO, title: `Issue ${n}`, body: `Body ${n}`,
    state: "OPEN", stateReason: null, author: "Tiago-0liveira",
    createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z", closedAt: null,
    labels: [], assignees: [], comments: [], commentsEndCursor: null, links: [], ...over,
  };
}

/** The search row for a snapshot: its Status (Backlog unless given), on the Project. */
export function listed(gh: GhIssue, over: Partial<ListedIssue> = {}): ListedIssue {
  return { nodeId: gh.nodeId, number: gh.number, updatedAt: gh.updatedAt, closedAt: gh.closedAt, state: gh.state,
    status: "Backlog", onProject: true, repo: gh.repo, ...over };
}

/** Upserts ghIssue(n, over) with a Status (Backlog unless given), as a cycle would. */
export function putIssue(store: Store, n: number, over: Partial<GhIssue> & { status?: string | null } = {}) {
  const { status, ...rest } = over;
  const gh = ghIssue(n, rest);
  return store.upsertFromGitHub(gh, listed(gh, status === undefined ? {} : { status }));
}
