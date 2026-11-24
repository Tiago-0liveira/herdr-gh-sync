import type { FieldMap, FieldName, GhComment, GhIssue, GhPr, Json, Link, ProjectFieldDef, RepoLabel } from "../shared/types.ts";

export type { GhComment, GhIssue, ProjectFieldDef };

export interface RateLimit { remaining: number; limit: number; resetAt: string }
/** `assignees` is null when the response didn't carry them (then the issue counts as in scope). */
export interface ItemRef { itemId: string; issueNodeId: string; updatedAt: string; assignees: string[] | null }
export interface SearchHit { nodeId: string; assignees: string[] | null }
export interface RepoMeta { labels: RepoLabel[]; milestones: string[]; project: { title: string; number: number; url: string } }

/**
 * The only seam to GitHub. Implementations: GraphQLGitHub (real), ScopedGitHub (wrapper that refuses
 * anything outside the configured repo/Project), FakeGitHub (tests). Failures throw GitHubError.
 */
export interface GitHubClient {
  rateLimit(): Promise<RateLimit>;
  viewerLogin(): Promise<string>;
  projectFields(): Promise<ProjectFieldDef[]>;
  createTextField(name: string): Promise<ProjectFieldDef>;
  assignableUsers(): Promise<string[]>;
  repoMeta(): Promise<RepoMeta>;
  listItems(opts: { query?: string; after?: string | null }): Promise<{ items: ItemRef[]; endCursor: string | null }>;
  searchIssues(sinceIso: string, after?: string | null): Promise<{ items: SearchHit[]; endCursor: string | null }>;
  issueDetails(nodeIds: string[]): Promise<GhIssue[]>;
  /** Re-reads PRs by node id (chunks of 50); unknown ids are left out. */
  pullStatus(ids: string[]): Promise<GhPr[]>;
  moreComments(nodeId: string, after: string): Promise<{ comments: GhComment[]; endCursor: string | null }>;
  recentIssues(n: number): Promise<{ nodeId: string; number: number; body: string; author: string }[]>;
  createIssue(i: { title: string; body: string }): Promise<{ nodeId: string; number: number }>;
  updateIssue(nodeId: string, patch: FieldMap): Promise<void>;
  closeIssue(nodeId: string, reason: string, duplicateOf?: string): Promise<void>;
  reopenIssue(nodeId: string): Promise<void>;
  addToProject(issueNodeId: string): Promise<{ itemId: string }>;
  setProjectField(itemId: string, field: FieldName, value: Json): Promise<void>;
  addComment(nodeId: string, body: string): Promise<{ id: number; nodeId: string }>;
  updateComment(commentNodeId: string, body: string): Promise<void>;
  deleteComment(commentNodeId: string): Promise<void>;
  addLink(l: Link): Promise<void>;
  removeLink(l: Link): Promise<void>;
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
