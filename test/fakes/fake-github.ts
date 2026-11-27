import seed from "../fixtures/github/sandbox-seed.json";
import repoMetaFx from "../fixtures/github/RepoMeta.json";
import type { GitHubClient, ItemRef, RateLimit, RepoMeta } from "../../src/sync/github.ts";
import type { FieldMap, FieldName, GhComment, GhIssue, GhPr, Json, Link, ListedIssue, ProjectFieldDef, RepoLabel } from "../../src/shared/types.ts";
import { ISSUE_FIELDS, PROJECT_FIELDS } from "../../src/shared/types.ts";
import { GitHubError } from "../../src/shared/errors.ts";
import { FakeClock } from "./clock.ts";

type FailKind = "network" | "permanent" | "rate";
const clone = <T>(x: T): T => structuredClone(x);
const linkEq = (a: Link, b: Link) => a.kind === b.kind && a.from === b.from && a.to === b.to;
const canon = (l: Link): Link => (l.kind === "relates_to" && l.from > l.to ? { kind: l.kind, from: l.to, to: l.from } : { ...l });

/**
 * An in-memory GitHub modelled on the sandbox, read through the GitHubClient seam only. Counts points like the
 * spec's dry-run table (scan 1, search 1, details 1 per 10 issues) and records every call. Test controls
 * (`…OnGitHub`, `failNext`, `setRemaining`, `setOptions`) stand for people changing GitHub.
 */
export class FakeGitHub implements GitHubClient {
  readonly repo: string = seed.repo;
  readonly repoId: string = seed.repoId;
  readonly projectId: string = seed.projectId;
  viewer: string = seed.viewer;
  private issues = new Map<string, GhIssue>();
  /** When each CLOSED issue closed (GhIssue has no closedAt): node id → ISO. */
  private closedAt = new Map<string, string>();
  private links: Link[] = [];
  private fields: ProjectFieldDef[] = clone(seed.fields as ProjectFieldDef[]);
  private assignable: string[] = [...seed.assignable];
  /** The seed's label names, with the colors and descriptions recorded from the sandbox (GitHub's grey otherwise). */
  private labels: RepoLabel[] = seed.labels.map((name) => {
    const r = (repoMetaFx.response.data.repository.labels.nodes as { name: string; color: string; description: string | null }[]).find((l) => l.name === name);
    return { name, color: r?.color ?? "ededed", description: r?.description ?? null };
  });
  private milestones: string[] = [...seed.milestones];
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
    for (const raw of seed.issues as unknown as GhIssue[]) {
      const i = clone(raw);
      for (const l of i.links) if (!this.links.some((x) => linkEq(x, canon(l)))) this.links.push(canon(l));
      i.links = [];
      this.issues.set(i.nodeId, i);
      if (i.state === "CLOSED") this.closedAt.set(i.nodeId, (raw as GhIssue & { closedAt?: string }).closedAt ?? i.updatedAt);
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
  private raw(number: number): GhIssue {
    const i = [...this.issues.values()].find((x) => x.number === number);
    if (!i) throw new Error(`no issue #${number}`);
    return i;
  }
  private touch(i: GhIssue) { i.updatedAt = this.stamp(); }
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
  addIssues(n: number, over: Partial<GhIssue> = {}) {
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
    const i: GhIssue = {
      nodeId: `I_gh${number}`, number, repo: this.repo, title, body, state: "OPEN", stateReason: null, duplicateOf: null,
      author, createdAt: t, updatedAt: t, labels: [], assignees: [], milestone: null, issueType: null,
      itemId: onProject ? `PVTI_gh${this.nextItem++}` : null, itemArchived: false, projectFields: {}, comments: [], commentsEndCursor: null, links: [], prs: [],
    };
    this.issues.set(i.nodeId, i);
    return this.snapshot(i);
  }
  /** A PR linked to an issue changes on GitHub (a review, a check). Replaces or adds by number; the issue's updatedAt stays. */
  setPrOnGitHub(issueNumber: number, pr: GhPr) {
    const i = this.raw(issueNumber);
    const at = i.prs.findIndex((p) => p.number === pr.number);
    if (at >= 0) i.prs[at] = clone(pr); else i.prs.push(clone(pr));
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
      throw new GitHubError(`network failure in ${op}`, false);
    }
    this.points += cost;
    this.remaining -= cost;
  }
  private byNode(nodeId: string): GhIssue {
    const i = this.issues.get(nodeId);
    if (!i) throw new GitHubError(`NOT_FOUND: issue ${nodeId}`, true);
    return i;
  }
  private snapshot(i: GhIssue): GhIssue {
    const s = clone(i);
    s.links = this.links.filter((l) => l.from === i.nodeId || l.to === i.nodeId).map(clone);
    return s;
  }
  private applyPatch(i: GhIssue, patch: FieldMap) {
    for (const [k, v] of Object.entries(patch) as [FieldName, Json][]) {
      if ((PROJECT_FIELDS as readonly string[]).includes(k)) {
        if (v === null || v === "") delete i.projectFields[k]; else i.projectFields[k] = v;
      } else if ((ISSUE_FIELDS as readonly string[]).includes(k)) {
        (i as any)[k] = v;
        if (k === "state" && v === "OPEN") { i.stateReason = null; i.duplicateOf = null; }
      }
    }
  }

  // ------------------------------------------------------------------ GitHubClient: reads

  async rateLimit(): Promise<RateLimit> {
    await this.call("rateLimit", null, 0);
    return { remaining: this.remaining, limit: 5000, resetAt: new Date(this.clock.now().getTime() + 3600_000).toISOString() };
  }
  async viewerLogin() { await this.call("viewerLogin", null, 0); return this.viewer; }
  async projectFields() { await this.call("projectFields", null, 1); return clone(this.fields); }
  async assignableUsers() { await this.call("assignableUsers", null, 1); return [...this.assignable]; }
  async repoMeta(): Promise<RepoMeta> {
    await this.call("repoMeta", null, 1);
    return { labels: clone(this.labels), milestones: [...this.milestones], project: clone(seed.project) };
  }

  async listItems(opts: { query?: string; after?: string | null }) {
    await this.call("listItems", opts as Json, 1);
    const since = /updated:>=(\d{4}-\d{2}-\d{2})/.exec(opts.query ?? "")?.[1];
    const all: ItemRef[] = [...this.issues.values()].filter((i) => i.itemId && (!since || i.updatedAt.slice(0, 10) >= since))
      .sort((a, b) => a.number - b.number).map((i) => ({ itemId: i.itemId!, issueNodeId: i.nodeId, updatedAt: i.updatedAt, assignees: [...i.assignees] }));
    const start = opts.after ? Number(opts.after) : 0;
    const page = all.slice(start, start + 100);
    return { items: page, endCursor: start + 100 < all.length ? String(start + 100) : null };
  }

  async searchIssues(sinceIso: string, after?: string | null) {
    await this.call("searchIssues", { sinceIso, after: after ?? null }, 1);
    const all = [...this.issues.values()].filter((i) => Date.parse(i.updatedAt) >= Date.parse(sinceIso)).sort((a, b) => a.number - b.number);
    const start = after ? Number(after) : 0;
    return { items: all.slice(start, start + 50).map((i) => ({ nodeId: i.nodeId, assignees: [...i.assignees] })), endCursor: start + 50 < all.length ? String(start + 50) : null };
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
      state: i.state, status: i.itemId ? (i.projectFields.Status as string | undefined) ?? null : null, onProject: !!i.itemId, repo: i.repo,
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

  async pullStatus(ids: string[]): Promise<GhPr[]> {
    await this.call("pullStatus", ids, Math.max(1, Math.ceil(ids.length / 50)));
    const out: GhPr[] = [];
    for (const id of ids) {
      for (const i of this.issues.values()) { const p = i.prs.find((x) => x.id === id); if (p) { out.push(clone(p)); break; } }
    }
    return out;
  }

  async moreComments(nodeId: string, after: string) {
    await this.call("moreComments", { nodeId, after }, 1);
    const all = this.byNode(nodeId).comments, start = Number(after);
    return { comments: clone(all.slice(start, start + 100)), endCursor: start + 100 < all.length ? String(start + 100) : null };
  }

  pointsUsed() { return this.points; }
}
