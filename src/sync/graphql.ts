import type { GitHubClient, RateLimit, RepoInfo, RepoMeta } from "./github.ts";
import type { AccountReading, GhComment, GhIssue, LinkedProject, Link, ListedIssue, ProjectFieldDef } from "../shared/types.ts";
import { GitHubError } from "../shared/errors.ts";
import { Q, operationName } from "./queries.ts";
import { causeOf, ghError } from "./errors.ts";

const ENDPOINT = "https://api.github.com/graphql";
const DETAILS_PAGE = 10;
const RATE_CACHE_MS = 10 * 60_000;

/** projectId null: run without a Project (no Status, no fields read). repoId may be null until read. now: for readings' `at`. */
export interface GraphQLOptions { token: string; repo: string; repoId: string | null; projectId: string | null; fetch?: typeof fetch; now?: () => Date }

/** The only code that calls api.github.com. It sends queries only: a mutation is refused before any request. */
export class GraphQLGitHub implements GitHubClient {
  private points = 0;
  private fetchFn: typeof fetch;
  private owner: string;
  private name: string;
  private lastRate_: { at: number; rate: AccountReading } | null = null;
  private projectId: string | null;
  private now: () => Date;

  constructor(private o: GraphQLOptions) {
    this.fetchFn = o.fetch ?? fetch;
    [this.owner, this.name] = o.repo.split("/") as [string, string];
    this.projectId = o.projectId;
    this.now = o.now ?? (() => new Date());
  }

  pointsUsed() { return this.points; }
  lastRate(): AccountReading | null { return this.lastRate_ ? { ...this.lastRate_.rate } : null; }
  useProject(projectId: string | null) { this.projectId = projectId; }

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
      throw ghError(`network: ${op}: ${(e as Error).message}`, false, "unreachable");
    }
    if (res.status === 401) throw ghError(`${op}: GitHub token rejected (401)`, false, "not_logged_in");
    if (res.status === 403 || res.status === 429) {
      const text = await res.text();
      // 429, or a 403 with a rate-limit sign, is rate limiting; any other 403 (SAML/SSO, policy) is no access.
      const limited = res.status === 429 || res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after") || /rate limit/i.test(text);
      if (limited) throw ghError(`${op}: rate limited (${res.status}) ${text.slice(0, 200)}`, false, "other", true);
      throw ghError(`${op}: forbidden (403) ${text.slice(0, 200)}`, true, "no_access");
    }
    if (res.status >= 500) throw ghError(`${op}: GitHub ${res.status}`, false, "unreachable");
    let body: any;
    try { body = await res.json(); } catch { throw ghError(`${op}: invalid JSON (${res.status})`, false, "unreachable"); }
    const rl = body?.data?.rateLimit;
    if (rl) {
      this.points += rl.cost ?? 0;
      const reading = readingOf(rl, this.now());
      if (!this.lastRate_ || reading.at >= this.lastRate_.rate.at) this.lastRate_ = { at: Date.now(), rate: reading };
    }
    if (body?.errors?.length) {
      const e = body.errors[0];
      const msg = `${op}: ${e.type ?? ""} ${e.message ?? JSON.stringify(e)}`.trim();
      if (e.type === "RATE_LIMITED") throw ghError(msg, false, "other", true);
      // A partial answer (data present) is still usable when the error is about one node.
      if (body.data && e.type === "NOT_FOUND" && !(op in REPO_OPS && body.data.repository === null)) return body.data;
      // Anything but rate limiting is an answer about the request itself (unknown id, invalid value): retrying will not help.
      throw ghError(msg, true, causeOf(msg, e.type));
    }
    if (!res.ok) throw ghError(`${op}: HTTP ${res.status}`, res.status >= 400 && res.status < 500, "other");
    return body.data;
  }

  // ------------------------------------------------------------------ reads

  async rateLimit(): Promise<RateLimit> {
    // A cached reading describes its hour only: once resetAt has passed it says nothing (a paused hub would stay paused).
    if (this.lastRate_ && Date.now() - this.lastRate_.at < RATE_CACHE_MS && this.now().getTime() < Date.parse(this.lastRate_.rate.resetAt)) {
      const { remaining, limit, resetAt, used } = this.lastRate_.rate;
      return { remaining, limit, resetAt, used };
    }
    const d = await this.gql(Q.RateLimit);
    const r = readingOf(d.rateLimit, this.now());
    return { remaining: r.remaining, limit: r.limit, resetAt: r.resetAt, used: r.used };
  }

  async viewerLogin(): Promise<string> { return (await this.gql(Q.Viewer)).viewer.login; }

  async projectFields(): Promise<ProjectFieldDef[]> {
    if (!this.projectId) return [];
    const d = await this.gql(Q.ProjectFields, { project: this.projectId });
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
    this.mustRepo(d, "AssignableUsers");
    const nodes: any[] = d.repository.assignableUsers.nodes;
    return nodes.map((u) => u.login);
  }

  async repoMeta(): Promise<RepoMeta> {
    const d = this.projectId
      ? await this.gql(Q.RepoMeta, { owner: this.owner, name: this.name, project: this.projectId })
      : await this.gql(Q.RepoLabels, { owner: this.owner, name: this.name });
    this.mustRepo(d, "RepoMeta");
    const labels: any[] = d.repository.labels.nodes;
    return {
      labels: labels.map((l) => ({ name: l.name, color: String(l.color ?? "ededed").toLowerCase(), description: l.description || null })),
      project: this.projectId && d.node ? { title: d.node.title, number: d.node.number, url: d.node.url } : null,
    };
  }

  async repoInfo(): Promise<RepoInfo> {
    const d = await this.gql(Q.RepoInfo, { owner: this.owner, name: this.name });
    this.mustRepo(d, "RepoInfo");
    return { repoId: d.repository.id, projects: parseLinkedProjects(d.repository.projectsV2) };
  }

  private mustRepo(d: any, op: string) {
    if (!d?.repository) throw ghError(`${op}: no access to ${this.o.repo} (repository is null)`, true, "no_access");
  }

  async searchAssigned(query: string, after?: string | null): Promise<{ items: ListedIssue[]; endCursor: string | null }> {
    const d = await this.gql(this.projectId ? Q.Assigned : Q.AssignedNoStatus, { query, after: after ?? null });
    const conn = d.search;
    return { items: conn.nodes.filter((n: any) => n?.id).map((n: any) => parseListed(n, this.projectId)), endCursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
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

/** One Assigned search node → ListedIssue. Status and onProject come from the item on `projectId` only (none: null/false);
 *  `projects` lists every Project the issue has an item on. */
export function parseListed(n: any, projectId: string | null): ListedIssue {
  const items: any[] = (n.projectItems?.nodes ?? []).filter((it: any) => it?.project?.id);
  const item = projectId ? items.find((it) => it.project.id === projectId) : undefined;
  return {
    nodeId: n.id, number: n.number, updatedAt: n.updatedAt, closedAt: n.closedAt ?? null,
    state: n.state, status: item?.fieldValueByName?.name ?? null, onProject: !!item, repo: n.repository?.nameWithOwner ?? "",
    projects: [...new Set(items.map((it) => it.project.id as string))],
  };
}

/** A `projectsV2` connection → linked Projects with their Status options (none when the field is missing). */
export function parseLinkedProjects(conn: any): LinkedProject[] {
  return (conn?.nodes ?? []).filter((p: any) => p?.id).map((p: any) => ({
    id: p.id, number: p.number, title: p.title,
    statusOptions: (p.field?.options ?? []).map((o: any) => ({ name: o.name, color: o.color })),
  }));
}

/** A response's rateLimit → an account reading taken `at`; `used` falls back to limit − remaining. */
export function readingOf(rl: any, at: Date): AccountReading {
  return { limit: rl.limit, used: typeof rl.used === "number" ? rl.used : rl.limit - rl.remaining, remaining: rl.remaining, resetAt: rl.resetAt, at: at.toISOString() };
}

/** Operations whose `repository: null` means the login can't read the repo. */
const REPO_OPS: Record<string, true> = { RepoMeta: true, RepoLabels: true, RepoInfo: true, AssignableUsers: true };

function parseComment(c: any): GhComment {
  return { id: c.databaseId, nodeId: c.id, author: c.author?.login ?? "ghost", body: c.body ?? "", createdAt: c.createdAt, updatedAt: c.updatedAt };
}
