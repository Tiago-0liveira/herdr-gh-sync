import { Database } from "bun:sqlite";
import { migrate } from "./schema.ts";
import type {
  Change, ChangeKind, ChangeState, Claim, FieldMap, FieldName, GhComment, GhIssue, GhPr, HubComment, HubIssue,
  IssueId, IssueSync, Json, Link, Progress, Role, Step, TimelineEvent,
} from "../shared/types.ts";
import { ALL_FIELDS, isFieldName } from "../shared/types.ts";
import { DEFAULT_STEPS } from "../shared/agent-runs.ts";
import { ForbiddenError, NotFoundError, StaleVersionError, ValidationError } from "../shared/errors.ts";
import { fullFieldMap, ghFieldMap, normalize, sameValue } from "../sync/fields.ts";
import { canonLink, linkKey } from "../sync/links.ts";
import { findCommentMarker, hubComment, parseHubPrefix, stripHubPrefix, stripMarkers } from "../sync/markers.ts";

const CONFLICT_TTL_MS = 24 * 3600_000;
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
  id: number; issue: string; gh_id: number | null; node_id: string | null; author: string; hub_user: string | null;
  via_hub: number; state: string; deleted: number; body: string; created_at: string; updated_at: string;
}
interface ChangeRow {
  id: number; issue: string; field: string; value: string; user: string; at: string; state: string; error: string | null;
  attempts: number; first_failed_at: string | null; next_try_at: string | null; permanent: number;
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
      if (f.worker === "any" ? !fl.Worker : f.worker && fl.Worker !== f.worker) return false;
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
      fields: this.fieldsOf(r.id), comments: this.commentsOf(r.id), links: r.node_id ? this.linksTouching("links", r.node_id) : [],
      prs: JSON.parse(r.prs) as GhPr[], author: r.author, createdAt: r.created_at, updatedAt: r.updated_at,
      statusChangedAt: r.status_changed_at, claim: r.claim ? (JSON.parse(r.claim) as Claim) : null, sync: this.syncOf(r),
      progress: r.progress ? (JSON.parse(r.progress) as Progress) : null,
      ...(r.gone ? { gone: r.gone } : {}),
    };
  }

  // ---------------------------------------------------------------- GitHub → store

  /** Inserts or refreshes an issue from GitHub. New issues, and any issue with asBase, take GitHub's fields, links and comments as hub value and base. */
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
        this.db.query("UPDATE issues SET number = ?, repo = ?, author = CASE WHEN id LIKE 'L-%' THEN author ELSE ? END, gh_updated_at = ?, gone = NULL WHERE id = ?")
          .run(gh.number, gh.repo, gh.author, gh.updatedAt, r.id);
      }
      this.db.query("UPDATE issues SET prs = ? WHERE id = ?").run(JSON.stringify(gh.prs), r.id);
      if (gh.itemId) this.setItem(r.id, gh.itemId, gh.itemArchived);
      if (isNew || opts.asBase) {
        const m = ghFieldMap(gh);
        for (const f of ALL_FIELDS) { this.putField(r.id, f, m[f] ?? null); this.setBase(r.id, f, m[f] ?? null); }
        const links = gh.links.map(canonLink);
        this.replaceLinksTouching("links", gh.nodeId, links);
        this.replaceLinksTouching("link_base", gh.nodeId, links);
        this.syncComments(r.id, gh.comments, this.meta.get("hubLogin") ?? "", { complete: !gh.commentsEndCursor && gh.comments.length < 100 });
        this.db.query("UPDATE issues SET matched_at = ?, updated_at = ? WHERE id = ?").run(now, gh.updatedAt, r.id);
      }
      return this.getIssue(r.id)!;
    });
  }

  setItem(id: IssueId, itemId: string | null, archived = false) {
    this.db.query("INSERT INTO items (issue, item_id, archived) VALUES (?, ?, ?) ON CONFLICT(issue) DO UPDATE SET item_id = excluded.item_id, archived = excluded.archived")
      .run(id, itemId, archived ? 1 : 0);
  }

  setGitHubIds(id: IssueId, ids: { nodeId: string; number: number; itemId?: string | null }) {
    this.db.query("UPDATE issues SET node_id = ?, number = ?, repo = COALESCE(repo, ?) WHERE id = ?").run(ids.nodeId, ids.number, this.meta.get("repo"), id);
    if (ids.itemId !== undefined) this.setItem(id, ids.itemId);
  }

  /** Fields that changed only on GitHub: they become hub value and base, bump the version, and end any conflict. */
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
      if (changed) {
        this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(now, r.id);
        this.db.query("DELETE FROM conflicts WHERE issue = ?").run(r.id);
      }
      return this.getIssue(r.id)!;
    });
  }

  /** Reconciles GitHub's comments of one issue. Marker dedupe trusts only comments written by hubLogin. */
  syncComments(id: IssueId, gh: GhComment[], hubLogin: string, opts: { complete?: boolean } = {}): CommentSyncResult {
    return this.tx(() => {
      const issue = this.mustRow(id).id;
      const out: CommentSyncResult = { created: [], updated: [], deleted: [] };
      const seen = new Set<number>();
      // A comment with a hub edit or delete still queued keeps the hub's version (the hub wins).
      const queued = new Set(this.pendingChanges().filter((c) => c.field === "comment").map((c) => (c.value as { commentId: number }).commentId));
      const worker = this.workerOf(issue);
      for (const c of gh) {
        seen.add(c.id);
        const ex = this.db.query("SELECT * FROM comments WHERE gh_id = ?").get(c.id) as CommentRow | null;
        if (ex) {
          if (queued.has(ex.id)) continue;
          const expected = ex.via_hub && ex.hub_user ? this.hubCommentText(ex.hub_user, issue, ex.body, ex.id, worker) : ex.body;
          if (expected.replace(/\r\n/g, "\n") !== c.body.replace(/\r\n/g, "\n") && stripMarkers(c.body) !== ex.body) {
            const body = ex.via_hub ? stripHubPrefix(stripMarkers(c.body)) : stripMarkers(c.body);
            if (body !== ex.body) {
              this.db.query("UPDATE comments SET body = ?, updated_at = ?, deleted = 0 WHERE id = ?").run(body, c.updatedAt, ex.id);
              out.updated.push(this.comment(ex.id));
            }
          }
          continue;
        }
        const marker = c.author === hubLogin ? findCommentMarker(c.body) : null;
        const mine = marker != null ? (this.db.query("SELECT * FROM comments WHERE id = ? AND issue = ? AND via_hub = 1").get(marker, issue) as CommentRow | null) : null;
        if (mine) {
          this.db.query("UPDATE comments SET gh_id = ?, node_id = ?, state = 'posted' WHERE id = ?").run(c.id, c.nodeId, mine.id);
          continue;
        }
        const prefix = c.author === hubLogin ? parseHubPrefix(c.body) : null;
        const hubUser = prefix ? (prefix.via ? prefix.via.split("/")[0]! : prefix.login) : null;
        const body = hubUser ? stripHubPrefix(stripMarkers(c.body)) : stripMarkers(c.body);
        const res = this.db.query(`INSERT INTO comments (issue, gh_id, node_id, author, hub_user, via_hub, state, body, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)`).run(issue, c.id, c.nodeId, hubUser ?? c.author, hubUser, hubUser ? 1 : 0, body, c.createdAt, c.updatedAt);
        out.created.push(this.comment(Number(res.lastInsertRowid)));
      }
      const oldest = gh.reduce<string | null>((m, c) => (m === null || c.createdAt < m ? c.createdAt : m), null);
      const stored = this.db.query("SELECT * FROM comments WHERE issue = ? AND gh_id IS NOT NULL AND deleted = 0").all(issue) as CommentRow[];
      for (const s of stored) {
        if (seen.has(s.gh_id!)) continue;
        if (queued.has(s.id)) continue;
        if (!opts.complete && (oldest === null || s.created_at < oldest)) continue;
        this.db.query("UPDATE comments SET deleted = 1 WHERE id = ?").run(s.id);
        out.deleted.push(this.comment(s.id));
      }
      return out;
    });
  }

  // ---------------------------------------------------------------- hub writes

  editIssue(id: IssueId, patch: FieldMap, user: string, expectedVersion: number): HubIssue {
    return this.tx(() => {
      const r = this.mustRow(id);
      if (r.version !== expectedVersion) throw new StaleVersionError(this.build(r));
      const now = this.iso();
      const cur = this.fieldsOf(r.id);
      let changed = false;
      for (const [k, v] of Object.entries(patch)) {
        if (!isFieldName(k)) throw new ValidationError(`unknown field ${k}`, { field: k });
        const nv = normalize(k, v as Json);
        if (sameValue(k, cur[k], nv)) continue;
        changed = true;
        this.putField(r.id, k, nv);
        this.queue(r.id, k, nv, user);
        this.addHistory(r.id, k, cur[k] ?? null, nv, user, "hub");
        if (k === "Status") this.db.query("UPDATE issues SET status_changed_at = ? WHERE id = ?").run(now, r.id);
      }
      if (changed) {
        this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(now, r.id);
        this.db.query("DELETE FROM conflicts WHERE issue = ?").run(r.id);
      }
      return this.getIssue(r.id)!;
    });
  }

  createIssue(fields: FieldMap, user: string): HubIssue {
    return this.tx(() => {
      const n = Number(this.meta.get("nextLocalId") ?? "1");
      this.meta.set("nextLocalId", String(n + 1));
      const id = `L-${n}`;
      const now = this.iso();
      const m = fullFieldMap({ state: "OPEN", body: "", ...fields, "Created by": user });
      this.db.query(`INSERT INTO issues (id, author, created_at, updated_at, status_changed_at, repo) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(id, user, now, now, m.Status ? now : null, this.meta.get("repo"));
      for (const f of ALL_FIELDS) {
        this.putField(id, f, m[f] ?? null);
        if (m[f] !== null) this.addHistory(id, f, null, m[f]!, user, "hub");
      }
      this.queue(id, "create", null, user);
      return this.getIssue(id)!;
    });
  }

  /** Drops a hub-born issue; its L-number is never reused. */
  deleteLocal(id: IssueId) {
    this.tx(() => {
      const r = this.mustRow(id);
      for (const t of ["issues", "fields", "base", "items", "comments", "conflicts"]) this.db.query(`DELETE FROM ${t} WHERE ${t === "issues" ? "id" : "issue"} = ?`).run(r.id);
      this.db.query("UPDATE changes SET state = 'failed', error = 'deleted in hub' WHERE issue = ? AND state = 'pending'").run(r.id);
    });
  }

  /** Hub-only run progress: bumps the version and writes history, never enters the push queue. */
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
  getComment(id: number): HubComment & { issue: IssueId; nodeId: string | null } {
    const r = this.db.query("SELECT * FROM comments WHERE id = ?").get(id) as CommentRow | null;
    if (!r) throw new NotFoundError(`comment ${id} not found`);
    return { ...toComment(r), issue: r.issue, nodeId: r.node_id };
  }
  private commentsOf(id: IssueId): HubComment[] {
    return (this.db.query("SELECT * FROM comments WHERE issue = ? ORDER BY created_at, id").all(id) as CommentRow[]).map(toComment);
  }

  addComment(id: IssueId, body: string, user: string): HubComment {
    return this.tx(() => {
      const r = this.mustRow(id);
      const now = this.iso();
      const res = this.db.query(`INSERT INTO comments (issue, author, hub_user, via_hub, state, body, created_at, updated_at) VALUES (?, ?, ?, 1, 'pending', ?, ?, ?)`)
        .run(r.id, user, user, body, now, now);
      const cid = Number(res.lastInsertRowid);
      this.queue(r.id, "comment", { op: "create", commentId: cid }, user);
      this.db.query("UPDATE issues SET updated_at = ? WHERE id = ?").run(now, r.id);
      return this.comment(cid);
    });
  }

  private ownComment(id: number, user: string): CommentRow {
    const r = this.db.query("SELECT * FROM comments WHERE id = ?").get(id) as CommentRow | null;
    if (!r) throw new NotFoundError(`comment ${id} not found`);
    if (!r.via_hub || r.hub_user !== user) throw new ForbiddenError("only the comment's author can change it");
    return r;
  }

  editComment(id: number, body: string, user: string): HubComment {
    return this.tx(() => {
      const r = this.ownComment(id, user);
      this.db.query("UPDATE comments SET body = ?, updated_at = ? WHERE id = ?").run(body, this.iso(), id);
      this.queue(r.issue, "comment", { op: "edit", commentId: id }, user);
      return this.comment(id);
    });
  }

  deleteComment(id: number, user: string): HubComment {
    return this.tx(() => {
      const r = this.ownComment(id, user);
      this.db.query("UPDATE comments SET deleted = 1, updated_at = ? WHERE id = ?").run(this.iso(), id);
      this.queue(r.issue, "comment", { op: "delete", commentId: id }, user);
      return this.comment(id);
    });
  }

  markCommentPosted(id: number, gh: { id: number; nodeId: string }) {
    this.db.query("UPDATE comments SET gh_id = ?, node_id = ?, state = 'posted' WHERE id = ?").run(gh.id, gh.nodeId, id);
  }
  commentIssue(id: number): IssueId { return this.getComment(id).issue; }

  // ---------------------------------------------------------------- links

  private linksTouching(table: "links" | "link_base", node: string): Link[] {
    return (this.db.query(`SELECT kind, src, dst FROM ${table} WHERE src = ? OR dst = ? ORDER BY kind, src, dst`).all(node, node) as { kind: Link["kind"]; src: string; dst: string }[])
      .map((r) => ({ kind: r.kind, from: r.src, to: r.dst }));
  }
  private replaceLinksTouching(table: "links" | "link_base", node: string, links: Link[]) {
    this.db.query(`DELETE FROM ${table} WHERE src = ? OR dst = ?`).run(node, node);
    for (const l of links.map(canonLink)) this.db.query(`INSERT OR IGNORE INTO ${table} (kind, src, dst) VALUES (?, ?, ?)`).run(l.kind, l.from, l.to);
  }

  getLinks(id: IssueId): Link[] {
    const r = this.mustRow(id);
    return r.node_id ? this.linksTouching("links", r.node_id) : [];
  }
  linkBase(node: string): Link[] { return this.linksTouching("link_base", node); }
  /** Hub's link set for a node, without queueing (used by the cycle after a merge). */
  putLinks(node: string, links: Link[]) { this.replaceLinksTouching("links", node, links); }
  setLinkBase(node: string, links: Link[]) { this.replaceLinksTouching("link_base", node, links); }

  /** Replaces the links touching one issue (a hub edit): queues one link change and writes history. */
  setLinks(id: IssueId, links: Link[], user: string): Link[] {
    return this.tx(() => {
      const r = this.mustRow(id);
      if (!r.node_id) throw new ValidationError("issue is not on GitHub yet; link it after its first sync");
      const old = this.linksTouching("links", r.node_id);
      const next = links.map(canonLink);
      for (const l of next) if (l.from !== r.node_id && l.to !== r.node_id) throw new ValidationError("link does not touch this issue");
      if (JSON.stringify(old.map(linkKey).sort()) === JSON.stringify(next.map(linkKey).sort())) return old;
      this.replaceLinksTouching("links", r.node_id, next);
      this.queue(r.id, "link", null, user);
      this.addHistory(r.id, "links", old as unknown as Json, next as unknown as Json, user, "hub");
      this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(this.iso(), r.id);
      return this.linksTouching("links", r.node_id);
    });
  }

  // ---------------------------------------------------------------- base, queue, history

  private putField(id: IssueId, f: FieldName, v: Json) {
    this.db.query("INSERT INTO fields (issue, field, value) VALUES (?, ?, ?) ON CONFLICT(issue, field) DO UPDATE SET value = excluded.value").run(id, f, j(v));
  }
  base(id: IssueId, field: FieldName): Json {
    const r = this.db.query("SELECT value FROM base WHERE issue = ? AND field = ?").get(this.row(id)?.id ?? id, field) as { value: string } | null;
    return r ? p(r.value) : null;
  }
  baseMap(id: IssueId): FieldMap {
    const m: FieldMap = {};
    for (const f of ALL_FIELDS) m[f] = null;
    for (const r of this.db.query("SELECT field, value FROM base WHERE issue = ?").all(this.mustRow(id).id) as { field: FieldName; value: string }[]) m[r.field] = p(r.value);
    return m;
  }
  setBase(id: IssueId, field: FieldName, value: Json) {
    this.db.query("INSERT INTO base (issue, field, value) VALUES (?, ?, ?) ON CONFLICT(issue, field) DO UPDATE SET value = excluded.value")
      .run(this.row(id)?.id ?? id, field, j(normalize(field, value)));
  }

  private queue(issue: IssueId, field: ChangeKind, value: Json, user: string) {
    this.db.query("INSERT INTO changes (issue, field, value, user, at) VALUES (?, ?, ?, ?, ?)").run(issue, field, j(value), user, this.iso());
  }
  pendingChanges(): Change[] {
    return (this.db.query("SELECT * FROM changes WHERE state = 'pending' ORDER BY id").all() as ChangeRow[]).map(toChange);
  }
  queueLength(): number {
    return (this.db.query("SELECT COUNT(*) AS n FROM changes WHERE state = 'pending'").get() as { n: number }).n;
  }
  failedChanges(): Change[] {
    return (this.db.query("SELECT * FROM changes WHERE state = 'failed' ORDER BY id").all() as ChangeRow[]).map(toChange);
  }
  /**
   * pushed: done. failed: permanent error, never retried. pending with an error: a transient failure, retried next cycle.
   */
  markChanges(ids: number[], state: ChangeState, error?: string, opts: { nextTryAt?: string | null } = {}) {
    this.tx(() => {
      const now = this.iso();
      for (const id of ids) {
        if (state === "pushed") this.db.query("UPDATE changes SET state = 'pushed' WHERE id = ?").run(id);
        else if (state === "failed")
          this.db.query("UPDATE changes SET state = 'failed', error = ?, permanent = 1, attempts = attempts + 1, first_failed_at = COALESCE(first_failed_at, ?), next_try_at = NULL WHERE id = ?")
            .run(error ?? "failed", now, id);
        else if (error)
          this.db.query("UPDATE changes SET error = ?, attempts = attempts + 1, first_failed_at = COALESCE(first_failed_at, ?), next_try_at = ? WHERE id = ?")
            .run(error, now, opts.nextTryAt ?? null, id);
        else this.db.query("UPDATE changes SET state = 'pending' WHERE id = ?").run(id);
      }
    });
  }
  /** Fails every pending change of an issue (it left GitHub or the Project). */
  failPending(id: IssueId, reason: string) {
    this.db.query("UPDATE changes SET state = 'failed', error = ?, permanent = 1, attempts = attempts + 1, first_failed_at = COALESCE(first_failed_at, ?) WHERE issue = ? AND state = 'pending'")
      .run(reason, this.iso(), this.mustRow(id).id);
  }

  private addHistory(issue: IssueId, field: string, old: Json, nv: Json, user: string | null, source: "hub" | "github") {
    this.db.query("INSERT INTO history (issue, field, old, new, user, source, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(issue, field, j(old), j(nv), user, source, this.iso());
  }
  recordHistory(issue: IssueId, field: string, old: Json, nv: Json, user: string | null, source: "hub" | "github") { this.addHistory(issue, field, old, nv, user, source); }
  history(id: IssueId): HistoryRow[] {
    const issue = this.row(id)?.id ?? id;
    return (this.db.query("SELECT * FROM history WHERE issue = ? ORDER BY id").all(issue) as any[]).map((r) => ({ ...r, old: p(r.old), new: p(r.new) }));
  }
  /** The issue's changes for its timeline, oldest first, without the fields a hub-born issue was created with. */
  timeline(id: IssueId): TimelineEvent[] {
    const r = this.row(id);
    if (!r) return [];
    const born = Date.parse(r.created_at);
    return this.history(r.id)
      .filter((h) => !(r.id.startsWith("L-") && h.source === "hub" && h.old === null && h.user === r.author && Date.parse(h.at) - born < 1000))
      .map((h) => ({ at: h.at, by: h.source === "hub" ? h.user : null, source: h.source, field: h.field, from: h.old, to: h.new }));
  }

  // ---------------------------------------------------------------- sync state

  recordConflicts(id: IssueId, cs: { field: FieldName; ghValue: Json; commentId: number | null }[]) {
    const issue = this.mustRow(id).id;
    for (const c of cs)
      this.db.query("INSERT INTO conflicts (issue, field, gh_value, detected_at, comment_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT(issue, field) DO UPDATE SET gh_value = excluded.gh_value, detected_at = excluded.detected_at, comment_id = excluded.comment_id")
        .run(issue, c.field, j(c.ghValue), this.iso(), c.commentId);
  }
  /** After a successful cycle: every issue with nothing queued or failed matches GitHub as of now. */
  touchAllMatched() {
    this.db.query(`UPDATE issues SET matched_at = ? WHERE gone IS NULL AND node_id IS NOT NULL AND id NOT IN
      (SELECT issue FROM changes WHERE state = 'pending' OR state = 'failed')`).run(this.iso());
  }
  touchMatched(id: IssueId) { this.db.query("UPDATE issues SET matched_at = ? WHERE id = ?").run(this.iso(), this.mustRow(id).id); }

  syncState(id: IssueId): IssueSync { return this.syncOf(this.mustRow(id)); }

  private syncOf(r: IssueRow): IssueSync {
    const now = this.now().getTime();
    const changes = (this.db.query("SELECT * FROM changes WHERE issue = ? AND (state = 'pending' OR state = 'failed') ORDER BY id").all(r.id) as ChangeRow[]);
    const pendingFields: FieldName[] = [];
    const errors: IssueSync["errors"] = [];
    for (const c of changes) {
      if (c.state === "pending" && isFieldName(c.field) && !pendingFields.includes(c.field)) pendingFields.push(c.field);
      if (c.error) errors.push({ field: c.field as FieldName, message: c.error, attempts: c.attempts, firstFailedAt: c.first_failed_at ?? c.at, nextTryAt: c.next_try_at, permanent: !!c.permanent });
    }
    const conflicts = (this.db.query("SELECT * FROM conflicts WHERE issue = ? ORDER BY rowid").all(r.id) as { field: FieldName; gh_value: string; detected_at: string; comment_id: number | null }[])
      .filter((c) => now - Date.parse(c.detected_at) <= CONFLICT_TTL_MS)
      .map((c) => ({ field: c.field, ghValue: p(c.gh_value), detectedAt: c.detected_at, commentId: c.comment_id }));
    const pending = changes.some((c) => c.state === "pending");
    const state = errors.length ? "error" : pending ? "pending" : conflicts.length ? "conflict" : "synced";
    return { state, matchedAt: r.matched_at, pendingFields, conflicts, errors };
  }

  // ---------------------------------------------------------------- reconcile

  markGone(id: IssueId, reason: string) {
    this.tx(() => {
      const r = this.mustRow(id);
      this.db.query("UPDATE issues SET gone = ? WHERE id = ?").run(reason, r.id);
      this.addHistory(r.id, "gone", null, reason, null, "github");
      this.failPending(r.id, reason);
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
  /** The GitHub text of a hub comment. A person is credited by their login; a machine token by its owner's
   *  login plus the claiming machine/agent on this issue (else the token name). */
  hubCommentText(hubUser: string, issue: IssueId, body: string, commentId: number, worker = this.workerOf(issue)): string {
    const u = this.db.query("SELECT owner FROM users WHERE name = ?").get(hubUser) as { owner: string } | null;
    if (!u || u.owner === hubUser) return hubComment(hubUser, body, commentId);
    return hubComment(u.owner, body, commentId, worker?.startsWith(`${hubUser}/`) ? worker : hubUser);
  }
  private workerOf(id: IssueId): string | null {
    const raw = this.row(id)?.claim;
    return raw ? (JSON.parse(raw) as Claim).worker : null;
  }
  userByHash(hash: string): { name: string; role: Role; owner: string } | null {
    return this.db.query("SELECT name, role, owner FROM users WHERE hash = ? AND revoked = 0").get(hash) as { name: string; role: Role; owner: string } | null;
  }
  /**
   * Open issues where this user's own change (or one by a machine token they own) carries an error,
   * unless a later change of the same field on that issue was pushed. Conflicts never count: the hub's value wins them.
   */
  needsYou(user: string): IssueId[] {
    const rows = this.db.query(`SELECT DISTINCT c.issue FROM changes c JOIN issues i ON i.id = c.issue
      WHERE c.error IS NOT NULL AND (c.state = 'failed' OR c.state = 'pending') AND i.gone IS NULL
        AND (c.user = ?1 OR c.user IN (SELECT name FROM users WHERE owner = ?1 AND revoked = 0))
        AND NOT EXISTS (SELECT 1 FROM changes l WHERE l.issue = c.issue AND l.field = c.field AND l.id > c.id AND l.state = 'pushed')`).all(user) as { issue: string }[];
    return rows.map((r) => r.issue).filter((id) => (this.fieldsOf(id).state ?? "OPEN") === "OPEN").sort(byIdStr);
  }
  /** Every user with a non-empty needs-you list. */
  needsYouAll(): Map<string, IssueId[]> {
    const users = (this.db.query("SELECT DISTINCT user FROM changes WHERE error IS NOT NULL UNION SELECT owner FROM users WHERE name IN (SELECT user FROM changes WHERE error IS NOT NULL)").all() as { user: string }[]).map((r) => r.user);
    const out = new Map<string, IssueId[]>();
    for (const u of users) { const ids = this.needsYou(u); if (ids.length) out.set(u, ids); }
    return out;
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
  return {
    id: r.id, ghId: r.gh_id, author: r.author, hubUser: r.hub_user, viaHub: !!r.via_hub, state: r.state as HubComment["state"],
    deleted: !!r.deleted, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
function toChange(r: ChangeRow): Change {
  const c: Change = { id: r.id, issue: r.issue, field: r.field as ChangeKind, value: p(r.value), user: r.user, at: r.at, state: r.state as ChangeState };
  if (r.error) c.error = r.error;
  return c;
}
function byId(a: HubIssue, b: HubIssue): number {
  const na = a.number ?? Number.MAX_SAFE_INTEGER, nb = b.number ?? Number.MAX_SAFE_INTEGER;
  return na - nb || a.id.localeCompare(b.id, undefined, { numeric: true });
}
function byIdStr(a: string, b: string): number { return a.localeCompare(b, undefined, { numeric: true }); }
