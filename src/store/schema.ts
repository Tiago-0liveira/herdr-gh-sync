import type { Database } from "bun:sqlite";
import { ALL_FIELDS } from "../shared/types.ts";
import { dropSummary, type DropInput, type DropSummary } from "./drops.ts";

export const SCHEMA_VERSION = 3;

const DDL = `
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY, node_id TEXT UNIQUE, number INTEGER UNIQUE, repo TEXT,
  version INTEGER NOT NULL DEFAULT 1, author TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  closed_at TEXT, status_changed_at TEXT, claim TEXT, gone TEXT, gh_updated_at TEXT, progress TEXT,
  needs_you_at TEXT, needs_you_by TEXT, needs_you_host TEXT, needs_you_terminal TEXT
);
CREATE TABLE IF NOT EXISTS fields (
  issue TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (issue, field)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, issue TEXT NOT NULL, gh_id INTEGER UNIQUE, node_id TEXT,
  author TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  local INTEGER NOT NULL DEFAULT 0, kind TEXT, options TEXT
);
CREATE TABLE IF NOT EXISTS links (kind TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL, src_number INTEGER, dst_number INTEGER, PRIMARY KEY (kind, src, dst));
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, issue TEXT NOT NULL, field TEXT NOT NULL, old TEXT, new TEXT,
  user TEXT, source TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  name TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL, owner TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS comments_issue ON comments(issue);
`;

const DROPPED_TABLES = ["changes", "conflicts", "base", "link_base", "seen", "items"];
const DROPPED_COLUMNS: [string, string][] = [["issues", "prs"], ["issues", "matched_at"], ["comments", "hub_user"], ["comments", "via_hub"], ["comments", "state"]];
const ADDED_COLUMNS: [string, string, string][] = [
  ["issues", "closed_at", "TEXT"], ["issues", "needs_you_at", "TEXT"], ["issues", "needs_you_by", "TEXT"],
  ["issues", "needs_you_host", "TEXT"], ["issues", "needs_you_terminal", "TEXT"],
  ["comments", "local", "INTEGER NOT NULL DEFAULT 0"], ["comments", "kind", "TEXT"], ["comments", "options", "TEXT"],
  ["links", "src_number", "INTEGER"], ["links", "dst_number", "INTEGER"],
];
const DROPPED_META = ["lastItemsPull", "lastSearchPull", "lastReconcile", "prsWithoutIdsMissed", "nextLocalId", "assignees", "milestones"];

/** The version a store file is at, or null when it has none (a new or empty file). */
export function storedVersion(db: Database): number | null {
  const t = db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'").get();
  if (!t) return null;
  return (db.query("SELECT version FROM schema_version").get() as { version: number } | null)?.version ?? null;
}

/** Brings the store to v3. From v1 or v2 it drops the old write path's unpushed work and returns what it dropped; null otherwise. */
export function migrate(db: Database): DropSummary | null {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = OFF;");
  const version = storedVersion(db);
  let summary: DropSummary | null = null;
  if (version !== null && version < SCHEMA_VERSION) summary = db.transaction(() => fromOld(db))();
  db.exec(DDL);
  if (storedVersion(db) === null) db.query("INSERT INTO schema_version (version) VALUES (?)").run(SCHEMA_VERSION);
  return summary;
}

function fromOld(db: Database): DropSummary {
  const has = (table: string, col: string) => (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col);
  const hasTable = (t: string) => !!db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  // A partial old store (a test's, say) may lack a table: it reads as empty.
  const all = <T>(table: string, sql: string): T[] => (hasTable(table) ? (db.query(sql).all() as T[]) : []);
  const run = (table: string, sql: string) => { if (hasTable(table)) db.exec(sql); };
  // 1. v1 had no progress.
  if (!has("issues", "progress")) db.exec("ALTER TABLE issues ADD COLUMN progress TEXT");
  // 2. What gets dropped.
  const input: DropInput = {
    changes: all("changes", "SELECT id, issue, field FROM changes WHERE state IN ('pending', 'failed') ORDER BY id"),
    comments: all("comments", "SELECT id, issue FROM comments WHERE state = 'pending' ORDER BY id"),
    localIssues: all<{ id: string }>("issues", "SELECT id FROM issues WHERE id LIKE 'L-%'").map((r) => r.id),
    conflicts: all("conflicts", "SELECT issue, field FROM conflicts"),
  };
  const summary = dropSummary(input);
  // 3.
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.query("INSERT INTO meta (key, value) VALUES ('migrationV3', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(summary));
  // 4. Each field back to its last GitHub-confirmed value.
  if (hasTable("base")) db.exec("UPDATE fields SET value = (SELECT b.value FROM base b WHERE b.issue = fields.issue AND b.field = fields.field) WHERE EXISTS (SELECT 1 FROM base b WHERE b.issue = fields.issue AND b.field = fields.field)");
  // 5. The first cycle re-reads every issue that lost something, and those holding comments posted through the hub (GitHub's author wins).
  const touched = new Set([...input.changes.map((c) => c.issue), ...input.comments.map((c) => c.issue), ...input.conflicts.map((c) => c.issue)]);
  for (const r of all<{ issue: string }>("comments", "SELECT DISTINCT issue FROM comments WHERE via_hub = 1")) touched.add(r.issue);
  for (const id of touched) db.query("UPDATE issues SET gh_updated_at = NULL WHERE id = ?").run(id);
  // 6. Local issues, with everything of theirs, then the pending comments.
  for (const id of input.localIssues) {
    const node = (db.query("SELECT node_id FROM issues WHERE id = ?").get(id) as { node_id: string | null }).node_id;
    for (const t of ["fields", "comments", "history"]) if (hasTable(t)) db.query(`DELETE FROM ${t} WHERE issue = ?`).run(id);
    if (hasTable("links")) for (const end of node ? [id, node] : [id]) db.query("DELETE FROM links WHERE src = ? OR dst = ?").run(end, end);
    db.query("DELETE FROM issues WHERE id = ?").run(id);
  }
  run("comments", "DELETE FROM comments WHERE state = 'pending'");
  // 7. The write path's tables and columns.
  for (const t of DROPPED_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
  for (const [t, c] of DROPPED_COLUMNS) if (hasTable(t) && has(t, c)) db.exec(`ALTER TABLE ${t} DROP COLUMN ${c}`);
  // 8. Only the fields the hub reads.
  if (hasTable("fields")) db.query(`DELETE FROM fields WHERE field NOT IN (${ALL_FIELDS.map(() => "?").join(", ")})`).run(...ALL_FIELDS);
  // 9.
  for (const [t, c, type] of ADDED_COLUMNS) if (hasTable(t) && !has(t, c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`);
  // 10.
  db.query(`DELETE FROM meta WHERE key IN (${DROPPED_META.map(() => "?").join(", ")})`).run(...DROPPED_META);
  // 11.
  db.query("UPDATE schema_version SET version = ?").run(SCHEMA_VERSION);
  return summary;
}
