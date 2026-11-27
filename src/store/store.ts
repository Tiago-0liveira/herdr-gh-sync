import { Database } from "bun:sqlite";
import { existsSync, renameSync, rmSync } from "node:fs";
import { migrate, SCHEMA_VERSION, storedVersion } from "./schema.ts";
import type { DropSummary } from "./drops.ts";
import type {
  Claim, FieldMap, FieldName, GhComment, GhIssue, HubComment, HubIssue, IssueId, Json, Link, ListedIssue, NeedsYou, NoteKind, Progress, Role, Step, TimelineEvent,
} from "../shared/types.ts";
import { ALL_FIELDS, isFieldName } from "../shared/types.ts";
import { DEFAULT_STEPS } from "../shared/agent-runs.ts";
import { NotFoundError, StaleVersionError } from "../shared/errors.ts";
import { nextFlag, type FlagEvent } from "../sync/needs.ts";
import { canonLink, ghFieldMap, linkKey, normalize, sameValue } from "../sync/fields.ts";
import { statusSince, type HeldRef } from "../sync/plan.ts";

const j = (v: Json | undefined) => JSON.stringify(v ?? null);
const p = (s: string | null): Json => (s == null ? null : (JSON.parse(s) as Json));

/** assignee: a login or "none". label: every one must be on the issue (AND); ["none"] means unlabeled. worker: a name or "any". */
export interface IssueFilter { status?: string; assignee?: string; label?: string | string[]; worker?: string; q?: string }
export interface HistoryRow { id: number; issue: string; field: string; old: Json; new: Json; user: string | null; source: "hub" | "github"; at: string }
export interface CommentSyncResult { created: HubComment[]; updated: HubComment[]; deleted: HubComment[] }
interface IssueRow {
  id: string; node_id: string | null; number: number | null; repo: string | null; version: number; author: string;
  created_at: string; updated_at: string; status_changed_at: string | null;
  claim: string | null; gone: string | null; gh_updated_at: string | null;
  progress: string | null; closed_at: string | null;
  needs_you_at: string | null; needs_you_by: string | null; needs_you_host: string | null; needs_you_terminal: string | null;
}
interface CommentRow {
  id: number; issue: string; gh_id: number | null; node_id: string | null; author: string;
  deleted: number; body: string; created_at: string; updated_at: string;
  local: number; kind: string | null; options: string | null;
}

export class Store {
  readonly db: Database;
  readonly now: () => Date;
  readonly meta: { get(key: string): string | null; set(key: string, value: string | null): void };
  /** What the constructor's migration to v3 dropped; null for a fresh or already-v3 store. */
  readonly migration: DropSummary | null;

  /**
   * Copies the store file to dest (VACUUM INTO) when it exists below v3 and dest doesn't exist yet. True when it copied.
   * Opens read-write without create: a read-only open fails on a WAL store whose -wal and -shm files are gone.
   * The copy goes to dest.tmp first and is renamed into place, so dest only ever names a complete copy.
   */
  static backupBefore(path: string, dest: string): boolean {
    if (path === ":memory:" || !existsSync(path) || existsSync(dest)) return false;
    const db = new Database(path, { readwrite: true, create: false });
    try {
      const v = storedVersion(db);
      if (v === null || v >= SCHEMA_VERSION) return false;
      const tmp = `${dest}.tmp`;
      rmSync(tmp, { force: true });
      db.query("VACUUM INTO ?").run(tmp);
      renameSync(tmp, dest);
      return true;
    } finally { db.close(); }
  }

  constructor(path: string, opts: { now?: () => Date } = {}) {
    this.db = new Database(path, { create: true });
    this.migration = migrate(this.db);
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

  getIssue(id: IssueId): HubIssue | null {
    const r = this.row(id);
    return r ? this.build(r) : null;
  }

  listIssues(f: IssueFilter = {}): HubIssue[] {
    const rows = this.db.query("SELECT * FROM issues WHERE gone IS NULL").all() as IssueRow[];
    const q = f.q?.toLowerCase();
    const want = f.label === undefined ? [] : Array.isArray(f.label) ? f.label : [f.label];
    return rows.map((r) => this.build(r)).filter((i) => {
      const fl = i.fields;
      const assignees = (fl.assignees as string[]) ?? [], labels = (fl.labels as string[]) ?? [];
      if (f.status && fl.Status !== f.status) return false;
      if (f.assignee === "none" ? assignees.length > 0 : f.assignee && !assignees.includes(f.assignee)) return false;
      if (want.includes("none") ? labels.length > 0 : !want.every((l) => labels.includes(l))) return false;
      const worker = i.claim?.worker ?? null;
      if (f.worker === "any" ? !worker : f.worker && worker !== f.worker) return false;
      if (q && !`${fl.title ?? ""}\n${fl.body ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    }).sort(byId);
  }

  allIssueIds(): IssueId[] { return (this.db.query("SELECT id FROM issues").all() as { id: string }[]).map((r) => r.id); }

  private fieldsOf(id: IssueId): FieldMap {
    const m: FieldMap = {};
    for (const f of ALL_FIELDS) m[f] = null;
    for (const r of this.db.query("SELECT field, value FROM fields WHERE issue = ?").all(id) as { field: string; value: string }[]) if (isFieldName(r.field)) m[r.field] = p(r.value);
    return m;
  }
  fields(id: IssueId): FieldMap { return this.fieldsOf(this.mustRow(id).id); }

  private build(r: IssueRow): HubIssue {
    return {
      id: r.id, nodeId: r.node_id, number: r.number, version: r.version,
      fields: this.fieldsOf(r.id), comments: this.commentsOf(r.id), links: r.node_id ? this.linksTouching(r.node_id) : [],
      author: r.author, createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at,
      statusChangedAt: r.status_changed_at, claim: r.claim ? (JSON.parse(r.claim) as Claim) : null,
      progress: r.progress ? (JSON.parse(r.progress) as Progress) : null,
      needsYou: needsYouOf(r),
      ...(r.gone ? { gone: r.gone } : {}),
    };
  }

  // ---------------------------------------------------------------- GitHub → store

  /**
   * One transaction: inserts or refreshes an issue from its details read and its search row (Status). GitHub wins
   * every field, link and comment. `changed`: a field, the links, closedAt or gone moved (comments are in `comments`).
   * `flagCleared`: it is CLOSED while flagged, so the close rule cleared the flag with an "issue closed" answer.
   */
  upsertFromGitHub(gh: GhIssue, row: ListedIssue): { issue: HubIssue; created: boolean; changed: boolean; comments: CommentSyncResult; flagCleared: boolean } {
    return this.tx(() => {
      const now = this.iso();
      const m = ghFieldMap(gh, row.status);
      const closedAt = gh.state === "CLOSED" ? (gh.closedAt ?? row.closedAt) : null;
      let r = this.db.query("SELECT * FROM issues WHERE node_id = ?").get(gh.nodeId) as IssueRow | null;
      const created = !r;
      let changed = false;
      if (!r) {
        const id = String(gh.number);
        const since = statusSince({ isNew: true, before: null, after: row.status, createdAt: gh.createdAt, closedAt, now });
        this.db.query(`INSERT INTO issues (id, node_id, number, repo, author, created_at, updated_at, status_changed_at, gh_updated_at, closed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, gh.nodeId, gh.number, gh.repo, gh.author, gh.createdAt, gh.updatedAt, since, gh.updatedAt, closedAt);
        r = this.mustRow(id);
        for (const f of ALL_FIELDS) this.putField(r.id, f, m[f] ?? null);
      } else {
        changed = this.applyFields(r.id, m);
        if (r.closed_at !== closedAt) changed = true;
        if (r.gone) { changed = true; this.addHistory(r.id, "gone", r.gone, null, null, "github"); }
        this.db.query("UPDATE issues SET number = ?, repo = ?, author = ?, gh_updated_at = ?, closed_at = ?, gone = NULL WHERE id = ?")
          .run(gh.number, gh.repo, gh.author, gh.updatedAt, closedAt, r.id);
      }
      const links = gh.links.map(canonLink);
      if (linksSig(links) !== linksSig(this.linksTouching(gh.nodeId))) {
        this.putLinks(gh.nodeId, links);
        if (!created) changed = true;
      }
      const comments = this.syncComments(r.id, gh.comments, { complete: !gh.commentsEndCursor && gh.comments.length < 100 });
      const flagCleared = this.closeRule(r.id);
      if (flagCleared) changed = true;
      if (changed) this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(now, r.id);
      return { issue: this.getIssue(r.id)!, created, changed: created || changed, comments, flagCleared };
    });
  }

  /** A search row for an issue the hub holds and didn't detail: Status, state and closedAt, and it is back (gone cleared). Null for an unknown node. */
  applyListed(row: ListedIssue): { issue: HubIssue; changed: boolean; flagCleared: boolean } | null {
    return this.tx(() => {
      const r = this.db.query("SELECT * FROM issues WHERE node_id = ?").get(row.nodeId) as IssueRow | null;
      if (!r) return null;
      let changed = this.applyFields(r.id, { Status: row.status, state: row.state });
      const closedAt = row.state === "CLOSED" ? row.closedAt : null;
      if (r.closed_at !== closedAt) { changed = true; this.db.query("UPDATE issues SET closed_at = ? WHERE id = ?").run(closedAt, r.id); }
      if (r.gone) { changed = true; this.addHistory(r.id, "gone", r.gone, null, null, "github"); this.db.query("UPDATE issues SET gone = NULL WHERE id = ?").run(r.id); }
      const flagCleared = this.closeRule(r.id);
      if (flagCleared) changed = true;
      if (changed) this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(this.iso(), r.id);
      return { issue: this.getIssue(r.id)!, changed, flagCleared };
    });
  }

  /** Writes GitHub's values with github history; Status moves statusChangedAt. True when one changed. */
  private applyFields(id: IssueId, fields: FieldMap): boolean {
    const now = this.iso();
    const cur = this.fieldsOf(id);
    let changed = false;
    for (const [k, v] of Object.entries(fields) as [FieldName, Json][]) {
      const nv = normalize(k, v);
      if (sameValue(k, cur[k], nv)) continue;
      changed = true;
      this.putField(id, k, nv);
      this.addHistory(id, k, cur[k] ?? null, nv, null, "github");
      if (k === "Status") {
        const since = statusSince({ isNew: false, before: (cur.Status as string | null) ?? null, after: (nv as string | null), createdAt: "", closedAt: null, now });
        if (since) this.db.query("UPDATE issues SET status_changed_at = ? WHERE id = ?").run(since, id);
      }
    }
    return changed;
  }

  /** GitHub's values: they become the hub's value and bump the version when one changed. */
  applyPull(id: IssueId, fields: FieldMap): HubIssue {
    return this.tx(() => {
      const r = this.mustRow(id);
      if (this.applyFields(r.id, fields)) this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(this.iso(), r.id);
      return this.getIssue(r.id)!;
    });
  }

  /** What the cycle rules (plan.ts) need about every held issue, by number. */
  heldRefs(): HeldRef[] {
    const rows = this.db.query(`SELECT i.id, i.node_id, i.claim, i.gone, i.gh_updated_at, i.closed_at, f.value AS state FROM issues i
      LEFT JOIN fields f ON f.issue = i.id AND f.field = 'state' WHERE i.node_id IS NOT NULL ORDER BY i.number, i.id`).all() as
      { id: string; node_id: string; claim: string | null; gone: string | null; gh_updated_at: string | null; closed_at: string | null; state: string | null }[];
    return rows.map((r) => ({
      id: r.id, nodeId: r.node_id, state: (p(r.state) === "CLOSED" ? "CLOSED" : "OPEN") as HeldRef["state"], closedAt: r.closed_at,
      ghUpdatedAt: r.gh_updated_at, claimed: r.claim !== null, gone: r.gone !== null,
    }));
  }

  /** Deletes an issue for good: its row, fields, comments, history and its links to issues the hub doesn't hold. */
  purge(id: IssueId) {
    this.tx(() => {
      const r = this.mustRow(id);
      for (const t of ["fields", "comments", "history"]) this.db.query(`DELETE FROM ${t} WHERE issue = ?`).run(r.id);
      // A link to an issue the hub still holds stays (its stored number renders the purged end as #n).
      if (r.node_id) {
        const held = "SELECT node_id FROM issues WHERE node_id IS NOT NULL AND id != ?";
        this.db.query(`DELETE FROM links WHERE (src = ? AND dst NOT IN (${held})) OR (dst = ? AND src NOT IN (${held}))`).run(r.node_id, r.id, r.node_id, r.id);
      }
      this.db.query("DELETE FROM issues WHERE id = ?").run(r.id);
    });
  }

  // ---------------------------------------------------------------- Needs you, local notes

  /** Flags the issue with a local question. Asking again keeps the first `at`. StateError on a closed issue. */
  ask(id: IssueId, a: { text: string; options?: string[] | null; by: string; host: string | null; terminal: string | null }): HubIssue {
    return this.tx(() => {
      const r = this.mustRow(id);
      this.flagStep(r, { kind: "ask", at: this.iso(), by: a.by, host: a.host, terminal: a.terminal, text: a.text, options: a.options ?? null });
      return this.getIssue(r.id)!;
    });
  }
  /** Clears the flag with a local answer. StaleVersionError, or StateError when nothing is waiting. */
  answer(id: IssueId, text: string, by: string, expectedVersion: number): HubIssue {
    return this.tx(() => {
      const r = this.atVersion(id, expectedVersion);
      this.flagStep(r, { kind: "answer", at: this.iso(), by, text });
      return this.getIssue(r.id)!;
    });
  }
  /** Clears the flag with no note (Done, hgs resume, dragged out). Unflagged: nothing changes. */
  clearFlag(id: IssueId, by: string, how: "done" | "resume" | "drag", expectedVersion: number): HubIssue {
    return this.tx(() => {
      const r = this.atVersion(id, expectedVersion);
      this.flagStep(r, { kind: "clear", at: this.iso(), by, how });
      return this.getIssue(r.id)!;
    });
  }
  /** A hub-only note on the issue's timeline. */
  addNote(id: IssueId, text: string, by: string): HubIssue {
    return this.tx(() => {
      const r = this.mustRow(id);
      const now = this.iso();
      this.insertNote(r.id, { kind: "note", author: by, body: text, at: now, options: null });
      this.db.query("UPDATE issues SET version = version + 1, updated_at = ? WHERE id = ?").run(now, r.id);
      return this.getIssue(r.id)!;
    });
  }
  /** Flagged issues that are open and not gone, in numeric order. */
  flaggedIds(): IssueId[] {
    const rows = this.db.query(`SELECT i.id FROM issues i LEFT JOIN fields f ON f.issue = i.id AND f.field = 'state'
      WHERE i.needs_you_at IS NOT NULL AND i.needs_you_by IS NOT NULL AND i.gone IS NULL AND (f.value IS NULL OR f.value != '"CLOSED"')`).all() as { id: string }[];
    return rows.map((r) => r.id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  private atVersion(id: IssueId, expected: number): IssueRow {
    const r = this.mustRow(id);
    if (r.version !== expected) throw new StaleVersionError(this.build(r));
    return r;
  }
  /** Runs one flag event: writes the four flag columns together, its note, and bumps the version when it changed. */
  private flagStep(r: IssueRow, ev: FlagEvent): boolean {
    const step = nextFlag({ flag: needsYouOf(r), closed: this.fieldsOf(r.id).state === "CLOSED" }, ev);
    if (!step.changed) return false;
    const f = step.flag;
    this.db.query("UPDATE issues SET needs_you_at = ?, needs_you_by = ?, needs_you_host = ?, needs_you_terminal = ?, version = version + 1, updated_at = ? WHERE id = ?")
      .run(f?.at ?? null, f?.by ?? null, f?.host ?? null, f?.terminal ?? null, this.iso(), r.id);
    if (step.note) this.insertNote(r.id, { ...step.note, options: step.note.options ?? null });
    return true;
  }
  /** The close rule: a flagged issue whose state is now CLOSED clears with an "issue closed" answer. No version bump here. */
  private closeRule(id: IssueId): boolean {
    const r = this.mustRow(id);
    if (!needsYouOf(r) || this.fieldsOf(id).state !== "CLOSED") return false;
    const step = nextFlag({ flag: needsYouOf(r), closed: true }, { kind: "closed", at: this.iso() });
    this.db.query("UPDATE issues SET needs_you_at = NULL, needs_you_by = NULL, needs_you_host = NULL, needs_you_terminal = NULL WHERE id = ?").run(id);
    if (step.note) this.insertNote(id, { ...step.note, options: null });
    return step.changed;
  }
  private insertNote(issue: IssueId, n: { kind: NoteKind; author: string; body: string; at: string; options: string[] | null }) {
    this.db.query("INSERT INTO comments (issue, gh_id, node_id, author, body, created_at, updated_at, local, kind, options) VALUES (?, NULL, NULL, ?, ?, ?, ?, 1, ?, ?)")
      .run(issue, n.author, n.body, n.at, n.at, n.kind, n.options && n.options.length ? JSON.stringify(n.options) : null);
  }

  /** Reconciles GitHub's comments of one issue: GitHub's copy, as it is (body and author), wins. */
  syncComments(id: IssueId, gh: GhComment[], opts: { complete?: boolean } = {}): CommentSyncResult {
    return this.tx(() => {
      const issue = this.mustRow(id).id;
      const out: CommentSyncResult = { created: [], updated: [], deleted: [] };
      const seen = new Set<number>();
      for (const c of gh) {
        seen.add(c.id);
        const ex = this.db.query("SELECT * FROM comments WHERE gh_id = ? AND local = 0").get(c.id) as CommentRow | null;
        if (ex) {
          if (ex.body !== c.body || ex.author !== c.author || ex.deleted) {
            this.db.query("UPDATE comments SET body = ?, author = ?, updated_at = ?, deleted = 0 WHERE id = ?").run(c.body, c.author, c.updatedAt, ex.id);
            out.updated.push(this.comment(ex.id));
          }
          continue;
        }
        const res = this.db.query(`INSERT INTO comments (issue, gh_id, node_id, author, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(issue, c.id, c.nodeId, c.author, c.body, c.createdAt, c.updatedAt);
        out.created.push(this.comment(Number(res.lastInsertRowid)));
      }
      const oldest = gh.reduce<string | null>((m, c) => (m === null || c.createdAt < m ? c.createdAt : m), null);
      const stored = this.db.query("SELECT * FROM comments WHERE issue = ? AND local = 0 AND gh_id IS NOT NULL AND deleted = 0").all(issue) as CommentRow[];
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
    return (this.db.query("SELECT kind, src, dst, src_number, dst_number FROM links WHERE src = ? OR dst = ? ORDER BY kind, src, dst").all(node, node) as
      { kind: Link["kind"]; src: string; dst: string; src_number: number | null; dst_number: number | null }[])
      .map((r) => {
        const l: Link = { kind: r.kind, from: r.src, to: r.dst };
        if (r.src_number !== null) l.fromNumber = r.src_number;
        if (r.dst_number !== null) l.toNumber = r.dst_number;
        return l;
      });
  }

  getLinks(id: IssueId): Link[] {
    const r = this.mustRow(id);
    return r.node_id ? this.linksTouching(r.node_id) : [];
  }
  /** GitHub's link set for a node, as the last details read gave it: replaces every stored link touching it. */
  putLinks(node: string, links: Link[]) {
    this.db.query("DELETE FROM links WHERE src = ? OR dst = ?").run(node, node);
    for (const l of links.map(canonLink)) {
      this.db.query("INSERT OR IGNORE INTO links (kind, src, dst, src_number, dst_number) VALUES (?, ?, ?, ?, ?)").run(l.kind, l.from, l.to, l.fromNumber ?? null, l.toNumber ?? null);
    }
  }

  // ---------------------------------------------------------------- fields, history

  private putField(id: IssueId, f: FieldName, v: Json) {
    this.db.query("INSERT INTO fields (issue, field, value) VALUES (?, ?, ?) ON CONFLICT(issue, field) DO UPDATE SET value = excluded.value").run(id, f, j(v));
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

  // ---------------------------------------------------------------- leaving the scope

  markGone(id: IssueId, reason: string) {
    this.tx(() => {
      const r = this.mustRow(id);
      this.db.query("UPDATE issues SET gone = ? WHERE id = ?").run(reason, r.id);
      this.addHistory(r.id, "gone", null, reason, null, "github");
    });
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
  return {
    id: r.id, ghId: r.gh_id, author: r.author, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at, deleted: !!r.deleted,
    local: !!r.local, kind: (r.kind as NoteKind | null) ?? null, options: r.options ? (JSON.parse(r.options) as string[]) : null,
  };
}
function needsYouOf(r: IssueRow): NeedsYou | null {
  return r.needs_you_at && r.needs_you_by ? { at: r.needs_you_at, by: r.needs_you_by, host: r.needs_you_host, terminal: r.needs_you_terminal } : null;
}
function byId(a: HubIssue, b: HubIssue): number {
  const na = a.number ?? Number.MAX_SAFE_INTEGER, nb = b.number ?? Number.MAX_SAFE_INTEGER;
  return na - nb || a.id.localeCompare(b.id, undefined, { numeric: true });
}
/** A link set's identity, numbers included, for telling whether a details read changed it. */
function linksSig(ls: Link[]): string {
  return ls.map((l) => `${linkKey(l)}#${l.fromNumber ?? ""}>${l.toNumber ?? ""}`).sort().join("|");
}
