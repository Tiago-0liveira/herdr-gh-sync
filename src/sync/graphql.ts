import type { GitHubClient, ItemRef, RateLimit, RepoMeta, SearchHit } from "./github.ts";
import type { FieldMap, FieldName, GhComment, GhIssue, GhPr, Json, Link, PrChecks, ProjectFieldDef } from "../shared/types.ts";
import { PROJECT_FIELDS } from "../shared/types.ts";
import { GitHubError } from "../shared/errors.ts";
import { M, Q, operationName } from "./queries.ts";

const ENDPOINT = "https://api.github.com/graphql";
const DETAILS_PAGE = 10;
const PULL_STATUS_PAGE = 50;
const RATE_CACHE_MS = 10 * 60_000;

export interface GraphQLOptions { token: string; repo: string; repoId: string; projectId: string; fetch?: typeof fetch }

/** The only code that calls api.github.com. */
export class GraphQLGitHub implements GitHubClient {
  private points = 0;
  private fetchFn: typeof fetch;
  private owner: string;
  private name: string;
  private fieldCache: ProjectFieldDef[] | null = null;
  private labelIds: Map<string, string> | null = null;
  private milestoneIds: Map<string, string> | null = null;
  private userIds: Map<string, string> | null = null;
  private lastRate: { at: number; rate: RateLimit } | null = null;

  constructor(private o: GraphQLOptions) {
    this.fetchFn = o.fetch ?? fetch;
    [this.owner, this.name] = o.repo.split("/") as [string, string];
  }

  pointsUsed() { return this.points; }

  private async gql(doc: string, variables: Record<string, unknown> = {}): Promise<any> {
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
    } else if (doc.trimStart().startsWith("mutation")) this.points += 1;
    if (body?.errors?.length) {
      const e = body.errors[0];
      const msg = `${op}: ${e.type ?? ""} ${e.message ?? JSON.stringify(e)}`.trim();
      if (e.type === "RATE_LIMITED") throw new GitHubError(msg, false, true);
      // A partial answer (data present) to a query is still usable when the error is about one node.
      if (body.data && !doc.trimStart().startsWith("mutation") && e.type === "NOT_FOUND") return body.data;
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
    this.fieldCache = nodes.filter((n) => n?.id).map((n) => ({
      id: n.id, name: n.name, dataType: n.dataType,
      options: n.options ? n.options.map((o: any) => ({ id: o.id, name: o.name, color: o.color }))
        : n.configuration ? [...(n.configuration.iterations ?? []), ...(n.configuration.completedIterations ?? [])]
          .sort((a: any, b: any) => String(a.startDate).localeCompare(String(b.startDate)))
          .map((i: any) => ({ id: i.id, name: i.title, color: "GRAY" }))
        : [],
    }));
    return structuredClone(this.fieldCache);
  }

  async assignableUsers(): Promise<string[]> {
    const d = await this.gql(Q.AssignableUsers, { owner: this.owner, name: this.name });
    const nodes: any[] = d.repository.assignableUsers.nodes;
    this.userIds = new Map(nodes.map((u) => [u.login, u.id]));
    return nodes.map((u) => u.login);
  }

  async repoMeta(): Promise<RepoMeta> {
    const d = await this.gql(Q.RepoMeta, { owner: this.owner, name: this.name, project: this.o.projectId });
    const labels: any[] = d.repository.labels.nodes, ms: any[] = d.repository.milestones.nodes;
    this.labelIds = new Map(labels.map((l) => [l.name, l.id]));
    this.milestoneIds = new Map(ms.map((m) => [m.title, m.id]));
    return { labels: labels.map((l) => ({ name: l.name, color: String(l.color ?? "ededed").toLowerCase(), description: l.description || null })), milestones: ms.map((m) => m.title), project: { title: d.node.title, number: d.node.number, url: d.node.url } };
  }

  async listItems(opts: { query?: string; after?: string | null }): Promise<{ items: ItemRef[]; endCursor: string | null }> {
    const d = await this.gql(Q.Items, { project: this.o.projectId, query: opts.query ?? null, after: opts.after ?? null });
    const conn = d.node.items;
    const items: ItemRef[] = conn.nodes.filter((n: any) => n?.content?.__typename === "Issue")
      .map((n: any) => ({ itemId: n.id, issueNodeId: n.content.id, updatedAt: maxIso(n.updatedAt, n.content.updatedAt), assignees: logins(n.content.assignees) }));
    return { items, endCursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
  }

  async searchIssues(sinceIso: string, after?: string | null): Promise<{ items: SearchHit[]; endCursor: string | null }> {
    const d = await this.gql(Q.Search, { query: `repo:${this.o.repo} is:issue updated:>=${sinceIso}`, after: after ?? null });
    const conn = d.search;
    return { items: conn.nodes.filter((n: any) => n?.id).map((n: any) => ({ nodeId: n.id, assignees: logins(n.assignees) })), endCursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
  }

  async issueDetails(nodeIds: string[]): Promise<GhIssue[]> {
    const out: GhIssue[] = [];
    for (let i = 0; i < nodeIds.length; i += DETAILS_PAGE) {
      const d = await this.gql(Q.Details, { ids: nodeIds.slice(i, i + DETAILS_PAGE) });
      for (const n of d.nodes ?? []) if (n?.id) out.push(this.parseIssue(n));
    }
    return out;
  }

  async pullStatus(ids: string[]): Promise<GhPr[]> {
    const out: GhPr[] = [];
    for (let i = 0; i < ids.length; i += PULL_STATUS_PAGE) {
      const d = await this.gql(Q.PullStatus, { ids: ids.slice(i, i + PULL_STATUS_PAGE) });
      for (const n of d.nodes ?? []) if (n?.id && n.number != null) out.push(parsePr(n));
    }
    return out;
  }

  async moreComments(nodeId: string, after: string): Promise<{ comments: GhComment[]; endCursor: string | null }> {
    const d = await this.gql(Q.MoreComments, { id: nodeId, after });
    const conn = d.node.comments;
    return { comments: conn.nodes.map(parseComment), endCursor: conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null };
  }

  async recentIssues(n: number) {
    const d = await this.gql(Q.RecentIssues, { owner: this.owner, name: this.name, n });
    return (d.repository.issues.nodes as any[]).map((i) => ({ nodeId: i.id, number: i.number, body: i.body, author: i.author?.login ?? "ghost" }));
  }

  parseIssue(n: any): GhIssue {
    const me = n.id as string;
    const links: Link[] = [];
    if (n.parent?.id) links.push({ kind: "parent", from: n.parent.id, to: me });
    for (const s of n.subIssues?.nodes ?? []) links.push({ kind: "parent", from: me, to: s.id });
    for (const b of n.blockedBy?.nodes ?? []) links.push({ kind: "blocked_by", from: me, to: b.id });
    for (const b of n.blocking?.nodes ?? []) links.push({ kind: "blocked_by", from: b.id, to: me });
    for (const r of n.relatesTo?.nodes ?? []) links.push(me < r.id ? { kind: "relates_to", from: me, to: r.id } : { kind: "relates_to", from: r.id, to: me });
    const item = (n.projectItems?.nodes ?? []).find((it: any) => it?.project?.id === this.o.projectId);
    const projectFields: FieldMap = {};
    for (const v of item?.fieldValues?.nodes ?? []) {
      const fname = v?.field?.name as string | undefined;
      if (!fname || !(PROJECT_FIELDS as readonly string[]).includes(fname)) continue;
      const val = v.name ?? v.text ?? v.number ?? v.date ?? v.title ?? null;
      if (val !== null) projectFields[fname as FieldName] = val;
    }
    const prs: GhPr[] = (n.closedByPullRequestsReferences?.nodes ?? []).filter((p: any) => p).map(parsePr);
    return {
      nodeId: me, number: n.number, repo: n.repository?.nameWithOwner ?? "", title: n.title, body: n.body ?? "",
      state: n.state, stateReason: n.stateReason ?? null, duplicateOf: n.duplicateOf?.id ?? null,
      author: n.author?.login ?? "ghost", createdAt: n.createdAt, updatedAt: n.updatedAt,
      labels: (n.labels?.nodes ?? []).map((l: any) => l.name).sort(), assignees: (n.assignees?.nodes ?? []).map((a: any) => a.login).sort(),
      milestone: n.milestone?.title ?? null, issueType: n.issueType?.name ?? null,
      itemId: item?.id ?? null, itemArchived: !!item?.isArchived, projectFields,
      comments: (n.comments?.nodes ?? []).map(parseComment),
      commentsEndCursor: n.comments?.pageInfo?.hasNextPage ? n.comments.pageInfo.endCursor : null,
      links, prs,
    };
  }

  // ------------------------------------------------------------------ writes

  async createTextField(name: string): Promise<ProjectFieldDef> {
    const d = await this.gql(M.CreateTextField, { project: this.o.projectId, name });
    const f = d.createProjectV2Field.projectV2Field;
    this.fieldCache = null;
    return { id: f.id, name: f.name, dataType: f.dataType, options: [] };
  }

  async createIssue(i: { title: string; body: string }) {
    const d = await this.gql(M.CreateIssue, { repo: this.o.repoId, title: i.title, body: i.body });
    return { nodeId: d.createIssue.issue.id as string, number: d.createIssue.issue.number as number };
  }

  private async ids(kind: "labels" | "milestones" | "users", names: string[]): Promise<string[]> {
    const get = () => (kind === "labels" ? this.labelIds : kind === "milestones" ? this.milestoneIds : this.userIds);
    if (!get() || names.some((n) => !get()!.has(n))) { if (kind === "users") await this.assignableUsers(); else await this.repoMeta(); }
    return names.map((n) => {
      const id = get()!.get(n);
      if (!id) throw new GitHubError(`unknown ${kind === "users" ? "user" : kind.slice(0, -1)} ${n}`, true);
      return id;
    });
  }

  async updateIssue(nodeId: string, patch: FieldMap): Promise<void> {
    const input: Record<string, unknown> = { id: nodeId };
    if ("title" in patch) input.title = patch.title;
    if ("body" in patch) input.body = patch.body ?? "";
    if ("labels" in patch) input.labelIds = await this.ids("labels", (patch.labels as string[]) ?? []);
    if ("assignees" in patch) input.assigneeIds = await this.ids("users", (patch.assignees as string[]) ?? []);
    if ("milestone" in patch) input.milestoneId = patch.milestone ? (await this.ids("milestones", [patch.milestone as string]))[0] : null;
    if ("issueType" in patch) throw new GitHubError("changing the issue type is not supported by the hub", true);
    if (Object.keys(input).length === 1) return;
    await this.gql(M.UpdateIssue, { input });
  }

  async closeIssue(nodeId: string, reason: string, duplicateOf?: string) {
    await this.gql(M.CloseIssue, { id: nodeId, reason: reason || "COMPLETED", dup: duplicateOf ?? null });
  }
  async reopenIssue(nodeId: string) { await this.gql(M.ReopenIssue, { id: nodeId }); }

  async addToProject(issueNodeId: string) {
    const d = await this.gql(M.AddToProject, { project: this.o.projectId, content: issueNodeId });
    return { itemId: d.addProjectV2ItemById.item.id as string };
  }

  async setProjectField(itemId: string, field: FieldName, value: Json): Promise<void> {
    let def = (this.fieldCache ?? (await this.projectFields())).find((f) => f.name === field);
    const optionId = (d: ProjectFieldDef | undefined) => d?.options.find((o) => o.name === value)?.id;
    if (!def || ((def.dataType === "SINGLE_SELECT" || def.dataType === "ITERATION") && value !== null && !optionId(def))) {
      def = (await this.projectFields()).find((f) => f.name === field); // options may have changed on GitHub
    }
    if (!def) throw new GitHubError(`unknown Project field ${field}`, true);
    if (value === null || value === "") { await this.gql(M.ClearField, { project: this.o.projectId, item: itemId, field: def.id }); return; }
    let v: Record<string, unknown>;
    switch (def.dataType) {
      case "SINGLE_SELECT": { const id = optionId(def); if (!id) throw new GitHubError(`unknown option ${String(value)} for ${field}`, true); v = { singleSelectOptionId: id }; break; }
      case "ITERATION": { const id = optionId(def); if (!id) throw new GitHubError(`unknown iteration ${String(value)}`, true); v = { iterationId: id }; break; }
      case "NUMBER": v = { number: Number(value) }; break;
      case "DATE": v = { date: String(value) }; break;
      case "TEXT": v = { text: String(value) }; break;
      default: throw new GitHubError(`field ${field} (${def.dataType}) cannot be set`, true);
    }
    await this.gql(M.SetField, { project: this.o.projectId, item: itemId, field: def.id, value: v });
  }

  async addComment(nodeId: string, body: string) {
    const d = await this.gql(M.AddComment, { id: nodeId, body });
    const n = d.addComment.commentEdge.node;
    return { id: n.databaseId as number, nodeId: n.id as string };
  }
  async updateComment(commentNodeId: string, body: string) { await this.gql(M.UpdateComment, { id: commentNodeId, body }); }
  async deleteComment(commentNodeId: string) { await this.gql(M.DeleteComment, { id: commentNodeId }); }

  async addLink(l: Link) {
    const [doc, a, b] = l.kind === "parent" ? [M.AddSubIssue, l.from, l.to] : l.kind === "blocked_by" ? [M.AddBlockedBy, l.from, l.to] : [M.AddRelatesTo, l.from, l.to];
    await this.gql(doc, { a, b });
  }
  async removeLink(l: Link) {
    const [doc, a, b] = l.kind === "parent" ? [M.RemoveSubIssue, l.from, l.to] : l.kind === "blocked_by" ? [M.RemoveBlockedBy, l.from, l.to] : [M.RemoveRelatesTo, l.from, l.to];
    await this.gql(doc, { a, b });
  }
}

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/** One PR node (PR_FIELDS) → GhPr. Tolerates every field missing: an old fixture or sparse data. */
export function parsePr(p: any): GhPr {
  const head: string | null = p?.headRefOid ?? null;
  const prAuthor: string | null = p?.author?.login ?? null;
  const byTime = (a: any, b: any) => String(b.submittedAt ?? "").localeCompare(String(a.submittedAt ?? ""));
  // Reviews by the PR's own author never count (a reply to a review is a "COMMENTED" review on GitHub).
  const submitted = ((p?.reviews?.nodes ?? []) as any[]).filter((r) => r && r.state !== "PENDING" && !(prAuthor && r.author?.login === prAuthor)).sort(byTime);
  const onHead = submitted.filter((r) => head !== null && r.commit?.oid === head);
  const decision: string | null = p?.reviewDecision ?? null;
  const decisive = decision === "APPROVED" || decision === "CHANGES_REQUESTED";
  const latest = new Map<string, any>(); // login → newest approve / request-changes review
  for (const r of submitted) {
    const login = r.author?.login;
    if (login && (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED") && !latest.has(login)) latest.set(login, r);
  }
  const deciders = decisive ? [...latest].filter(([, r]) => r.state === decision).map(([login]) => login) : [];
  const decidedOnHead = decisive && onHead.some((r) => r.state === decision);
  const commit = p?.commits?.nodes?.[0]?.commit ?? null;
  const ctx = commit?.statusCheckRollup?.contexts ?? null;
  let checks: PrChecks | null = null;
  const failedChecks: string[] = [];
  if (ctx && (ctx.totalCount ?? 0) > 0) {
    checks = { passed: 0, failed: 0, running: 0, total: ctx.totalCount };
    for (const c of (ctx.nodes ?? []) as any[]) {
      if (!c) continue;
      let kind: "passed" | "failed" | "running";
      if (c.__typename === "StatusContext") kind = c.state === "SUCCESS" ? "passed" : c.state === "FAILURE" || c.state === "ERROR" ? "failed" : "running";
      else kind = c.status !== "COMPLETED" ? "running" : PASSED.has(c.conclusion) ? "passed" : "failed";
      checks[kind]++;
      if (kind === "failed" && failedChecks.length < 5) failedChecks.push(String(c.name ?? c.context ?? "?"));
    }
    // Past the 50 read, nothing is known about the rest: count them as still running.
    checks.running += Math.max(0, checks.total - checks.passed - checks.failed - checks.running);
  }
  const out: GhPr = { number: p.number, url: p.url, title: p.title, state: p.state,
    draft: !!p.isDraft, review: p.reviewDecision ?? null, reviewsOnHead: onHead.length, deciders, decidedOnHead,
    headOid: head, headAt: commit?.committedDate ?? null, checks, failedChecks, branch: p.headRefName ?? null };
  if (p.id) out.id = p.id;
  return out;
}

function parseComment(c: any): GhComment {
  return { id: c.databaseId, nodeId: c.id, author: c.author?.login ?? "ghost", body: c.body ?? "", createdAt: c.createdAt, updatedAt: c.updatedAt };
}
function maxIso(a: string, b: string | undefined): string { return !b || a > b ? a : b; }
/** An `assignees { nodes { login } }` selection → logins; a missing selection → null (unknown). */
function logins(conn: { nodes?: ({ login?: string } | null)[] } | undefined): string[] | null {
  return conn?.nodes ? conn.nodes.flatMap((n) => (n?.login ? [n.login] : [])) : null;
}
