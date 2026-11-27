import type { GhComment, GhIssue, ListedIssue, ProjectFieldDef, RepoLabel } from "../shared/types.ts";

export type { GhComment, GhIssue, ListedIssue, ProjectFieldDef };

export interface RateLimit { remaining: number; limit: number; resetAt: string }
export interface RepoMeta { labels: RepoLabel[]; project: { title: string; number: number; url: string } }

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
  /** One page (100) of an issue search (`assignedQuery`), each hit with its Status on the hub's Project. */
  searchAssigned(query: string, after?: string | null): Promise<{ items: ListedIssue[]; endCursor: string | null }>;
  issueDetails(nodeIds: string[]): Promise<GhIssue[]>;
  moreComments(nodeId: string, after: string): Promise<{ comments: GhComment[]; endCursor: string | null }>;
  pointsUsed(): number;
}
