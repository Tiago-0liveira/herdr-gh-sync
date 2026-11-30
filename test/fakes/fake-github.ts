import seed from "../fixtures/github/sandbox-seed.json";
import repoMetaFx from "../fixtures/github/RepoMeta.json";
import type { GitHubClient, RateLimit, RepoInfo, RepoMeta } from "../../src/sync/github.ts";
import type { AccountReading, ErrorCause, FieldMap, FieldName, GhComment, GhIssue, Json, LinkedProject, Link, ListedIssue, ProjectFieldDef, RepoLabel } from "../../src/shared/types.ts";
import { ISSUE_FIELDS, PROJECT_FIELDS } from "../../src/shared/types.ts";
import { GitHubError } from "../../src/shared/errors.ts";
import { ghError } from "../../src/sync/errors.ts";
import { FakeClock } from "./clock.ts";

type FailKind = "network" | "permanent" | "rate" | ErrorCause;
const clone = <T>(x: T): T => structuredClone(x);
const linkEq = (a: Link, b: Link) => a.kind === b.kind && a.from === b.from && a.to === b.to;
const canon = (l: Link): Link => (l.kind === "relates_to" && l.from > l.to ? { kind: l.kind, from: l.to, to: l.from } : { kind: l.kind, from: l.from, to: l.to });
/** What the fake holds per issue: a details snapshot plus its Project item (Status lives on the item). */
type Raw = Omit<GhIssue, "closedAt"> & { itemId: string | null; projectFields: Record<string, Json> };

/**
 * An in-memory GitHub modelled on the sandbox, read through the GitHubClient seam only. Counts points like the
 * spec's dry-run table (scan 1, search 1, details 1 per 10 issues) and records every call. Test controls
 * (`…OnGitHub`, `failNext`, `setRemaining`, `setOptions`) stand for people changing GitHub.
 */
export class FakeGitHub implements GitHubClient {
  readonly repo: string = seed.repo;
  readonly repoId: string = seed.repoId;
  /** The Project the hub reads (null: none). useProject switches it. */
  projectId: string | null = seed.projectId;
  /** The Projects linked to the repo, as repoInfo returns them. */
  linked: LinkedProject[] = [{ id: seed.projectId, number: seed.project.number, title: seed.project.title,
    statusOptions: (seed.fields as ProjectFieldDef[]).find((f) => f.name === "Status")!.options.map((o) => ({ name: o.name, color: o.color })) }];
  /** Ids of the other Projects each issue (node id) has an item on, besides the hub's. */
  otherItems = new Map<string, string[]>();
  private reading: AccountReading | null = null;
  viewer: string = seed.viewer;
  private issues = new Map<string, Raw>();
  /** When each CLOSED issue closed: node id → ISO. */
  private closedAt = new Map<string, string>();
  private links: Link[] = [];
  private fields: ProjectFieldDef[] = clone(seed.fields as ProjectFieldDef[]);
  private assignable: string[] = [...seed.assignable];
  /** The seed's label names, with the colors and descriptions recorded from the sandbox (GitHub's grey otherwise). */
  private labels: RepoLabel[] = seed.labels.map((name) => {
    const r = (repoMetaFx.response.data.repository.labels.nodes as { name: string; color: string; description: string | null }[]).find((l) => l.name === name);
    return { name, color: r?.color ?? "ededed", description: r?.description ?? null };
  });
  private nextCommentId = 8_000_000_000;
  private nextItem = 1;
  private points = 0;
  private remaining = 5000;
  private fails = new Map<string, FailKind[]>();
  readonly clock: { now(): Date };
  calls: { op: string; args: Json }[] = [];
  unreachable = false;

  constructor(opts: { clock?: { now(): Date }; empty?: boolean } = {}) {
    this.clock = opts.clock ?? new FakeClock();
    if (opts.empty) return;
    for (const raw of seed.issues as unknown as Raw[]) {
      const i = clone(raw);
      for (const l of i.links) if (!this.links.some((x) => linkEq(x, canon(l)))) this.links.push(canon(l));
      i.links = [];
      this.issues.set(i.nodeId, i);
      if (i.state === "CLOSED") this.closedAt.set(i.nodeId, (raw as Raw & { closedAt?: string }).closedAt ?? i.updatedAt);
    }
  }

  // ------------------------------------------------------------------ test controls

  failNext(op: string, kind: FailKind) { this.fails.set(op, [...(this.fails.get(op) ?? []), kind]); }
  setRemaining(n: number) { this.remaining = n; }
  allIssues(): GhIssue[] { return [...this.issues.values()].map((i) => this.snapshot(i)); }
  allLinks(): Link[] { return clone(this.links); }
  issue(number: number): GhIssue {
    const i = [...this.issues.values()].find((x) => x.number === number);
    if (!i) throw new Error(`no issue #${number}`);
    return this.snapshot(i);
  }
  private raw(number: number): Raw {
    const i = [...this.issues.values()].find((x) => x.number === number);
    if (!i) throw new Error(`no issue #${number}`);
    return i;
  }
  private touch(i: Raw) { i.updatedAt = this.stamp(); }
  private stamp() { return this.clock.now().toISOString().replace(/\.\d{3}Z$/, "Z"); }

  /** A person edits the issue on github.com. */
  editOnGitHub(number: number, patch: FieldMap & { comments?: never }) {
    const i = this.raw(number);
    this.applyPatch(i, patch);
    this.touch(i);
    if (patch.state === "CLOSED" && !this.closedAt.has(i.nodeId)) this.closedAt.set(i.nodeId, i.updatedAt);
    if (patch.state === "OPEN") this.closedAt.delete(i.nodeId);
  }
  /** Someone moves the issue's card on the Project board: GitHub doesn't bump the issue's updatedAt for that. */
  setStatusOnGitHub(number: number, status: string | null) {
    const i = this.raw(number);
    if (status === null) delete i.projectFields.Status; else i.projectFields.Status = status;
  }
  closeOnGitHub(number: number) {
    const i = this.raw(number);
    i.state = "CLOSED"; i.stateReason = "COMPLETED";
    this.touch(i);
    this.closedAt.set(i.nodeId, i.updatedAt);
  }
  assignOnGitHub(number: number, logins: string[]) {
    const i = this.raw(number);
    i.assignees = [...logins].sort();
    this.touch(i);
  }
  /** Bulk seed (for paging): `n` open issues on the Project, numbered after the last one. */
  addIssues(n: number, over: Partial<Omit<GhIssue, "closedAt">> = {}) {
    for (let k = 0; k < n; k++) {
      const i = this.raw(this.createOnGitHub("someone", `bulk ${k}`, "").number);
      Object.assign(i, clone(over));
      if (i.state === "CLOSED") this.closedAt.set(i.nodeId, i.updatedAt);
    }
  }
  commentOnGitHub(number: number, author: string, body: string): GhComment {
    const i = this.raw(number);
    const t = this.stamp();
    const c: GhComment = { id: this.nextCommentId++, nodeId: "", author, body, createdAt: t, updatedAt: t };
    c.nodeId = `IC_${c.id}`;
    i.comments.push(c);
    this.touch(i);
    return clone(c);
  }
  deleteCommentOnGitHub(number: number, commentId: number) {
    const i = this.raw(number);
    i.comments = i.comments.filter((c) => c.id !== commentId);
    this.touch(i);
  }
  /** Someone adds a label to the repo on github.com. */
  createLabelOnGitHub(name: string, color: string, description: string | null = null) { this.labels.push({ name, color, description }); }
  linkOnGitHub(l: Link, remove = false) {
    const c = canon(l);
    this.links = this.links.filter((x) => !linkEq(x, c));
    if (!remove) this.links.push(c);
    for (const n of [c.from, c.to]) { const i = this.issues.get(n); if (i) this.touch(i); }
  }
  deleteIssueOnGitHub(number: number) {
    const i = this.raw(number);
    this.issues.delete(i.nodeId);
    this.links = this.links.filter((l) => l.from !== i.nodeId && l.to !== i.nodeId);
  }
  removeFromProjectOnGitHub(number: number) { const i = this.raw(number); i.itemId = null; this.touch(i); }
  /** A person opens an issue on github.com (optionally adding it to the Project). */
  createOnGitHub(author: string, title: string, body: string, onProject = true): GhIssue {
    const number = Math.max(0, ...[...this.issues.values()].map((i) => i.number)) + 1;
    const t = this.stamp();
    const i: Raw = {
      nodeId: `I_gh${number}`, number, repo: this.repo, title, body, state: "OPEN", stateReason: null,
      author, createdAt: t, updatedAt: t, labels: [], assignees: [],
      itemId: onProject ? `PVTI_gh${this.nextItem++}` : null, projectFields: {}, comments: [], commentsEndCursor: null, links: [],
    };
    this.issues.set(i.nodeId, i);
    return this.snapshot(i);
  }
  readdToProjectOnGitHub(number: number) { const i = this.raw(number); i.itemId = `PVTI_re${this.nextItem++}`; this.touch(i); }
  setOptions(field: string, names: string[]) {
    const f = this.fields.find((x) => x.name === field)!;
    f.options = names.map((n) => ({ id: `${field}_${n}`, name: n, color: "GRAY" }));
  }

  // ------------------------------------------------------------------ plumbing

  private async call(op: string, args: Json, cost: number) {
    this.calls.push({ op, args });
    if (this.unreachable) throw new GitHubError("network: GitHub unreachable", false);
    const f = this.fails.get(op);
    if (f?.length) {
      const kind = f.shift()!;
      if (kind === "permanent") throw new GitHubError(`permanent failure in ${op}`, true);
      if (kind === "rate") throw new GitHubError("rate limited", false, true);
      if (kind === "network") throw new GitHubError(`network failure in ${op}`, false);
      throw ghError(`${kind} failure in ${op}`, kind === "no_access" || kind === "no_project_scope" || kind === "other", kind);
    }
    this.points += cost;
    this.remaining -= cost;
    this.reading = { limit: 5000, used: 5000 - this.remaining, remaining: this.remaining, resetAt: this.resetAt(), at: this.clock.now().toISOString() };
  }
  /** GitHub's hour: resets on the next full hour of the fake clock. */
  private resetAt() { const t = this.clock.now().getTime(); return new Date(Math.floor(t / 3600_000) * 3600_000 + 3600_000).toISOString(); }
  private byNode(nodeId: string): Raw {
    const i = this.issues.get(nodeId);
    if (!i) throw new GitHubError(`NOT_FOUND: issue ${nodeId}`, true);
    return i;
  }
  /** A details read: no Project item, links with the numbers of their ends. */
  private snapshot(i: Raw): GhIssue {
    const { itemId: _item, projectFields: _pf, ...rest } = clone(i);
    const num = (node: string) => this.issues.get(node)?.number;
    const links = this.links.filter((l) => l.from === i.nodeId || l.to === i.nodeId).map((l) => {
      const out: Link = { ...l };
      const f = num(l.from), t = num(l.to);
      if (f !== undefined) out.fromNumber = f;
      if (t !== undefined) out.toNumber = t;
      return out;
    });
    return { ...rest, closedAt: i.state === "CLOSED" ? this.closedAt.get(i.nodeId) ?? i.updatedAt : null, links };
  }
  /** The Status of an issue's item on the Project (null when unset or off the Project). */
  statusOf(number: number): string | null {
    const i = this.raw(number);
    return i.itemId ? (i.projectFields.Status as string | undefined) ?? null : null;
  }
  private applyPatch(i: Raw, patch: FieldMap) {
    for (const [k, v] of Object.entries(patch) as [FieldName, Json][]) {
      if ((PROJECT_FIELDS as readonly string[]).includes(k)) {
        if (v === null || v === "") delete i.projectFields[k]; else i.projectFields[k] = v;
      } else if ((ISSUE_FIELDS as readonly string[]).includes(k)) {
        (i as any)[k] = v;
        if (k === "state" && v === "OPEN") i.stateReason = null;
      }
    }
  }

  // ------------------------------------------------------------------ GitHubClient: reads

  async rateLimit(): Promise<RateLimit> {
    await this.call("rateLimit", null, 0);
    return { remaining: this.remaining, limit: 5000, resetAt: this.resetAt(), used: 5000 - this.remaining };
  }
  lastRate(): AccountReading | null { return this.reading ? { ...this.reading } : null; }
  useProject(projectId: string | null) { this.projectId = projectId; }
  async repoInfo(): Promise<RepoInfo> {
    await this.call("repoInfo", null, 1);
    return { repoId: this.repoId, projects: clone(this.linked) };
  }
  async viewerLogin() { await this.call("viewerLogin", null, 0); return this.viewer; }
  async projectFields() {
    if (!this.projectId) return [];
    await this.call("projectFields", this.projectId, 1);
    return clone(this.fields);
  }
  async assignableUsers() { await this.call("assignableUsers", null, 1); return [...this.assignable]; }
  async repoMeta(): Promise<RepoMeta> {
    await this.call("repoMeta", null, 1);
    const p = this.projectId ? this.linked.find((x) => x.id === this.projectId) : undefined;
    return { labels: clone(this.labels), project: !this.projectId ? null : p && p.id !== seed.projectId ? { title: p.title, number: p.number, url: "" } : clone(seed.project) };
  }

  /** Understands what `assignedQuery` builds: `repo:<repo> is:issue is:open|is:closed assignee:<login> [closed:>=<iso>]`. */
  async searchAssigned(query: string, after?: string | null): Promise<{ items: ListedIssue[]; endCursor: string | null }> {
    if (!query.startsWith(`repo:${this.repo} `)) throw new Error(`fake GitHub only knows ${this.repo}: ${query}`);
    await this.call("searchAssigned", { query, after: after ?? null }, 1);
    const state = /\bis:(open|closed)\b/.exec(query)?.[1]?.toUpperCase();
    const login = /\bassignee:(\S+)/.exec(query)?.[1];
    const since = /\bclosed:>=(\S+)/.exec(query)?.[1];
    const all = [...this.issues.values()].filter((i) => (!state || i.state === state) && (!login || i.assignees.includes(login))
      && (!since || (i.state === "CLOSED" && Date.parse(this.closedAt.get(i.nodeId) ?? i.updatedAt) >= Date.parse(since))))
      .sort((a, b) => a.number - b.number);
    const start = after ? Number(after) : 0;
    const items = all.slice(start, start + 100).map((i): ListedIssue => ({
      nodeId: i.nodeId, number: i.number, updatedAt: i.updatedAt,
      closedAt: i.state === "CLOSED" ? this.closedAt.get(i.nodeId) ?? i.updatedAt : null,
      state: i.state, ...this.onHubProject(i), repo: i.repo,
      projects: [...(i.itemId ? [seed.projectId] : []), ...(this.otherItems.get(i.nodeId) ?? [])],
    }));
    return { items, endCursor: start + 100 < all.length ? String(start + 100) : null };
  }

  async issueDetails(nodeIds: string[]): Promise<GhIssue[]> {
    await this.call("issueDetails", nodeIds, Math.ceil(nodeIds.length / 10));
    const out: GhIssue[] = [];
    for (const n of nodeIds) {
      const i = this.issues.get(n);
      if (!i) continue;
      const s = this.snapshot(i);
      s.commentsEndCursor = s.comments.length > 100 ? "100" : null;
      s.comments = s.comments.slice(0, 100);
      out.push(s);
    }
    return out;
  }

  async moreComments(nodeId: string, after: string) {
    await this.call("moreComments", { nodeId, after }, 1);
    const all = this.byNode(nodeId).comments, start = Number(after);
    return { comments: clone(all.slice(start, start + 100)), endCursor: start + 100 < all.length ? String(start + 100) : null };
  }

  pointsUsed() { return this.points; }

  /** Status and onProject on the Project the hub reads: the seeded items live on the seed's Project. */
  private onHubProject(i: Raw): { status: string | null; onProject: boolean } {
    if (!this.projectId) return { status: null, onProject: false };
    if (this.projectId === seed.projectId) return { status: i.itemId ? (i.projectFields.Status as string | undefined) ?? null : null, onProject: !!i.itemId };
    return { status: null, onProject: (this.otherItems.get(i.nodeId) ?? []).includes(this.projectId) };
  }
}
