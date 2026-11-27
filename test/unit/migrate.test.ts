import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { putIssue } from "../fakes/factory.ts";

const V2 = readFileSync(join(import.meta.dir, "../fixtures/store/v2.sql"), "utf8");
const T = "2026-11-20T10:00:00Z";
const CLOSED_60 = "2026-09-21T10:00:00Z";
const tmp = () => join(mkdtempSync(join(tmpdir(), "hgs-migrate-")), "hub.sqlite");

/** A v2 store holding unpushed work: see the brief's v2 → v3 row. version 1 drops `progress` too. */
function oldStore(version: 1 | 2): string {
  const path = tmp();
  const db = new Database(path, { create: true });
  db.exec(V2);
  const issue = db.query(`INSERT INTO issues (id, node_id, number, repo, author, created_at, updated_at, gh_updated_at, prs)
    VALUES (?, ?, ?, 'o/r', 'tiago', ?, ?, ?, ?)`);
  issue.run("8", "I_8", 8, T, T, T, JSON.stringify([{ number: 40, url: "u" }]));
  issue.run("9", "I_9", 9, T, T, T, "[]");
  issue.run("12", "I_12", 12, T, T, T, "[]");
  issue.run("L-2", null, null, T, T, null, "[]");
  // Hub-born and already pushed: the old setGitHubIds kept the L- id and set node_id and number.
  issue.run("L-9", "I_pushed", 90, T, T, T, "[]");
  db.query("UPDATE issues SET claim = ?, progress = ? WHERE id = 'L-9'").run(
    JSON.stringify({ worker: "w1", owner: "tiago", since: T, host: null, terminal: null }),
    JSON.stringify({ step: "plan", label: "Plan", index: 1, total: 4, round: 1, at: T, by: "w1" }));
  // Closed before v3 (which added closed_at): one closed 60 days before T, one closed recently.
  issue.run("20", "I_20", 20, T, "2026-11-01T00:00:00Z", T, "[]");
  issue.run("21", "I_21", 21, T, "2026-11-18T00:00:00Z", T, "[]");
  const field = db.query("INSERT INTO fields (issue, field, value) VALUES (?, ?, ?)");
  field.run("8", "Status", JSON.stringify("In review"));
  field.run("8", "Priority", JSON.stringify("P1"));
  field.run("8", "title", JSON.stringify("Eight"));
  field.run("L-2", "title", JSON.stringify("Local"));
  field.run("L-2", "Status", JSON.stringify("Ready"));
  field.run("L-9", "title", JSON.stringify("Pushed"));
  field.run("20", "state", JSON.stringify("CLOSED"));
  field.run("21", "state", JSON.stringify("CLOSED"));
  db.query("INSERT INTO base (issue, field, value) VALUES ('8', 'Status', ?)").run(JSON.stringify("Ready"));
  const change = db.query("INSERT INTO changes (issue, field, value, user, at, state) VALUES (?, ?, ?, 'tiago', ?, ?)");
  change.run("8", "Status", JSON.stringify("In review"), T, "pending");
  change.run("8", "Priority", JSON.stringify("P1"), T, "failed");
  change.run("L-2", "create", "{}", T, "pending");
  change.run("12", "title", JSON.stringify("old"), T, "done");
  const comment = db.query(`INSERT INTO comments (issue, gh_id, author, hub_user, via_hub, state, body, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  comment.run("8", null, "tiago-hub", "tiago", 1, "pending", "unsent", T, T);
  comment.run("8", 555, "tiago-hub", "tiago", 1, "posted", "**@tiago via hub:** sent", T, T);
  comment.run("9", 556, "tiago-hub", "tiago", 1, "posted", "also sent", T, T);
  comment.run("L-2", null, "tiago-hub", "tiago", 1, "pending", "local unsent", T, T);
  comment.run("L-9", 557, "Tiago-0liveira", null, 0, "posted", "on the pushed one", T, T);
  db.query("INSERT INTO history (issue, field, old, new, user, source, at) VALUES (?, 'title', 'null', '\"x\"', 'tiago', 'hub', ?)").run("L-2", T);
  db.query("INSERT INTO history (issue, field, old, new, user, source, at) VALUES (?, 'title', 'null', '\"x\"', null, 'github', ?)").run("8", T);
  db.query("INSERT INTO history (issue, field, old, new, user, source, at) VALUES ('L-9', 'title', 'null', '\"Pushed\"', 'tiago', 'hub', ?)").run(T);
  const state = db.query("INSERT INTO history (issue, field, old, new, user, source, at) VALUES ('20', 'state', ?, ?, null, 'github', ?)");
  state.run(JSON.stringify("OPEN"), JSON.stringify("CLOSED"), "2026-09-01T00:00:00Z");
  state.run(JSON.stringify("CLOSED"), JSON.stringify("OPEN"), "2026-09-10T00:00:00Z");
  state.run(JSON.stringify("OPEN"), JSON.stringify("CLOSED"), CLOSED_60);
  db.query("INSERT INTO conflicts (issue, field, gh_value, detected_at) VALUES ('12', 'Status', '\"Done\"', ?)").run(T);
  db.exec("INSERT INTO links (kind, src, dst) VALUES ('parent', 'I_8', 'I_12'), ('relates_to', 'I_9', 'L-2'), ('blocked_by', 'I_pushed', 'I_8')");
  db.exec("INSERT INTO link_base (kind, src, dst) VALUES ('parent', 'I_8', 'I_12')");
  db.query("INSERT INTO seen (issue, ts) VALUES ('8', ?)").run(T);
  db.exec("INSERT INTO items (issue, item_id) VALUES ('8', 'PVTI_8')");
  const meta = db.query("INSERT INTO meta (key, value) VALUES (?, ?)");
  for (const k of ["lastItemsPull", "lastSearchPull", "lastReconcile", "prsWithoutIdsMissed", "nextLocalId", "assignees", "milestones"]) meta.run(k, "x");
  meta.run("hubLogin", "tiago-hub");
  if (version === 1) {
    db.exec("ALTER TABLE issues DROP COLUMN progress");
    db.exec("UPDATE schema_version SET version = 1");
  }
  db.close();
  return path;
}

const cols = (s: Store, t: string) => (s.db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
const tables = (s: Store) => (s.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
const count = (s: Store, sql: string, ...a: string[]) => (s.db.query(sql).get(...a) as { n: number }).n;

function expectMigrated(s: Store) {
  expect(s.migration!.counts).toEqual({ changes: 3, comments: 2, localIssues: 1, conflicts: 1 });
  expect((s.db.query("SELECT version FROM schema_version").get() as { version: number }).version).toBe(3);
  const ts = tables(s);
  for (const t of ["changes", "conflicts", "base", "link_base", "seen", "items"]) expect(ts).not.toContain(t);
  // links kept
  expect(count(s, "SELECT count(*) AS n FROM links WHERE src = 'I_8'")).toBe(1);
  expect(cols(s, "links")).toEqual(expect.arrayContaining(["src_number", "dst_number"]));
  const ic = cols(s, "issues");
  expect(ic).not.toContain("prs");
  expect(ic).not.toContain("matched_at");
  expect(ic).toEqual(expect.arrayContaining(["needs_you_at", "needs_you_by", "needs_you_host", "needs_you_terminal", "closed_at"]));
  const cc = cols(s, "comments");
  for (const c of ["hub_user", "via_hub", "state"]) expect(cc).not.toContain(c);
  expect(cc).toEqual(expect.arrayContaining(["local", "kind", "options"]));
  expect(s.getIssue("8")!.fields.Status).toBe("Ready");
  expect(count(s, "SELECT count(*) AS n FROM fields WHERE field = 'Priority'")).toBe(0);
  expect(s.getIssue("L-2")).toBeNull();
  for (const t of ["fields", "comments", "history"]) expect(count(s, `SELECT count(*) AS n FROM ${t} WHERE issue = 'L-2'`)).toBe(0);
  expect(count(s, "SELECT count(*) AS n FROM links WHERE src = 'L-2' OR dst = 'L-2'")).toBe(0);
  expect(s.getIssue("8")!.comments.find((c) => c.ghId === 555)!.body).toBe("**@tiago via hub:** sent");
  expect(s.getIssue("8")!.comments).toHaveLength(1);
  const ghUpdated = (id: string) => (s.db.query("SELECT gh_updated_at FROM issues WHERE id = ?").get(id) as { gh_updated_at: string | null }).gh_updated_at;
  expect(ghUpdated("8")).toBeNull();
  expect(ghUpdated("9")).toBeNull(); // holds a via-hub comment, so the first cycle re-reads its author
  expect(ghUpdated("12")).toBeNull();
  // Every held issue is re-read once, so each link gets the numbers of both ends.
  expect(count(s, "SELECT count(*) AS n FROM issues WHERE gh_updated_at IS NOT NULL")).toBe(0);
  expect(JSON.parse(s.meta.get("migrationV3")!)).toEqual(s.migration);
  for (const k of ["lastItemsPull", "assignees", "nextLocalId"]) expect(s.meta.get(k)).toBeNull();
  expect(s.meta.get("hubLogin")).toBe("tiago-hub");
}

test("sqlite is new enough for DROP COLUMN", () => {
  const v = (new Database(":memory:").query("select sqlite_version() AS v").get() as { v: string }).v;
  console.log(`sqlite_version ${v}`);
  const [a, b] = v.split(".").map(Number);
  expect(a! > 3 || (a === 3 && b! >= 35)).toBe(true);
});

test("v2 → v3", () => {
  const s = new Store(oldStore(2));
  expectMigrated(s);
  expect(s.migration!.ids).toEqual({ changes: [1, 2, 3], comments: [1, 4], localIssues: ["L-2"], conflicts: ["12/Status"] });
});

test("v1 → v3", () => {
  const s = new Store(oldStore(1));
  expectMigrated(s);
  expect(cols(s, "issues")).toContain("progress");
});

test("idempotent", () => {
  const path = oldStore(2);
  const a = new Store(path);
  const counts = () => Object.fromEntries(tables(a).map((t) => [t, count(a, `SELECT count(*) AS n FROM ${t}`)]));
  const before = counts();
  a.close();
  const b = new Store(path);
  expect(b.migration).toBeNull();
  expect(Object.fromEntries(tables(b).map((t) => [t, count(b, `SELECT count(*) AS n FROM ${t}`)]))).toEqual(before);
});

test("fresh store", () => {
  const s = new Store(":memory:");
  expect((s.db.query("SELECT version FROM schema_version").get() as { version: number }).version).toBe(3);
  expect(s.migration).toBeNull();
  putIssue(s, 5, { comments: [{ id: 1, nodeId: "IC_1", author: "x", body: "c", createdAt: T, updatedAt: T }] });
  const i = s.getIssue("5")!;
  expect(i.needsYou).toBeNull();
  expect(i.comments).toHaveLength(1);
  expect(i.comments[0]).toMatchObject({ local: false, kind: null, options: null });
});

test("a comment posted through the hub takes GitHub's author", () => {
  const s = new Store(oldStore(2));
  const c = s.getIssue("8")!.comments.find((x) => x.ghId === 555)!;
  expect(c.author).toBe("tiago-hub");
  const r = s.syncComments("8", [{ id: 555, nodeId: "IC_555", author: "Tiago-0liveira", body: c.body, createdAt: T, updatedAt: T }]);
  expect(r.updated).toHaveLength(1);
  expect(s.getIssue("8")!.comments.find((x) => x.ghId === 555)!.author).toBe("Tiago-0liveira");
});

test("backup before", () => {
  const v2 = oldStore(2);
  const dest = join(v2, "..", "pre-v3.sqlite");
  expect(Store.backupBefore(v2, dest)).toBe(true);
  expect(existsSync(dest)).toBe(true);
  const b = new Database(dest, { readonly: true });
  expect((b.query("SELECT version FROM schema_version").get() as { version: number }).version).toBe(2);
  b.close();
  expect(Store.backupBefore(v2, dest)).toBe(false);
  const v3 = tmp();
  new Store(v3).close();
  expect(Store.backupBefore(v3, join(v3, "..", "b.sqlite"))).toBe(false);
  expect(Store.backupBefore(join(v3, "..", "missing.sqlite"), join(v3, "..", "c.sqlite"))).toBe(false);
});

test("a pushed L- issue is kept under its GitHub number; an unpushed one is dropped", () => {
  const s = new Store(oldStore(2));
  const i = s.getIssue("90")!;
  expect(i).not.toBeNull();
  expect(i.id).toBe("90");
  expect(i.nodeId).toBe("I_pushed");
  expect(i.fields.title).toBe("Pushed");
  expect(i.claim).toMatchObject({ worker: "w1", owner: "tiago" });
  expect(i.progress).toMatchObject({ step: "plan", index: 1 });
  expect(i.comments.map((c) => c.ghId)).toEqual([557]);
  expect(i.links).toEqual([expect.objectContaining({ kind: "blocked_by", from: "I_pushed", to: "I_8" })]);
  expect(s.history("90").map((h) => h.field)).toEqual(["title"]);
  for (const t of ["issues", "fields", "comments", "history"]) expect(count(s, `SELECT count(*) AS n FROM ${t} WHERE ${t === "issues" ? "id" : "issue"} = 'L-9'`)).toBe(0);
  expect(s.getIssue("L-2")).toBeNull();
  expect(s.migration!.ids.localIssues).toEqual(["L-2"]);
});

test("closed issues get closed_at: the last state → CLOSED in history, else updated_at", () => {
  const s = new Store(oldStore(2));
  expect(s.getIssue("20")!.closedAt).toBe(CLOSED_60);
  expect(s.getIssue("21")!.closedAt).toBe("2026-11-18T00:00:00Z");
  expect(s.getIssue("8")!.closedAt).toBeNull();
});

test("backup before: a WAL store without its -wal and -shm files", () => {
  const v2 = oldStore(2);
  const db = new Database(v2);
  db.exec("PRAGMA journal_mode = WAL;");
  db.close();
  for (const x of ["-wal", "-shm"]) rmSync(v2 + x, { force: true });
  const dest = join(v2, "..", "pre-v3.sqlite");
  expect(Store.backupBefore(v2, dest)).toBe(true);
  const b = new Database(dest, { readonly: true });
  expect((b.query("SELECT version FROM schema_version").get() as { version: number }).version).toBe(2);
  b.close();
});

test("backup before: a stale .tmp from a crashed copy is replaced, and only a complete copy takes the final name", () => {
  const v2 = oldStore(2);
  const dest = join(v2, "..", "pre-v3.sqlite");
  writeFileSync(dest + ".tmp", "half a copy");
  expect(Store.backupBefore(v2, dest)).toBe(true);
  expect(existsSync(dest + ".tmp")).toBe(false);
  const b = new Database(dest, { readonly: true });
  expect((b.query("SELECT count(*) AS n FROM issues").get() as { n: number }).n).toBeGreaterThan(0);
  b.close();
  // A copy that fails leaves no final file behind, so the next start tries again.
  const bad = join(v2, "..", "nodir", "x.sqlite");
  expect(() => Store.backupBefore(v2, bad)).toThrow();
  expect(existsSync(bad)).toBe(false);
});
