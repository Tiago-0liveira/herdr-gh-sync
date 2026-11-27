import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { DEFAULT_STEPS, nextProgress } from "../../src/shared/agent-runs.ts";
import { putIssue } from "../fakes/factory.ts";
const mk = () => { const s = new Store(":memory:", { now: () => new Date("2026-11-20T10:00:00Z") }); putIssue(s, 24, { assignees: ["Tiago-0liveira"] }); putIssue(s, 25, { assignees: ["alex"] }); return s; };
const P = nextProgress(DEFAULT_STEPS, null, "implement", { at: "2026-11-20T10:00:00.000Z", by: "tiago/lead-24" });

test("setProgress stores progress, bumps the version and writes history", () => {
  const s = mk(); const v = s.getIssue("24")!.version;
  const i = s.setProgress("24", P, "mbp");
  expect(i.progress).toEqual(P); expect(i.version).toBe(v + 1);
  expect(s.history("24").at(-1)).toMatchObject({ field: "progress", user: "mbp", source: "hub" });
});
test("steps() reads meta steps, else the defaults", () => {
  const s = mk(); expect(s.steps()).toEqual(DEFAULT_STEPS);
  s.meta.set("steps", JSON.stringify([{ id: "a", label: "A" }])); expect(s.steps()).toEqual([{ id: "a", label: "A" }]);
});
test("a version-1 store gains the progress, closed_at and link number columns on open, at version 3", () => {
  const p = join(mkdtempSync(join(tmpdir(), "hgs-v1-")), "hub.sqlite");
  const db = new Database(p); db.exec("CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (1); CREATE TABLE issues (id TEXT PRIMARY KEY, node_id TEXT UNIQUE, number INTEGER UNIQUE, repo TEXT, version INTEGER NOT NULL DEFAULT 1, author TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, status_changed_at TEXT, matched_at TEXT, claim TEXT, prs TEXT NOT NULL DEFAULT '[]', gone TEXT, gh_updated_at TEXT); CREATE TABLE links (kind TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL, PRIMARY KEY (kind, src, dst));"); db.close();
  const s = new Store(p);
  const cols = (t: string) => (s.db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  expect(cols("issues")).toContain("progress");
  expect(cols("issues")).toContain("closed_at");
  expect(cols("links")).toEqual(expect.arrayContaining(["src_number", "dst_number"]));
  expect((s.db.query("SELECT version FROM schema_version").get() as { version: number }).version).toBe(3);
});
