import type { Database } from "bun:sqlite";

export const SCHEMA_VERSION = 2;

const DDL = `
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY, node_id TEXT UNIQUE, number INTEGER UNIQUE, repo TEXT,
  version INTEGER NOT NULL DEFAULT 1, author TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  status_changed_at TEXT, matched_at TEXT, claim TEXT, prs TEXT NOT NULL DEFAULT '[]', gone TEXT, gh_updated_at TEXT, progress TEXT,
  closed_at TEXT
);
CREATE TABLE IF NOT EXISTS items (
  issue TEXT PRIMARY KEY REFERENCES issues(id), item_id TEXT, archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fields (
  issue TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (issue, field)
);
CREATE TABLE IF NOT EXISTS base (
  issue TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (issue, field)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, issue TEXT NOT NULL, gh_id INTEGER UNIQUE, node_id TEXT,
  author TEXT NOT NULL, hub_user TEXT, via_hub INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'posted',
  deleted INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS links (kind TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL, src_number INTEGER, dst_number INTEGER, PRIMARY KEY (kind, src, dst));
CREATE TABLE IF NOT EXISTS link_base (kind TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL, PRIMARY KEY (kind, src, dst));
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, issue TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL,
  user TEXT NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, first_failed_at TEXT, next_try_at TEXT, permanent INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS conflicts (
  issue TEXT NOT NULL, field TEXT NOT NULL, gh_value TEXT NOT NULL, detected_at TEXT NOT NULL, comment_id INTEGER,
  PRIMARY KEY (issue, field)
);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, issue TEXT NOT NULL, field TEXT NOT NULL, old TEXT, new TEXT,
  user TEXT, source TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  name TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL, owner TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS seen (issue TEXT PRIMARY KEY, ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS changes_state ON changes(state);
CREATE INDEX IF NOT EXISTS comments_issue ON comments(issue);
`;

export function migrate(db: Database): void {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec(DDL);
  const row = db.query("SELECT version FROM schema_version").get() as { version: number } | null;
  if (!row) db.query("INSERT INTO schema_version (version) VALUES (?)").run(SCHEMA_VERSION);
  // Additive columns, for stores made before them (folded into the v3 DDL by the migration).
  const has = (table: string, col: string) => (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col);
  if (!has("issues", "progress")) db.exec("ALTER TABLE issues ADD COLUMN progress TEXT");
  if (!has("issues", "closed_at")) db.exec("ALTER TABLE issues ADD COLUMN closed_at TEXT");
  if (!has("links", "src_number")) db.exec("ALTER TABLE links ADD COLUMN src_number INTEGER");
  if (!has("links", "dst_number")) db.exec("ALTER TABLE links ADD COLUMN dst_number INTEGER");
  if (row && row.version < SCHEMA_VERSION) db.query("UPDATE schema_version SET version = ?").run(SCHEMA_VERSION);
}
