import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { DEFAULT_STEPS, nextProgress } from "../../src/shared/agent-runs.ts";
import { ghIssue } from "../fakes/factory.ts";
const mk = () => { const s = new Store(":memory:", { now: () => new Date("2026-11-20T10:00:00Z") }); s.upsertFromGitHub(ghIssue(24, { assignees: ["Tiago-0liveira"] }), { asBase: true }); s.upsertFromGitHub(ghIssue(25, { assignees: ["alex"] }), { asBase: true }); return s; };
const P = nextProgress(DEFAULT_STEPS, null, "implement", { at: "2026-11-20T10:00:00.000Z", by: "tiago/lead-24" });

test("setProgress stores progress, bumps the version and writes history", () => {
  const s = mk(); const v = s.getIssue("24")!.version;
  const i = s.setProgress("24", P, "mbp");
  expect(i.progress).toEqual(P); expect(i.version).toBe(v + 1);
  expect(s.history("24").at(-1)).toMatchObject({ field: "progress", user: "mbp", source: "hub" });
});
test("progress never enters the push queue", () => { const s = mk(); s.setProgress("24", P, "mbp"); expect(s.queueLength()).toBe(0); });
test("steps() reads meta steps, else the defaults", () => {
  const s = mk(); expect(s.steps()).toEqual(DEFAULT_STEPS);
  s.meta.set("steps", JSON.stringify([{ id: "a", label: "A" }])); expect(s.steps()).toEqual([{ id: "a", label: "A" }]);
});
test("with no scope every issue is listed; with a scope only assigned ones", () => {
  const s = mk(); expect(s.listIssues().map((i) => i.id)).toEqual(["24", "25"]);
  s.meta.set("assignees", JSON.stringify(["Tiago-0liveira"])); expect(s.listIssues().map((i) => i.id)).toEqual(["24"]);
});
test("view marks an out-of-scope issue gone, and a claimed one stays visible", () => {
  const s = mk(); s.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  expect(s.view(s.getIssue("25")!).gone).toBe("not assigned to Tiago-0liveira");
  s.claim("25", { worker: "alex/lead-25", owner: "alex", since: "2026-11-20T10:00:00.000Z", host: null, terminal: null });
  expect(s.view(s.getIssue("25")!).gone).toBeUndefined();
  expect(s.isGone("25")).toBeNull(); // the real column is untouched
});
test("a version-1 store gains the progress column on open", () => {
  const p = join(mkdtempSync(join(tmpdir(), "hgs-v1-")), "hub.sqlite");
  const db = new Database(p); db.exec("CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (1); CREATE TABLE issues (id TEXT PRIMARY KEY, node_id TEXT UNIQUE, number INTEGER UNIQUE, repo TEXT, version INTEGER NOT NULL DEFAULT 1, author TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, status_changed_at TEXT, matched_at TEXT, claim TEXT, prs TEXT NOT NULL DEFAULT '[]', gone TEXT, gh_updated_at TEXT);"); db.close();
  const s = new Store(p);
  expect((s.db.query("PRAGMA table_info(issues)").all() as { name: string }[]).some((c) => c.name === "progress")).toBe(true);
  expect((s.db.query("SELECT version FROM schema_version").get() as { version: number }).version).toBe(2);
});
