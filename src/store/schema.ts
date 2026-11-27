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
// lastReconcile was the old nightly marker; the nightly backup now keeps lastBackup.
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
    // Only the unpushed ones: a pushed hub-born issue kept its L- id and got a node_id and number (step 7 renames it).
    localIssues: all<{ id: string }>("issues", "SELECT id FROM issues WHERE id LIKE 'L-%' AND node_id IS NULL").map((r) => r.id),
    conflicts: all("conflicts", "SELECT issue, field FROM conflicts"),
  };
  const summary = dropSummary(input);
  // 3.
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.query("INSERT INTO meta (key, value) VALUES ('migrationV3', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(summary));
  // 4. Each field back to its last GitHub-confirmed value.
  if (hasTable("base")) db.exec("UPDATE fields SET value = (SELECT b.value FROM base b WHERE b.issue = fields.issue AND b.field = fields.field) WHERE EXISTS (SELECT 1 FROM base b WHERE b.issue = fields.issue AND b.field = fields.field)");
  // 5. The first cycle re-reads every held issue once: it restores what was dropped, gives comments posted through the
  // hub GitHub's author, and gives every link the numbers of both ends.
  db.exec("UPDATE issues SET gh_updated_at = NULL");
  // 6. Unpushed local issues (no node id, so links name them by id), with everything of theirs, then the pending comments.
  for (const id of input.localIssues) {
    for (const t of ["fields", "comments", "history"]) if (hasTable(t)) db.query(`DELETE FROM ${t} WHERE issue = ?`).run(id);
    if (hasTable("links")) db.query("DELETE FROM links WHERE src = ? OR dst = ?").run(id, id);
    db.query("DELETE FROM issues WHERE id = ?").run(id);
  }
  run("comments", "DELETE FROM comments WHERE state = 'pending'");
  // 7. A pushed hub-born issue takes its GitHub number as its id, everywhere it is keyed by id (links use node ids).
  for (const r of all<{ id: string; number: number }>("issues", "SELECT id, number FROM issues WHERE id LIKE 'L-%' AND node_id IS NOT NULL AND number IS NOT NULL")) {
    const to = String(r.number);
    if (db.query("SELECT 1 FROM issues WHERE id = ?").get(to)) continue; // can't happen with a unique number; keep the L- id then
    for (const t of ["fields", "comments", "history", "changes", "conflicts", "base", "items", "seen"]) if (hasTable(t)) db.query(`UPDATE ${t} SET issue = ? WHERE issue = ?`).run(to, r.id);
    db.query("UPDATE issues SET id = ? WHERE id = ?").run(to, r.id);
  }
  // 8. The write path's tables and columns.
  for (const t of DROPPED_TABLES) db.exec(`DROP TABLE IF EXISTS ${t}`);
  for (const [t, c] of DROPPED_COLUMNS) if (hasTable(t) && has(t, c)) db.exec(`ALTER TABLE ${t} DROP COLUMN ${c}`);
  // 9. Only the fields the hub reads.
  if (hasTable("fields")) db.query(`DELETE FROM fields WHERE field NOT IN (${ALL_FIELDS.map(() => "?").join(", ")})`).run(...ALL_FIELDS);
  // 10.
  for (const [t, c, type] of ADDED_COLUMNS) if (hasTable(t) && !has(t, c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${type}`);
  // 11. closed_at is new: a closed issue takes its last state → CLOSED from history, else updated_at (Archive's 30 days count from it).
  if (hasTable("fields")) {
    const lastClose = hasTable("history")
      ? `(SELECT h.at FROM history h WHERE h.issue = issues.id AND h.field = 'state' AND h.new = '"CLOSED"' ORDER BY h.at DESC, h.id DESC LIMIT 1)`
      : "NULL";
    db.exec(`UPDATE issues SET closed_at = COALESCE(${lastClose}, updated_at) WHERE closed_at IS NULL
      AND EXISTS (SELECT 1 FROM fields f WHERE f.issue = issues.id AND f.field = 'state' AND f.value = '"CLOSED"')`);
  }
  // 12.
  db.query(`DELETE FROM meta WHERE key IN (${DROPPED_META.map(() => "?").join(", ")})`).run(...DROPPED_META);
  // 13.
  db.query("UPDATE schema_version SET version = ?").run(SCHEMA_VERSION);
  return summary;
}
