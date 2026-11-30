import type { GitHubClient } from "./github.ts";
import type { GhIssue } from "../shared/types.ts";
import { ScopeError } from "../shared/errors.ts";

/** The repo this hub serves: its registry entry's owner/name. */
export interface Scope { repo: string }

/** Wraps any client: refuses a search outside the hub's repo and drops whatever comes back from another repo. */
export class ScopedGitHub implements GitHubClient {
  private log: (line: Record<string, unknown>) => void;
  private repo: string;
  constructor(private inner: GitHubClient, scope: Scope, opts: { log?: (line: Record<string, unknown>) => void } = {}) {
    if (!/^[^/\s]+\/[^/\s]+$/.test(scope.repo ?? "")) throw new ScopeError(`the hub's repo must be owner/name, not "${scope.repo}"`);
    this.repo = scope.repo.toLowerCase();
    this.log = opts.log ?? ((l) => console.log(JSON.stringify(l)));
  }

  private ours(i: { repo: string; nodeId: string }): boolean {
    if (i.repo.toLowerCase() === this.repo) return true;
    this.log({ level: "warn", msg: "dropped issue from another repo", repo: i.repo, nodeId: i.nodeId });
    return false;
  }

  rateLimit() { return this.inner.rateLimit(); }
  viewerLogin() { return this.inner.viewerLogin(); }
  projectFields() { return this.inner.projectFields(); }
  assignableUsers() { return this.inner.assignableUsers(); }
  repoMeta() { return this.inner.repoMeta(); }
  async searchAssigned(query: string, after?: string | null) {
    if (!query.toLowerCase().startsWith(`repo:${this.repo} `)) throw new ScopeError(`refusing a search outside ${this.repo}: ${query}`);
    const out = await this.inner.searchAssigned(query, after);
    return { ...out, items: out.items.filter((i) => this.ours(i)) };
  }
  async issueDetails(ids: string[]): Promise<GhIssue[]> {
    return (await this.inner.issueDetails(ids)).filter((i) => this.ours(i));
  }
  moreComments(nodeId: string, after: string) { return this.inner.moreComments(nodeId, after); }
  pointsUsed() { return this.inner.pointsUsed(); }
  lastRate() { return this.inner.lastRate(); }
  repoInfo() { return this.inner.repoInfo(); }
  useProject(projectId: string | null) { this.inner.useProject(projectId); }
}
