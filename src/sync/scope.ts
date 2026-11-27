import type { GitHubClient } from "./github.ts";
import type { GhIssue } from "../shared/types.ts";
import { ScopeError } from "../shared/errors.ts";

export interface Scope { repo: string; repoId: string; projectId: string }

/** The only repo and Project this hub may read or write during the test (sandbox/README.md). */
export const SANDBOX: Scope = Object.freeze({
  repo: "Tiago-0liveira/herdr-gh-sync-sandbox",
  repoId: "R_kgDOV0Sneg",
  projectId: "PVT_kwHOAMdnz84BsVcV",
});

/** Refuses a hub config whose repo/Project is missing or is not the allowed one. */
export function checkScope(config: Partial<Scope>, allowed: Scope = SANDBOX): Scope {
  if (!config.repo || !config.repoId || !config.projectId) throw new ScopeError("hub config must name repo, repoId and projectId");
  if (config.repo !== allowed.repo || config.repoId !== allowed.repoId || config.projectId !== allowed.projectId)
    throw new ScopeError(`refusing ${config.repo} / ${config.projectId}: this hub may only use ${allowed.repo} / ${allowed.projectId}`);
  return { repo: config.repo, repoId: config.repoId, projectId: config.projectId };
}

/** Wraps any client: refuses a config outside the sandbox and drops whatever comes back from another repo. */
export class ScopedGitHub implements GitHubClient {
  private log: (line: Record<string, unknown>) => void;
  constructor(private inner: GitHubClient, private scope: Scope, opts: { allowed?: Scope; log?: (line: Record<string, unknown>) => void } = {}) {
    checkScope(scope, opts.allowed ?? SANDBOX);
    this.log = opts.log ?? ((l) => console.log(JSON.stringify(l)));
  }

  rateLimit() { return this.inner.rateLimit(); }
  viewerLogin() { return this.inner.viewerLogin(); }
  projectFields() { return this.inner.projectFields(); }
  assignableUsers() { return this.inner.assignableUsers(); }
  repoMeta() { return this.inner.repoMeta(); }
  async searchAssigned(query: string, after?: string | null) {
    if (!query.startsWith(`repo:${this.scope.repo} `)) throw new ScopeError(`refusing a search outside ${this.scope.repo}: ${query}`);
    const out = await this.inner.searchAssigned(query, after);
    return { ...out, items: out.items.filter((i) => {
      if (i.repo === this.scope.repo) return true;
      this.log({ level: "warn", msg: "dropped issue from another repo", repo: i.repo, nodeId: i.nodeId });
      return false;
    }) };
  }
  async issueDetails(ids: string[]): Promise<GhIssue[]> {
    const out = await this.inner.issueDetails(ids);
    return out.filter((i) => {
      if (i.repo === this.scope.repo) return true;
      this.log({ level: "warn", msg: "dropped issue from another repo", repo: i.repo, nodeId: i.nodeId });
      return false;
    });
  }
  moreComments(nodeId: string, after: string) { return this.inner.moreComments(nodeId, after); }
  pointsUsed() { return this.inner.pointsUsed(); }
}
