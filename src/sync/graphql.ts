import type { GitHubClient, RateLimit, RepoMeta } from "./github.ts";
import type { GhComment, GhIssue, Link, ListedIssue, ProjectFieldDef } from "../shared/types.ts";
import { GitHubError } from "../shared/errors.ts";
import { Q, operationName } from "./queries.ts";

const ENDPOINT = "https://api.github.com/graphql";
const DETAILS_PAGE = 10;
const RATE_CACHE_MS = 10 * 60_000;

export interface GraphQLOptions { token: string; repo: string; repoId: string; projectId: string; fetch?: typeof fetch }

/** The only code that calls api.github.com. It sends queries only: a mutation is refused before any request. */
export class GraphQLGitHub implements GitHubClient {
  private points = 0;
  private fetchFn: typeof fetch;
  private owner: string;
  private name: string;
  private lastRate: { at: number; rate: RateLimit } | null = null;

  constructor(private o: GraphQLOptions) {
    this.fetchFn = o.fetch ?? fetch;
    [this.owner, this.name] = o.repo.split("/") as [string, string];
  }

  pointsUsed() { return this.points; }

  private async gql(doc: string, variables: Record<string, unknown> = {}): Promise<any> {
    if (/^\s*mutation/.test(doc)) throw new GitHubError("the hub is read-only: no mutations", true);
    const op = operationName(doc);
    let res: Response;
    try {
      res = await this.fetchFn(ENDPOINT, {
        method: "POST",
        headers: { authorization: `bearer ${this.o.token}`, "content-type": "application/json", "user-agent": "herdr-gh-sync" },
        body: JSON.stringify({ query: doc, variables }),
      });
    } catch (e) {
      throw new GitHubError(`network: ${op}: ${(e as Error).message}`, false);
    }
    if (res.status === 401) throw new GitHubError(`${op}: GitHub token rejected (401)`, false);
    if (res.status === 403 || res.status === 429) {
      const text = await res.text();
      throw new GitHubError(`${op}: rate limited (${res.status}) ${text.slice(0, 200)}`, false, true);
    }
    if (res.status >= 500) throw new GitHubError(`${op}: GitHub ${res.status}`, false);
    let body: any;
    try { body = await res.json(); } catch { throw new GitHubError(`${op}: invalid JSON (${res.status})`, false); }
    const rl = body?.data?.rateLimit;
    if (rl) {
      this.points += rl.cost ?? 0;
      this.lastRate = { at: Date.now(), rate: { remaining: rl.remaining, limit: rl.limit, resetAt: rl.resetAt } };
    }
    if (body?.errors?.length) {
      const e = body.errors[0];
      const msg = `${op}: ${e.type ?? ""} ${e.message ?? JSON.stringify(e)}`.trim();
      if (e.type === "RATE_LIMITED") throw new GitHubError(msg, false, true);
      // A partial answer (data present) is still usable when the error is about one node.
      if (body.data && e.type === "NOT_FOUND") return body.data;
      // Anything but rate limiting is an answer about the request itself (unknown id, invalid value): retrying will not help.
      throw new GitHubError(msg, true);
    }
    if (!res.ok) throw new GitHubError(`${op}: HTTP ${res.status}`, res.status >= 400 && res.status < 500);
    return body.data;
  }

  // ------------------------------------------------------------------ reads

  async rateLimit(): Promise<RateLimit> {
    if (this.lastRate && Date.now() - this.lastRate.at < RATE_CACHE_MS) return this.lastRate.rate;
    const d = await this.gql(Q.RateLimit);
    return { remaining: d.rateLimit.remaining, limit: d.rateLimit.limit, resetAt: d.rateLimit.resetAt };
  }

  async viewerLogin(): Promise<string> { return (await this.gql(Q.Viewer)).viewer.login; }

  async projectFields(): Promise<ProjectFieldDef[]> {
    const d = await this.gql(Q.ProjectFields, { project: this.o.projectId });
    const nodes: any[] = d.node?.fields?.nodes ?? [];
    return nodes.filter((n) => n?.id).map((n) => ({
      id: n.id, name: n.name, dataType: n.dataType,
      options: n.options ? n.options.map((o: any) => ({ id: o.id, name: o.name, color: o.color }))
        : n.configuration ? [...(n.configuration.iterations ?? []), ...(n.configuration.completedIterations ?? [])]
          .sort((a: any, b: any) => String(a.startDate).localeCompare(String(b.startDate)))
          .map((i: any) => ({ id: i.id, name: i.title, color: "GRAY" }))
        : [],
    }));
  }

  async assignableUsers(): Promise<string[]> {
    const d = await this.gql(Q.AssignableUsers, { owner: this.owner, name: this.name });
    const nodes: any[] = d.repository.assignableUsers.nodes;
    return nodes.map((u) => u.login);
  }

  async repoMeta(): Promise<RepoMeta> {
    const d = await this.gql(Q.RepoMeta, { owner: this.owner, name: this.name, project: this.o.projectId });
    const labels: any[] = d.repository.labels.nodes;
    return { labels: labels.map((l) => ({ name: l.name, color: String(l.color ?? "ededed").toLowerCase(), description: l.description || null })), project: { title: d.node.title, number: d.node.number, url: d.node.url } };
  }

  async searchAssigned(query: string, after?: string | null): Promise<{ items: ListedIssue[]; endCursor: string | null }> {
    const d = await this.gql(Q.Assigned, { query, after: after ?? null });
    const conn = d.search;
    return { items: conn.nodes.filter((n: any) => n?.id).map((n: any) => parseListed(n, this.o.projectId)), endCursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
  }

  async issueDetails(nodeIds: string[]): Promise<GhIssue[]> {
    const out: GhIssue[] = [];
    for (let i = 0; i < nodeIds.length; i += DETAILS_PAGE) {
      const d = await this.gql(Q.Details, { ids: nodeIds.slice(i, i + DETAILS_PAGE) });
      for (const n of d.nodes ?? []) if (n?.id) out.push(this.parseIssue(n));
    }
    return out;
  }

  async moreComments(nodeId: string, after: string): Promise<{ comments: GhComment[]; endCursor: string | null }> {
    const d = await this.gql(Q.MoreComments, { id: nodeId, after });
    const conn = d.node.comments;
    return { comments: conn.nodes.map(parseComment), endCursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
  }

  /** One details node → GhIssue. Fields it doesn't read (PRs, Project items in older fixtures) are ignored. */
  parseIssue(n: any): GhIssue {
    const me = n.id as string, myNum: number | undefined = n.number;
    const links: Link[] = [];
    const link = (kind: Link["kind"], from: { id: string; number?: number }, to: { id: string; number?: number }) => {
      const l: Link = { kind, from: from.id, to: to.id };
      if (typeof from.number === "number") l.fromNumber = from.number;
      if (typeof to.number === "number") l.toNumber = to.number;
      links.push(l);
    };
    const self = { id: me, number: myNum };
    if (n.parent?.id) link("parent", n.parent, self);
    for (const x of n.subIssues?.nodes ?? []) if (x?.id) link("parent", self, x);
    for (const x of n.blockedBy?.nodes ?? []) if (x?.id) link("blocked_by", self, x);
    for (const x of n.blocking?.nodes ?? []) if (x?.id) link("blocked_by", x, self);
    for (const x of n.relatesTo?.nodes ?? []) if (x?.id) (me < x.id ? link("relates_to", self, x) : link("relates_to", x, self));
    return {
      nodeId: me, number: n.number, repo: n.repository?.nameWithOwner ?? "", title: n.title, body: n.body ?? "",
      state: n.state, stateReason: n.stateReason ?? null,
      author: n.author?.login ?? "ghost", createdAt: n.createdAt, updatedAt: n.updatedAt, closedAt: n.closedAt ?? null,
      labels: (n.labels?.nodes ?? []).map((l: any) => l.name).sort(), assignees: (n.assignees?.nodes ?? []).map((a: any) => a.login).sort(),
      links, comments: (n.comments?.nodes ?? []).map(parseComment),
      commentsEndCursor: n.comments?.pageInfo?.hasNextPage ? n.comments.pageInfo.endCursor : null,
    };
  }
}

/** One Assigned search node → ListedIssue. Status and onProject come from the item on `projectId` only. */
export function parseListed(n: any, projectId: string): ListedIssue {
  const item = (n.projectItems?.nodes ?? []).find((it: any) => it?.project?.id === projectId);
  return {
    nodeId: n.id, number: n.number, updatedAt: n.updatedAt, closedAt: n.closedAt ?? null,
    state: n.state, status: item?.fieldValueByName?.name ?? null, onProject: !!item, repo: n.repository?.nameWithOwner ?? "",
  };
}

function parseComment(c: any): GhComment {
  return { id: c.databaseId, nodeId: c.id, author: c.author?.login ?? "ghost", body: c.body ?? "", createdAt: c.createdAt, updatedAt: c.updatedAt };
}
