import type { GhIssue } from "../../src/shared/types.ts";

export const REPO = "Tiago-0liveira/herdr-gh-sync-sandbox";

export function ghIssue(n: number, over: Partial<GhIssue> = {}): GhIssue {
  return {
    nodeId: `I_${n}`, number: n, repo: REPO, title: `Issue ${n}`, body: `Body ${n}`,
    state: "OPEN", stateReason: null, duplicateOf: null, author: "Tiago-0liveira",
    createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z",
    labels: [], assignees: [], milestone: null, issueType: null,
    itemId: `PVTI_${n}`, itemArchived: false, projectFields: { Status: "Backlog" },
    comments: [], commentsEndCursor: null, links: [], prs: [], ...over,
  };
}
