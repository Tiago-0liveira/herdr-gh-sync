import type { GitHubClient } from "./github.ts";
import type { FieldMap, FieldName, GhIssue, Json, Link } from "../shared/types.ts";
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

export interface Known { issue(nodeId: string): boolean }

/** Wraps any client and refuses anything outside the configured repo and Project. */
export class ScopedGitHub implements GitHubClient {
  private log: (line: Record<string, unknown>) => void;
  constructor(private inner: GitHubClient, private scope: Scope, private known: Known, opts: { allowed?: Scope; log?: (line: Record<string, unknown>) => void } = {}) {
    checkScope(scope, opts.allowed ?? SANDBOX);
    this.log = opts.log ?? ((l) => console.log(JSON.stringify(l)));
  }

  private issue(nodeId: string, op: string) {
    if (!this.known.issue(nodeId)) throw new ScopeError(`${op}: issue ${nodeId} is not a known issue of ${this.scope.repo}`);
  }

  rateLimit() { return this.inner.rateLimit(); }
  viewerLogin() { return this.inner.viewerLogin(); }
  projectFields() { return this.inner.projectFields(); }
  createTextField(name: string) { return this.inner.createTextField(name); }
  assignableUsers() { return this.inner.assignableUsers(); }
  repoMeta() { return this.inner.repoMeta(); }
  listItems(o: { query?: string; after?: string | null }) { return this.inner.listItems(o); }
  searchIssues(since: string, after?: string | null) { return this.inner.searchIssues(since, after); }
  async issueDetails(ids: string[]): Promise<GhIssue[]> {
    const out = await this.inner.issueDetails(ids);
    return out.filter((i) => {
      if (i.repo === this.scope.repo) return true;
      this.log({ level: "warn", msg: "dropped issue from another repo", repo: i.repo, nodeId: i.nodeId });
      return false;
    });
  }
  async pullStatus(ids: string[]) {
    const out = await this.inner.pullStatus(ids), base = `https://github.com/${this.scope.repo}/`;
    return out.filter((p) => {
      if (p.url.startsWith(base)) return true;
      this.log({ level: "warn", msg: "dropped pull request from another repo", url: p.url, id: p.id });
      return false;
    });
  }
  moreComments(nodeId: string, after: string) { return this.inner.moreComments(nodeId, after); }
  recentIssues(n: number) { return this.inner.recentIssues(n); }
  createIssue(i: { title: string; body: string }) { return this.inner.createIssue(i); }
  async updateIssue(nodeId: string, patch: FieldMap) { this.issue(nodeId, "updateIssue"); return this.inner.updateIssue(nodeId, patch); }
  async closeIssue(nodeId: string, reason: string, dup?: string) {
    this.issue(nodeId, "closeIssue");
    if (dup) this.issue(dup, "closeIssue duplicateOf");
    return this.inner.closeIssue(nodeId, reason, dup);
  }
  async reopenIssue(nodeId: string) { this.issue(nodeId, "reopenIssue"); return this.inner.reopenIssue(nodeId); }
  async addToProject(nodeId: string) { this.issue(nodeId, "addToProject"); return this.inner.addToProject(nodeId); }
  setProjectField(itemId: string, field: FieldName, value: Json) { return this.inner.setProjectField(itemId, field, value); }
  async addComment(nodeId: string, body: string) { this.issue(nodeId, "addComment"); return this.inner.addComment(nodeId, body); }
  updateComment(id: string, body: string) { return this.inner.updateComment(id, body); }
  deleteComment(id: string) { return this.inner.deleteComment(id); }
  async addLink(l: Link) { this.issue(l.from, "addLink"); this.issue(l.to, "addLink"); return this.inner.addLink(l); }
  async removeLink(l: Link) { this.issue(l.from, "removeLink"); this.issue(l.to, "removeLink"); return this.inner.removeLink(l); }
  pointsUsed() { return this.inner.pointsUsed(); }
}
