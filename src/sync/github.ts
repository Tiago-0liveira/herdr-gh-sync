import type { AccountReading, GhComment, GhIssue, LinkedProject, ListedIssue, ProjectFieldDef, RepoLabel } from "../shared/types.ts";

export type { AccountReading, GhComment, GhIssue, LinkedProject, ListedIssue, ProjectFieldDef };

export interface RateLimit { remaining: number; limit: number; resetAt: string; used?: number }
/** project: null when the hub runs without a Project. */
export interface RepoMeta { labels: RepoLabel[]; project: { title: string; number: number; url: string } | null }
/** The repo's node id and the Projects linked to it. */
export interface RepoInfo { repoId: string; projects: LinkedProject[] }

/**
 * The only seam to GitHub, and it only reads: the hub never writes to GitHub. Implementations: GraphQLGitHub
 * (real), ScopedGitHub (wrapper that drops anything outside the configured repo), FakeGitHub (tests).
 * Failures throw GitHubError (tagged with a cause by `ghError`, see errors.ts).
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
  /** The newest rateLimit reading any response carried, without a call; null before the first. */
  lastRate(): AccountReading | null;
  /** The repo's id and linked Projects (1 point). */
  repoInfo(): Promise<RepoInfo>;
  /** Switches the Project read (Status, fields); null = run without a Project. No call. */
  useProject(projectId: string | null): void;
}
