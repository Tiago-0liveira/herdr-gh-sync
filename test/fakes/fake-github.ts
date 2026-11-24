import seed from "../fixtures/github/sandbox-seed.json";
import repoMetaFx from "../fixtures/github/RepoMeta.json";
import type { GitHubClient, ItemRef, RateLimit, RepoMeta } from "../../src/sync/github.ts";
import type { FieldMap, FieldName, GhComment, GhIssue, GhPr, Json, Link, ProjectFieldDef, RepoLabel } from "../../src/shared/types.ts";
import { ISSUE_FIELDS, PROJECT_FIELDS } from "../../src/shared/types.ts";
import { GitHubError } from "../../src/shared/errors.ts";
import { FakeClock } from "./clock.ts";

type FailKind = "network" | "permanent" | "rate";
const clone = <T>(x: T): T => structuredClone(x);
const linkEq = (a: Link, b: Link) => a.kind === b.kind && a.from === b.from && a.to === b.to;
const canon = (l: Link): Link => (l.kind === "relates_to" && l.from > l.to ? { kind: l.kind, from: l.to, to: l.from } : { ...l });

/**
 * An in-memory GitHub modelled on the sandbox. Counts points like the spec's dry-run table
 * (scan 1, search 1, details 1 per 10 issues, mutation 1) and records every mutation.
 */
export class FakeGitHub implements GitHubClient {
  readonly repo: string = seed.repo;
  readonly repoId: string = seed.repoId;
  readonly projectId: string = seed.projectId;
  viewer: string = seed.viewer;
  private issues = new Map<string, GhIssue>();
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
  private crashes = new Set<string>();
  readonly clock: { now(): Date };
  mutations: { op: string; args: Json }[] = [];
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
    }
  }

  // ------------------------------------------------------------------ test controls

  failNext(op: string, kind: FailKind) { this.fails.set(op, [...(this.fails.get(op) ?? []), kind]); }
  crashAfter(op: string) { this.crashes.add(op); }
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
  deleteIssue(number: number) {
    const i = this.raw(number);
    this.issues.delete(i.nodeId);
    this.links = this.links.filter((l) => l.from !== i.nodeId && l.to !== i.nodeId);
  }
  removeFromProject(number: number) { const i = this.raw(number); i.itemId = null; this.touch(i); }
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
  readdToProject(number: number) { const i = this.raw(number); i.itemId = `PVTI_re${this.nextItem++}`; this.touch(i); }
  setOptions(field: string, names: string[]) {
    const f = this.fields.find((x) => x.name === field)!;
    f.options = names.map((n) => ({ id: `${field}_${n}`, name: n, color: "GRAY" }));
  }

  // ------------------------------------------------------------------ plumbing

  private async call(op: string, args: Json, cost: number, mutation: boolean) {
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
    if (mutation) this.mutations.push({ op, args });
  }
  private crash(op: string) {
    if (this.crashes.delete(op)) throw new GitHubError(`connection lost after ${op}`, false);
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
    await this.call("rateLimit", null, 0, false);
    return { remaining: this.remaining, limit: 5000, resetAt: new Date(this.clock.now().getTime() + 3600_000).toISOString() };
  }
  async viewerLogin() { await this.call("viewerLogin", null, 0, false); return this.viewer; }
  async projectFields() { await this.call("projectFields", null, 1, false); return clone(this.fields); }
  async assignableUsers() { await this.call("assignableUsers", null, 1, false); return [...this.assignable]; }
  async repoMeta(): Promise<RepoMeta> {
    await this.call("repoMeta", null, 1, false);
    return { labels: clone(this.labels), milestones: [...this.milestones], project: clone(seed.project) };
  }

  async listItems(opts: { query?: string; after?: string | null }) {
    await this.call("listItems", opts as Json, 1, false);
    const since = /updated:>=(\d{4}-\d{2}-\d{2})/.exec(opts.query ?? "")?.[1];
    const all: ItemRef[] = [...this.issues.values()].filter((i) => i.itemId && (!since || i.updatedAt.slice(0, 10) >= since))
      .sort((a, b) => a.number - b.number).map((i) => ({ itemId: i.itemId!, issueNodeId: i.nodeId, updatedAt: i.updatedAt, assignees: [...i.assignees] }));
    const start = opts.after ? Number(opts.after) : 0;
    const page = all.slice(start, start + 100);
    return { items: page, endCursor: start + 100 < all.length ? String(start + 100) : null };
  }

  async searchIssues(sinceIso: string, after?: string | null) {
    await this.call("searchIssues", { sinceIso, after: after ?? null }, 1, false);
    const all = [...this.issues.values()].filter((i) => Date.parse(i.updatedAt) >= Date.parse(sinceIso)).sort((a, b) => a.number - b.number);
    const start = after ? Number(after) : 0;
    return { items: all.slice(start, start + 50).map((i) => ({ nodeId: i.nodeId, assignees: [...i.assignees] })), endCursor: start + 50 < all.length ? String(start + 50) : null };
  }

  async issueDetails(nodeIds: string[]): Promise<GhIssue[]> {
    await this.call("issueDetails", nodeIds, Math.ceil(nodeIds.length / 10), false);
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
    await this.call("pullStatus", ids, Math.max(1, Math.ceil(ids.length / 50)), false);
    const out: GhPr[] = [];
    for (const id of ids) {
      for (const i of this.issues.values()) { const p = i.prs.find((x) => x.id === id); if (p) { out.push(clone(p)); break; } }
    }
    return out;
  }

  async moreComments(nodeId: string, after: string) {
    await this.call("moreComments", { nodeId, after }, 1, false);
    const all = this.byNode(nodeId).comments, start = Number(after);
    return { comments: clone(all.slice(start, start + 100)), endCursor: start + 100 < all.length ? String(start + 100) : null };
  }

  async recentIssues(n: number) {
    await this.call("recentIssues", n, 1, false);
    return [...this.issues.values()].sort((a, b) => b.number - a.number).slice(0, n).map((i) => ({ nodeId: i.nodeId, number: i.number, body: i.body, author: i.author }));
  }

  // ------------------------------------------------------------------ GitHubClient: writes

  async createTextField(name: string) {
    await this.call("createTextField", name, 1, true);
    const f: ProjectFieldDef = { id: `PVTF_${name.replace(/\s/g, "_")}`, name, dataType: "TEXT", options: [] };
    this.fields.push(f);
    return clone(f);
  }

  async createIssue(input: { title: string; body: string }) {
    await this.call("createIssue", input, 1, true);
    const number = Math.max(0, ...[...this.issues.values()].map((i) => i.number)) + 1;
    const t = this.stamp();
    const i: GhIssue = {
      nodeId: `I_new${number}`, number, repo: this.repo, title: input.title, body: input.body, state: "OPEN", stateReason: null, duplicateOf: null,
      author: this.viewer, createdAt: t, updatedAt: t, labels: [], assignees: [], milestone: null, issueType: null,
      itemId: null, itemArchived: false, projectFields: {}, comments: [], commentsEndCursor: null, links: [], prs: [],
    };
    this.issues.set(i.nodeId, i);
    this.crash("createIssue");
    return { nodeId: i.nodeId, number };
  }

  async updateIssue(nodeId: string, patch: FieldMap) {
    await this.call("updateIssue", { nodeId, patch } as Json, 1, true);
    const i = this.byNode(nodeId);
    const bad = (k: string, v: unknown) => new GitHubError(`could not resolve ${k} ${String(v)}`, true);
    for (const u of (patch.assignees as string[] | undefined) ?? []) if (!this.assignable.includes(u)) throw bad("user", u);
    for (const l of (patch.labels as string[] | undefined) ?? []) if (!this.labels.some((x) => x.name === l)) throw bad("label", l);
    if (patch.milestone && !this.milestones.includes(patch.milestone as string)) throw bad("milestone", patch.milestone);
    this.applyPatch(i, patch);
    this.touch(i);
    this.crash("updateIssue");
  }

  async closeIssue(nodeId: string, reason: string, duplicateOf?: string) {
    await this.call("closeIssue", { nodeId, reason, duplicateOf: duplicateOf ?? null }, 1, true);
    const i = this.byNode(nodeId);
    i.state = "CLOSED"; i.stateReason = reason; i.duplicateOf = duplicateOf ?? null;
    this.touch(i);
  }
  async reopenIssue(nodeId: string) {
    await this.call("reopenIssue", { nodeId }, 1, true);
    const i = this.byNode(nodeId);
    i.state = "OPEN"; i.stateReason = "REOPENED"; i.duplicateOf = null;
    this.touch(i);
  }

  async addToProject(issueNodeId: string) {
    await this.call("addToProject", { issueNodeId }, 1, true);
    const i = this.byNode(issueNodeId);
    if (!i.itemId) i.itemId = `PVTI_new${this.nextItem++}`;
    this.touch(i);
    this.crash("addToProject");
    return { itemId: i.itemId };
  }

  async setProjectField(itemId: string, field: FieldName, value: Json) {
    await this.call("setProjectField", { itemId, field, value }, 1, true);
    const i = [...this.issues.values()].find((x) => x.itemId === itemId);
    if (!i) throw new GitHubError(`NOT_FOUND: item ${itemId}`, true);
    const def = this.fields.find((f) => f.name === field);
    if (!def) throw new GitHubError(`unknown Project field ${field}`, true);
    if ((def.dataType === "SINGLE_SELECT" || def.dataType === "ITERATION") && value !== null && !def.options.some((o) => o.name === value))
      throw new GitHubError(`unknown option ${String(value)} for ${field}`, true);
    this.applyPatch(i, { [field]: value });
    this.touch(i);
  }

  async addComment(nodeId: string, body: string) {
    await this.call("addComment", { nodeId, body }, 1, true);
    const i = this.byNode(nodeId);
    const t = this.stamp();
    const c: GhComment = { id: this.nextCommentId++, nodeId: "", author: this.viewer, body, createdAt: t, updatedAt: t };
    c.nodeId = `IC_${c.id}`;
    i.comments.push(c);
    this.touch(i);
    this.crash("addComment");
    return { id: c.id, nodeId: c.nodeId };
  }
  private commentByNode(nodeId: string): [GhIssue, GhComment] {
    for (const i of this.issues.values()) { const c = i.comments.find((x) => x.nodeId === nodeId); if (c) return [i, c]; }
    throw new GitHubError(`NOT_FOUND: comment ${nodeId}`, true);
  }
  async updateComment(commentNodeId: string, body: string) {
    await this.call("updateComment", { commentNodeId, body }, 1, true);
    const [i, c] = this.commentByNode(commentNodeId);
    c.body = body; c.updatedAt = this.stamp();
    this.touch(i);
  }
  async deleteComment(commentNodeId: string) {
    await this.call("deleteComment", { commentNodeId }, 1, true);
    const [i, c] = this.commentByNode(commentNodeId);
    i.comments = i.comments.filter((x) => x !== c);
    this.touch(i);
  }

  async addLink(l: Link) {
    await this.call("addLink", l as unknown as Json, 1, true);
    this.byNode(l.from); this.byNode(l.to);
    this.linkOnGitHub(l);
  }
  async removeLink(l: Link) {
    await this.call("removeLink", l as unknown as Json, 1, true);
    this.linkOnGitHub(l, true);
  }

  pointsUsed() { return this.points; }
}
