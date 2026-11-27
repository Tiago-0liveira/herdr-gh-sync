import type { GhComment, GhIssue, GhPr, ListedIssue, ProjectFieldDef, RepoLabel } from "../shared/types.ts";

export type { GhComment, GhIssue, ListedIssue, ProjectFieldDef };

export interface RateLimit { remaining: number; limit: number; resetAt: string }
/** `assignees` is null when the response didn't carry them (then the issue counts as in scope). */
export interface ItemRef { itemId: string; issueNodeId: string; updatedAt: string; assignees: string[] | null }
export interface SearchHit { nodeId: string; assignees: string[] | null }
export interface RepoMeta { labels: RepoLabel[]; milestones: string[]; project: { title: string; number: number; url: string } }

/**
 * The only seam to GitHub, and it only reads: the hub never writes to GitHub. Implementations: GraphQLGitHub
 * (real), ScopedGitHub (wrapper that drops anything outside the configured repo), FakeGitHub (tests).
 * Failures throw GitHubError.
 */
export interface GitHubClient {
  rateLimit(): Promise<RateLimit>;
  viewerLogin(): Promise<string>;
  projectFields(): Promise<ProjectFieldDef[]>;
  assignableUsers(): Promise<string[]>;
  repoMeta(): Promise<RepoMeta>;
  listItems(opts: { query?: string; after?: string | null }): Promise<{ items: ItemRef[]; endCursor: string | null }>;
  searchIssues(sinceIso: string, after?: string | null): Promise<{ items: SearchHit[]; endCursor: string | null }>;
  /** One page (100) of an issue search (`assignedQuery`), each hit with its Status on the hub's Project. */
  searchAssigned(query: string, after?: string | null): Promise<{ items: ListedIssue[]; endCursor: string | null }>;
  issueDetails(nodeIds: string[]): Promise<GhIssue[]>;
  /** Re-reads PRs by node id (chunks of 50); unknown ids are left out. */
  pullStatus(ids: string[]): Promise<GhPr[]>;
  moreComments(nodeId: string, after: string): Promise<{ comments: GhComment[]; endCursor: string | null }>;
  pointsUsed(): number;
}

/** Items query filter: whole days, starting the calendar day (UTC) before the last pull. */
export function itemsQuery(lastPullIso: string): string {
  const d = new Date(lastPullIso);
  d.setUTCDate(d.getUTCDate() - 1);
  return `updated:>=${d.toISOString().slice(0, 10)}`;
}
/** Search window start: the last pull minus 10 minutes (search is indexed asynchronously). */
export const SEARCH_OVERLAP_MS = 10 * 60_000;
export function searchSince(lastPullIso: string): string {
  return new Date(Date.parse(lastPullIso) - SEARCH_OVERLAP_MS).toISOString().replace(/\.\d{3}Z$/, "Z");
}
