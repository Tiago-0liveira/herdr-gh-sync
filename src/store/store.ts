import { Database } from "bun:sqlite";
import { migrate } from "./schema.ts";
import type {
  Claim, FieldMap, FieldName, GhComment, GhIssue, GhPr, HubComment, HubIssue, IssueId, Json, Link, Progress, Role, Step, TimelineEvent,
} from "../shared/types.ts";
import { ALL_FIELDS } from "../shared/types.ts";
import { DEFAULT_STEPS } from "../shared/agent-runs.ts";
import { NotFoundError } from "../shared/errors.ts";
import { canonLink, ghFieldMap, normalize, sameValue } from "../sync/fields.ts";

const j = (v: Json | undefined) => JSON.stringify(v ?? null);
const p = (s: string | null): Json => (s == null ? null : (JSON.parse(s) as Json));

/** assignee: a login or "none". label: every one must be on the issue (AND); ["none"] means unlabeled. worker: a name or "any". */
export interface IssueFilter { status?: string; assignee?: string; label?: string | string[]; worker?: string; q?: string }
export interface HistoryRow { id: number; issue: string; field: string; old: Json; new: Json; user: string | null; source: "hub" | "github"; at: string }
export interface CommentSyncResult { created: HubComment[]; updated: HubComment[]; deleted: HubComment[] }
interface IssueRow {
  id: string; node_id: string | null; number: number | null; repo: string | null; version: number; author: string;
  created_at: string; updated_at: string; status_changed_at: string | null; matched_at: string | null;
  claim: string | null; prs: string; gone: string | null; gh_updated_at: string | null;
  progress: string | null;
}
interface CommentRow {
  id: number; issue: string; gh_id: number | null; node_id: string | null; author: string;
  deleted: number; body: string; created_at: string; updated_at: string;
}

export class Store {
  readonly db: Database;
  readonly now: () => Date;
  readonly meta: { get(key: string): string | null; set(key: string, value: string | null): void };

  constructor(path: string, opts: { now?: () => Date } = {}) {
    this.db = new Database(path, { create: true });
    migrate(this.db);
    this.now = opts.now ?? (() => new Date());
    this.meta = {
      get: (key) => (this.db.query("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | null)?.value ?? null,
      set: (key, value) => {
        if (value === null) this.db.query("DELETE FROM meta WHERE key = ?").run(key);
        else this.db.query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
      },
    };
  }

  close() { this.db.close(); }
  /** A consistent copy of the whole store (SQLite VACUUM INTO). */
  backupTo(path: string) { this.db.query("VACUUM INTO ?").run(path); }
  private iso() { return this.now().toISOString(); }
  tx<T>(fn: () => T): T { return this.db.transaction(fn)(); }

  // ---------------------------------------------------------------- lookup

  private row(id: IssueId): IssueRow | null {
    const r = this.db.query("SELECT * FROM issues WHERE id = ?").get(id) as IssueRow | null;
    if (r || !/^\d+$/.test(id)) return r;
    return this.db.query("SELECT * FROM issues WHERE number = ?").get(Number(id)) as IssueRow | null;
  }
  private mustRow(id: IssueId): IssueRow {
    const r = this.row(id);
    if (!r) throw new NotFoundError(`issue ${id} not found`);
    return r;
  }
  findByNode(nodeId: string): HubIssue | null {
    const r = this.db.query("SELECT id FROM issues WHERE node_id = ?").get(nodeId) as { id: string } | null;
    return r ? this.getIssue(r.id) : null;
  }
  resolveId(id: IssueId): IssueId | null { return this.row(id)?.id ?? null; }
  isGone(id: IssueId): string | null { return this.row(id)?.gone ?? null; }
  /** The Project item timestamp last seen by an items scan; an unchanged one needs no details. */
  seenAt(id: IssueId): string | null {
    return (this.db.query("SELECT ts FROM seen WHERE issue = ?").get(this.row(id)?.id ?? id) as { ts: string } | null)?.ts ?? null;
  }
  setSeen(id: IssueId, ts: string) {
    this.db.query("INSERT INTO seen (issue, ts) VALUES (?, ?) ON CONFLICT(issue) DO UPDATE SET ts = excluded.ts").run(this.mustRow(id).id, ts);
  }

  getIssue(id: IssueId): HubIssue | null {
    const r = this.row(id);
    return r ? this.build(r) : null;
  }

  listIssues(f: IssueFilter = {}): HubIssue[] {
    const rows = this.db.query("SELECT * FROM issues WHERE gone IS NULL").all() as IssueRow[];
    const q = f.q?.toLowerCase();
    const want = f.label === undefined ? [] : Array.isArray(f.label) ? f.label : [f.label];
    return rows.map((r) => this.build(r)).filter((i) => {
      if (!this.visible(i)) return false;
      const fl = i.fields;
      const assignees = (fl.assignees as string[]) ?? [], labels = (fl.labels as string[]) ?? [];
      if (f.status && fl.Status !== f.status) return false;
      if (f.assignee === "none" ? assignees.length > 0 : f.assignee && !assignees.includes(f.assignee)) return false;
      if (want.includes("none") ? labels.length > 0 : !want.every((l) => labels.includes(l))) return false;
      const worker = i.claim?.worker ?? (fl.Worker as string | null) ?? null;
      if (f.worker === "any" ? !worker : f.worker && worker !== f.worker) return false;
      if (q && !`${fl.title ?? ""}\n${fl.body ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    }).sort(byId);
  }

  allIssueIds(): IssueId[] { return (this.db.query("SELECT id FROM issues").all() as { id: string }[]).map((r) => r.id); }

  private fieldsOf(id: IssueId): FieldMap {
    const m: FieldMap = {};
    for (const f of ALL_FIELDS) m[f] = null;
    for (const r of this.db.query("SELECT field, value FROM fields WHERE issue = ?").all(id) as { field: FieldName; value: string }[]) m[r.field] = p(r.value);
    return m;
  }
  fields(id: IssueId): FieldMap { return this.fieldsOf(this.mustRow(id).id); }

  private build(r: IssueRow): HubIssue {
    const item = this.db.query("SELECT item_id FROM items WHERE issue = ?").get(r.id) as { item_id: string | null } | null;
    return {
      id: r.id, nodeId: r.node_id, number: r.number, itemId: item?.item_id ?? null, version: r.version,
      fields: this.fieldsOf(r.id), comments: this.commentsOf(r.id), links: r.node_id ? this.linksTouching(r.node_id) : [],
      prs: JSON.parse(r.prs) as GhPr[], author: r.author, createdAt: r.created_at, updatedAt: r.updated_at,
      statusChangedAt: r.status_changed_at, claim: r.claim ? (JSON.parse(r.claim) as Claim) : null,
      progress: r.progress ? (JSON.parse(r.progress) as Progress) : null,
      ...(r.gone ? { gone: r.gone } : {}),
    };
  }

  // ---------------------------------------------------------------- GitHub → store

  /** Inserts or refreshes an issue from GitHub. New issues, and any issue with asBase, take GitHub's fields, links and comments. */
  upsertFromGitHub(gh: GhIssue, opts: { asBase: boolean }): HubIssue {
    return this.tx(() => {
      const now = this.iso();
      let r = this.db.query("SELECT * FROM issues WHERE node_id = ?").get(gh.nodeId) as IssueRow | null;
      const isNew = !r;
      if (!r) {
        const id = String(gh.number);
        this.db.query(`INSERT INTO issues (id, node_id, number, repo, author, created_at, updated_at, status_changed_at, matched_at, gh_updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, gh.nodeId, gh.number, gh.repo, gh.author, gh.createdAt, gh.updatedAt, gh.createdAt, now, gh.updatedAt);
        r = this.mustRow(id);
      } else {
        this.db.query("UPDATE issues SET number = ?, repo = ?, author = ?, gh_updated_at = ?, gone = NULL WHERE id = ?")
          .run(gh.number, gh.repo, gh.author, gh.updatedAt, r.id);
      }
      this.db.query("UPDATE issues SET prs = ? WHERE id = ?").run(JSON.stringify(gh.prs), r.id);
      if (gh.itemId) this.setItem(r.id, gh.itemId, gh.itemArchived);
      if (isNew || opts.asBase) {
        const m = ghFieldMap(gh);
        for (const f of ALL_FIELDS) { this.putField(r.id, f, m[f] ?? null); this.setBase(r.id, f, m[f] ?? null); }
        const links = gh.links.map(canonLink);
        this.putLinks(gh.nodeId, links);
        this.syncComments(r.id, gh.comments, { complete: !gh.commentsEndCursor && gh.comments.length < 100 });
        this.db.query("UPDATE issues SET matched_at = ?, updated_at = ? WHERE id = ?").run(now, gh.updatedAt, r.id);
      }
      return this.getIssue(r.id)!;
    });
  }

  setItem(id: IssueId, itemId: string | null, archived = false) {
    this.db.query("INSERT INTO items (issue, item_id, archived) VALUES (?, ?, ?) ON CONFLICT(issue) DO UPDATE SET item_id = excluded.item_id, archived = excluded.archived")
      .run(id, itemId, archived ? 1 : 0);
  }

  /** GitHub's values: they become the hub's value and bump the version when one changed. */
  applyPull(id: IssueId, fields: FieldMap): HubIssue {
    return this.tx(() => {
      const r = this.mustRow(id);
      const now = this.iso();
      const cur = this.fieldsOf(r.id);
      let changed = false;
      for (const [k, v] of Object.entries(fields) as [FieldName, Json][]) {
        const nv = normalize(k, v);
        this.setBase(r.id, k, nv);
        if (sameValue(k, cur[k], nv)) continue;
        changed = true;
        this.putField(r.id, k, nv);
        this.addHistory(r.id, k, cur[k] ?? null, nv, null, "github");
        if (k === "Status") this.db.query("UPDATE issues SET status_changed_at = ? WHERE id = ?").run(now, r.id);
      }
      if (changed) this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(now, r.id);
      return this.getIssue(r.id)!;
    });
  }

  /** Reconciles GitHub's comments of one issue: GitHub's copy, as it is, wins. */
  syncComments(id: IssueId, gh: GhComment[], opts: { complete?: boolean } = {}): CommentSyncResult {
    return this.tx(() => {
      const issue = this.mustRow(id).id;
      const out: CommentSyncResult = { created: [], updated: [], deleted: [] };
      const seen = new Set<number>();
      for (const c of gh) {
        seen.add(c.id);
        const ex = this.db.query("SELECT * FROM comments WHERE gh_id = ?").get(c.id) as CommentRow | null;
        if (ex) {
          if (ex.body !== c.body || ex.deleted) {
            this.db.query("UPDATE comments SET body = ?, updated_at = ?, deleted = 0 WHERE id = ?").run(c.body, c.updatedAt, ex.id);
            out.updated.push(this.comment(ex.id));
          }
          continue;
        }
        const res = this.db.query(`INSERT INTO comments (issue, gh_id, node_id, author, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(issue, c.id, c.nodeId, c.author, c.body, c.createdAt, c.updatedAt);
        out.created.push(this.comment(Number(res.lastInsertRowid)));
      }
      const oldest = gh.reduce<string | null>((m, c) => (m === null || c.createdAt < m ? c.createdAt : m), null);
      const stored = this.db.query("SELECT * FROM comments WHERE issue = ? AND gh_id IS NOT NULL AND deleted = 0").all(issue) as CommentRow[];
      for (const s of stored) {
        if (seen.has(s.gh_id!)) continue;
        if (!opts.complete && (oldest === null || s.created_at < oldest)) continue;
        this.db.query("UPDATE comments SET deleted = 1 WHERE id = ?").run(s.id);
        out.deleted.push(this.comment(s.id));
      }
      return out;
    });
  }

  /** Hub-only run progress: bumps the version and writes history. */
  setProgress(id: IssueId, pr: Progress | null, user: string): HubIssue {
    return this.tx(() => {
      const r = this.mustRow(id);
      const old = r.progress ? (JSON.parse(r.progress) as Json) : null;
      this.db.query("UPDATE issues SET progress = ?, version = version + 1, updated_at = ? WHERE id = ?").run(pr ? JSON.stringify(pr) : null, this.iso(), r.id);
      this.addHistory(r.id, "progress", old, pr as unknown as Json, user, "hub");
      return this.build(this.mustRow(r.id));
    });
  }
  steps(): Step[] {
    const raw = this.meta.get("steps");
    return raw ? (JSON.parse(raw) as Step[]) : DEFAULT_STEPS;
  }
  /**
   * The assignee logins the hub reads, or null for the whole board. Meta "me" is the hub's own login; while that
   * isn't known yet the scope is empty (nothing), never everything.
   */
  scope(): string[] | null {
    const raw = this.meta.get("assignees");
    if (!raw) return null;
    if (raw === "me") { const me = this.meta.get("hubLogin"); return me ? [me] : []; }
    return JSON.parse(raw) as string[];
  }
  /** Words for logs and the gone reason: "Tiago-0liveira", "a, b" or "the whole board". */
  scopeLabel(): string { const sc = this.scope(); return sc ? sc.join(", ") || "nobody (hub login unknown)" : "the whole board"; }
  /**
   * Whether a listed issue earns a details read: assigned in the scope, assignees unknown (never miss one), or
   * held and visible, so an unassign or the end of a claim still reaches the hub.
   */
  worthReading(nodeId: string, assignees: string[] | null): boolean {
    if (assignees === null || this.inScope(assignees)) return true;
    const held = this.findByNode(nodeId);
    return !!held && this.visible(held);
  }
  inScope(assignees: string[]): boolean {
    const sc = this.scope();
    return sc === null || assignees.some((a) => sc.includes(a));
  }
  visible(i: HubIssue): boolean { return this.inScope((i.fields.assignees as string[]) ?? []) || i.claim != null; }
  /** Out of scope means hidden, not gone: the presented copy says so, the stored column stays untouched. */
  view(i: HubIssue): HubIssue {
    return !this.visible(i) && !i.gone ? { ...i, gone: "not assigned to " + this.scopeLabel() } : i;
  }

  claim(id: IssueId, c: Claim | null) {
    const r = this.mustRow(id);
    this.db.query("UPDATE issues SET claim = ? WHERE id = ?").run(c ? JSON.stringify(c) : null, r.id);
  }

  // ---------------------------------------------------------------- comments

  private comment(id: number): HubComment {
    const r = this.db.query("SELECT * FROM comments WHERE id = ?").get(id) as CommentRow | null;
    if (!r) throw new NotFoundError(`comment ${id} not found`);
    return toComment(r);
  }
  private commentsOf(id: IssueId): HubComment[] {
    return (this.db.query("SELECT * FROM comments WHERE issue = ? ORDER BY created_at, id").all(id) as CommentRow[]).map(toComment);
  }

  // ---------------------------------------------------------------- links

  private linksTouching(node: string): Link[] {
    return (this.db.query("SELECT kind, src, dst FROM links WHERE src = ? OR dst = ? ORDER BY kind, src, dst").all(node, node) as { kind: Link["kind"]; src: string; dst: string }[])
      .map((r) => ({ kind: r.kind, from: r.src, to: r.dst }));
  }

  getLinks(id: IssueId): Link[] {
    const r = this.mustRow(id);
    return r.node_id ? this.linksTouching(r.node_id) : [];
  }
  /** GitHub's link set for a node, as the last details read gave it. */
  putLinks(node: string, links: Link[]) {
    this.db.query("DELETE FROM links WHERE src = ? OR dst = ?").run(node, node);
    for (const l of links.map(canonLink)) this.db.query("INSERT OR IGNORE INTO links (kind, src, dst) VALUES (?, ?, ?)").run(l.kind, l.from, l.to);
  }

  // ---------------------------------------------------------------- base, history

  private putField(id: IssueId, f: FieldName, v: Json) {
    this.db.query("INSERT INTO fields (issue, field, value) VALUES (?, ?, ?) ON CONFLICT(issue, field) DO UPDATE SET value = excluded.value").run(id, f, j(v));
  }
  base(id: IssueId, field: FieldName): Json {
    const r = this.db.query("SELECT value FROM base WHERE issue = ? AND field = ?").get(this.row(id)?.id ?? id, field) as { value: string } | null;
    return r ? p(r.value) : null;
  }
  setBase(id: IssueId, field: FieldName, value: Json) {
    this.db.query("INSERT INTO base (issue, field, value) VALUES (?, ?, ?) ON CONFLICT(issue, field) DO UPDATE SET value = excluded.value")
      .run(this.row(id)?.id ?? id, field, j(normalize(field, value)));
  }

  private addHistory(issue: IssueId, field: string, old: Json, nv: Json, user: string | null, source: "hub" | "github") {
    this.db.query("INSERT INTO history (issue, field, old, new, user, source, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(issue, field, j(old), j(nv), user, source, this.iso());
  }
  recordHistory(issue: IssueId, field: string, old: Json, nv: Json, user: string | null, source: "hub" | "github") { this.addHistory(issue, field, old, nv, user, source); }
  history(id: IssueId): HistoryRow[] {
    const issue = this.row(id)?.id ?? id;
    return (this.db.query("SELECT * FROM history WHERE issue = ? ORDER BY id").all(issue) as any[]).map((r) => ({ ...r, old: p(r.old), new: p(r.new) }));
  }
  /** The issue's changes for its timeline, oldest first. */
  timeline(id: IssueId): TimelineEvent[] {
    const r = this.row(id);
    if (!r) return [];
    return this.history(r.id).map((h) => ({ at: h.at, by: h.source === "hub" ? h.user : null, source: h.source, field: h.field, from: h.old, to: h.new }));
  }

  // ---------------------------------------------------------------- leaving the board

  markGone(id: IssueId, reason: string) {
    this.tx(() => {
      const r = this.mustRow(id);
      this.db.query("UPDATE issues SET gone = ? WHERE id = ?").run(reason, r.id);
      this.addHistory(r.id, "gone", null, reason, null, "github");
    });
  }

  /** Live issues with at least one open PR that carries a node id (the ones the cycle re-reads). */
  openPrs(): { issue: IssueId; prs: GhPr[] }[] {
    const rows = this.db.query("SELECT id, prs FROM issues WHERE gone IS NULL").all() as { id: string; prs: string }[];
    const out: { issue: IssueId; prs: GhPr[] }[] = [];
    for (const r of rows) {
      const prs = JSON.parse(r.prs) as GhPr[];
      if (prs.some((x) => x.state === "OPEN" && x.id) && this.visible(this.build(this.mustRow(r.id)))) out.push({ issue: r.id, prs });
    }
    return out.sort((a, b) => byIdStr(a.issue, b.issue));
  }
  /** Node ids of live issues holding an open PR saved without a node id (before 23 Nov): the cycle details them once
   *  so the PRs get their ids and the review and check fields; after that the open-PR refresh keeps them current. */
  prsWithoutIds(): string[] {
    const rows = this.db.query("SELECT id, node_id, prs FROM issues WHERE gone IS NULL AND node_id IS NOT NULL").all() as { id: string; node_id: string; prs: string }[];
    const missed = new Set(this.prsWithoutIdsMissed());
    return rows.filter((r) => !missed.has(r.node_id) && (JSON.parse(r.prs) as GhPr[]).some((x) => x.state === "OPEN" && !x.id)).sort((a, b) => byIdStr(a.id, b.id)).map((r) => r.node_id);
  }
  /** Asked for by prsWithoutIds but not returned by the details (transferred out, another repo): not asked for again. */
  missedPrsWithoutIds(nodes: string[]) {
    if (nodes.length) this.meta.set("prsWithoutIdsMissed", JSON.stringify([...new Set([...this.prsWithoutIdsMissed(), ...nodes])]));
  }
  private prsWithoutIdsMissed(): string[] { return JSON.parse(this.meta.get("prsWithoutIdsMissed") ?? "[]") as string[]; }
  /** Stores an issue's PRs; true when the stored JSON changed. */
  setPrs(id: IssueId, prs: GhPr[]): boolean {
    const r = this.mustRow(id);
    const next = JSON.stringify(prs);
    if (r.prs === next) return false;
    this.db.query("UPDATE issues SET prs = ? WHERE id = ?").run(next, r.id);
    return true;
  }

  // ---------------------------------------------------------------- users (tokens)

  putUser(u: { name: string; hash: string; role: Role; owner: string }) {
    this.db.query("INSERT INTO users (name, hash, role, owner, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET hash = excluded.hash, role = excluded.role, owner = excluded.owner, revoked = 0")
      .run(u.name, u.hash, u.role, u.owner, this.iso());
  }
  userByHash(hash: string): { name: string; role: Role; owner: string } | null {
    return this.db.query("SELECT name, role, owner FROM users WHERE hash = ? AND revoked = 0").get(hash) as { name: string; role: Role; owner: string } | null;
  }
  /** Names of live person tokens (a person's token is its own owner; machine tokens are not people). */
  people(): string[] {
    return (this.db.query("SELECT name FROM users WHERE revoked = 0 AND owner = name ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  }
  /** The current claims, oldest first. */
  claims(): { worker: string; issue: IssueId; since: string; owner: string }[] {
    const rows = this.db.query("SELECT id, claim FROM issues WHERE claim IS NOT NULL AND gone IS NULL").all() as { id: string; claim: string }[];
    return rows.map((r) => { const c = JSON.parse(r.claim) as Claim; return { worker: c.worker, issue: r.id, since: c.since, owner: c.owner }; })
      .sort((a, b) => a.since.localeCompare(b.since) || a.issue.localeCompare(b.issue));
  }
  revokeUser(name: string): boolean { return this.db.query("UPDATE users SET revoked = 1 WHERE name = ?").run(name).changes > 0; }
}

function toComment(r: CommentRow): HubComment {
  return { id: r.id, ghId: r.gh_id, author: r.author, deleted: !!r.deleted, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at };
}
function byId(a: HubIssue, b: HubIssue): number {
  const na = a.number ?? Number.MAX_SAFE_INTEGER, nb = b.number ?? Number.MAX_SAFE_INTEGER;
  return na - nb || a.id.localeCompare(b.id, undefined, { numeric: true });
}
function byIdStr(a: string, b: string): number { return a.localeCompare(b, undefined, { numeric: true }); }
