import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { ghIssue, listed, putIssue } from "../fakes/factory.ts";

function seeded(now = () => new Date("2026-11-19T10:00:00Z")) {
  const s = new Store(":memory:", { now });
  putIssue(s, 12, { status: "Ready" });
  return s;
}

test("GitHub-deleted comment is kept and marked deleted", () => {
  const s = new Store(":memory:");
  const cm = (id: number) => ({ id, nodeId: `IC_${id}`, author: "x", body: `c${id}`, createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z" });
  putIssue(s, 12, { comments: [cm(1), cm(2)] });
  const r = s.syncComments("12", [cm(1)]);
  expect(r.deleted).toHaveLength(1);
  const cs = s.getIssue("12")!.comments;
  expect(cs).toHaveLength(2);
  expect(cs.find((c) => c.ghId === 2)!.deleted).toBe(true);
});

test("HubIssue has no sync", () => {
  const s = new Store(":memory:");
  putIssue(s, 8);
  expect(Object.keys(s.getIssue("8")!)).not.toContain("sync");
});

test("store survives reopen: a pulled change is still there", () => {
  const dir = mkdtempSync(join(tmpdir(), "hgs-store-"));
  const path = join(dir, "hub.sqlite");
  const a = new Store(path);
  putIssue(a, 3);
  a.applyPull("3", { title: "t" });
  a.close();
  const b = new Store(path);
  expect(b.getIssue("3")!.fields.title).toBe("t");
  expect(b.getIssue("3")!.version).toBe(2);
  b.close();
});

test("filter by status, assignee, label, worker and q (title/body substring, case-insensitive)", () => {
  const s = new Store(":memory:");
  putIssue(s, 1, { title: "Slugify helper", labels: ["bug"], assignees: ["tiago"], status: "Ready" });
  putIssue(s, 2, { body: "about SLUGS", labels: ["chore"], status: "Done" });
  putIssue(s, 3, { labels: ["bug"], status: "Ready" });
  s.claim("1", { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T10:00:00Z", host: null, terminal: null });
  const ids = (f: Parameters<Store["listIssues"]>[0]) => s.listIssues(f).map((i) => i.id);
  expect(ids({ status: "Ready" })).toEqual(["1", "3"]);
  expect(ids({ assignee: "tiago" })).toEqual(["1"]);
  expect(ids({ label: "bug", status: "Ready" })).toEqual(["1", "3"]);
  expect(ids({ worker: "mbp/claude-1" })).toEqual(["1"]);
  s.claim("3", { worker: "mbp/codex-2", owner: "tiago", since: "2026-11-19T10:00:00Z", host: null, terminal: null });
  expect(ids({ worker: "mbp/codex-2" })).toEqual(["3"]); // the worker is the claim's
  expect(ids({ q: "slug" })).toEqual(["1", "2"]);
});

test("statusChangedAt moves when GitHub changes Status, not on other pulled changes", () => {
  let t = new Date("2026-11-19T10:00:00Z");
  const s = new Store(":memory:", { now: () => t });
  putIssue(s, 12);
  const first = s.getIssue("12")!.statusChangedAt;
  t = new Date("2026-11-19T11:00:00Z");
  s.applyPull("12", { title: "x" });
  expect(s.getIssue("12")!.statusChangedAt).toBe(first);
  t = new Date("2026-11-19T12:00:00Z");
  s.applyPull("12", { Status: "Done" });
  expect(s.getIssue("12")!.statusChangedAt).toBe("2026-11-19T12:00:00.000Z");
});

test("links touching an issue are returned, and putLinks replaces them with GitHub's set", () => {
  const s = new Store(":memory:");
  putIssue(s, 1, { links: [{ kind: "parent", from: "I_1", to: "I_2" }] });
  putIssue(s, 2, { links: [{ kind: "parent", from: "I_1", to: "I_2" }] });
  expect(s.getLinks("2")).toEqual([{ kind: "parent", from: "I_1", to: "I_2" }]);
  s.putLinks("I_2", [{ kind: "relates_to", from: "I_3", to: "I_2" }]);
  expect(s.getLinks("1")).toEqual([]);
  expect(s.getLinks("2")).toEqual([{ kind: "relates_to", from: "I_2", to: "I_3" }]);
});

function filterable() {
  const s = new Store(":memory:", { now: () => new Date("2026-11-19T10:00:00Z") });
  putIssue(s, 1, { labels: ["bug", "area:core"], assignees: ["ana"], status: "Ready" });
  putIssue(s, 2, { labels: ["bug"], status: "Ready" });
  putIssue(s, 3, { labels: [], title: "Unlabeled thing", status: "Ready" });
  s.claim("1", { worker: "mbp/claude-1", owner: "ana", since: "2026-11-19T10:00:00Z", host: null, terminal: null });
  return s;
}
const ids = (l: { id: string }[]) => l.map((i) => i.id);

test("label filter with several labels returns only issues that have all of them", () => {
  expect(ids(filterable().listIssues({ label: ["bug", "area:core"] }))).toEqual(["1"]);
  expect(ids(filterable().listIssues({ label: ["bug"] }))).toEqual(["1", "2"]);
});
test("label none returns unlabeled issues; assignee none returns unassigned; worker any returns claimed", () => {
  const s = filterable();
  expect(ids(s.listIssues({ label: ["none"] }))).toEqual(["3"]);
  expect(ids(s.listIssues({ assignee: "none" }))).toEqual(["2", "3"]);
  expect(ids(s.listIssues({ worker: "any" }))).toEqual(["1"]);
});
test("filter values combine with q", () => {
  expect(ids(filterable().listIssues({ label: ["none"], q: "unlabeled" }))).toEqual(["3"]);
  expect(ids(filterable().listIssues({ label: ["bug"], q: "unlabeled" }))).toEqual([]);
});

test("syncComments takes GitHub's comments as they are, without rebuilding the issue per comment", () => {
  const s = seeded();
  const gh = [1, 2, 3].map((n) => ({ id: 100 + n, nodeId: `IC_${n}`, author: "tiago", body: `**@tiago via hub:** note ${n}\n\n<!-- hub:c${n} -->`, createdAt: "2026-11-19T10:00:00Z", updatedAt: "2026-11-19T10:00:00Z" }));
  expect(s.syncComments("12", gh, { complete: true }).created).toHaveLength(3);
  expect(s.getIssue("12")!.comments.map((c) => [c.author, c.body])).toEqual(gh.map((c) => [c.author, c.body]));
  let builds = 0; const get = s.getIssue.bind(s); s.getIssue = (id) => { builds++; return get(id); };
  expect(s.syncComments("12", gh, { complete: true })).toEqual({ created: [], updated: [], deleted: [] });
  expect(builds).toBe(0);
  const edited = [{ ...gh[0]!, body: "edited on GitHub" }, gh[1]!];
  const r = s.syncComments("12", edited, { complete: true });
  expect(r.updated.map((c) => c.body)).toEqual(["edited on GitHub"]);
  expect(r.deleted.map((c) => c.ghId)).toEqual([103]);
});
test("timeline lists hub and GitHub changes oldest first, with who, source, field, from and to", () => {
  let t = Date.parse("2026-11-19T10:00:00Z");
  const s = seeded(() => new Date(t));
  t += 60_000; s.applyPull("12", { Status: "In progress" });
  t += 60_000; s.recordHistory("12", "progress", null, "verify", "mbp", "hub");
  expect(s.timeline("12")).toEqual([
    { at: "2026-11-19T10:01:00.000Z", by: null, source: "github", field: "Status", from: "Ready", to: "In progress" },
    { at: "2026-11-19T10:02:00.000Z", by: "mbp", source: "hub", field: "progress", from: null, to: "verify" },
  ]);
});

// ---------------------------------------------------------------- read-only upsert, applyListed, purge

test("upsert new then same: created, then unchanged with the version left alone", () => {
  const s = new Store(":memory:", { now: () => new Date("2026-11-19T10:00:00Z") });
  const gh = ghIssue(5, { comments: [{ id: 1, nodeId: "IC_1", author: "x", body: "c", createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z" }] });
  const a = s.upsertFromGitHub(gh, listed(gh, { status: "Ready" }));
  expect(a.created).toBe(true);
  expect(a.comments.created).toHaveLength(1);
  expect(a.issue.fields.Status).toBe("Ready");
  const b = s.upsertFromGitHub(gh, listed(gh, { status: "Ready" }));
  expect(b.created).toBe(false);
  expect(b.changed).toBe(false);
  expect(b.issue.version).toBe(a.issue.version);
  expect(b.comments).toEqual({ created: [], updated: [], deleted: [] });
});

test("a title change writes github history with by null", () => {
  let t = new Date("2026-11-19T10:00:00Z");
  const s = new Store(":memory:", { now: () => t });
  const gh = ghIssue(5);
  s.upsertFromGitHub(gh, listed(gh));
  t = new Date("2026-11-19T11:00:00Z");
  const gh2 = { ...gh, title: "Renamed", updatedAt: "2026-11-19T10:30:00Z" };
  const r = s.upsertFromGitHub(gh2, listed(gh2));
  expect(r.changed).toBe(true);
  expect(r.issue.version).toBe(2);
  expect(s.history("5").at(-1)).toMatchObject({ field: "title", old: "Issue 5", new: "Renamed", source: "github", user: null });
  expect(s.timeline("5").at(-1)).toMatchObject({ field: "title", by: null, source: "github" });
});

test("applyListed on an unknown node returns null and inserts nothing", () => {
  const s = new Store(":memory:");
  expect(s.applyListed(listed(ghIssue(9)))).toBeNull();
  expect(s.allIssueIds()).toEqual([]);
});

test("applyListed sets Status, state and closedAt, and clears gone", () => {
  let t = new Date("2026-11-19T10:00:00Z");
  const s = new Store(":memory:", { now: () => t });
  const gh = ghIssue(5);
  s.upsertFromGitHub(gh, listed(gh));
  s.markGone("5", "left the scope");
  expect(s.getIssue("5")!.gone).toBe("left the scope");
  t = new Date("2026-11-19T11:00:00Z");
  const r = s.applyListed(listed(gh, { status: "Done", state: "CLOSED", closedAt: "2026-11-19T10:50:00Z" }))!;
  expect(r.changed).toBe(true);
  expect(r.issue.gone).toBeUndefined();
  expect(r.issue.fields.Status).toBe("Done");
  expect(r.issue.fields.state).toBe("CLOSED");
  expect(r.issue.closedAt).toBe("2026-11-19T10:50:00Z");
  expect(r.issue.statusChangedAt).toBe("2026-11-19T11:00:00.000Z");
  expect(s.applyListed(listed(gh, { status: "Done", state: "CLOSED", closedAt: "2026-11-19T10:50:00Z" }))!.changed).toBe(false);
});

test("heldRefs reports what the cycle rules need", () => {
  const s = new Store(":memory:");
  putIssue(s, 1);
  putIssue(s, 2, { state: "CLOSED", closedAt: "2026-11-19T09:00:00Z", updatedAt: "2026-11-19T09:00:00Z" });
  s.claim("1", { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T10:00:00Z", host: null, terminal: null });
  expect(s.heldRefs()).toEqual([
    { id: "1", nodeId: "I_1", state: "OPEN", closedAt: null, ghUpdatedAt: "2026-11-19T08:00:00Z", claimed: true, gone: false },
    { id: "2", nodeId: "I_2", state: "CLOSED", closedAt: "2026-11-19T09:00:00Z", ghUpdatedAt: "2026-11-19T09:00:00Z", claimed: false, gone: false },
  ]);
});

test("purge removes the issue's rows in issues, fields, comments, history and links", () => {
  const s = new Store(":memory:");
  const cm = { id: 1, nodeId: "IC_1", author: "x", body: "c", createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z" };
  putIssue(s, 1, { comments: [cm], links: [{ kind: "parent", from: "I_1", to: "I_2" }] });
  putIssue(s, 3);
  s.applyPull("1", { title: "x" });
  s.purge("1");
  const count = (sql: string) => (s.db.query(sql).get() as { k: number }).k;
  expect(s.getIssue("1")).toBeNull();
  expect(count("SELECT COUNT(*) AS k FROM issues WHERE id = '1'")).toBe(0);
  expect(count("SELECT COUNT(*) AS k FROM fields WHERE issue = '1'")).toBe(0);
  expect(count("SELECT COUNT(*) AS k FROM comments WHERE issue = '1'")).toBe(0);
  expect(count("SELECT COUNT(*) AS k FROM history WHERE issue = '1'")).toBe(0);
  expect(count("SELECT COUNT(*) AS k FROM links WHERE src = 'I_1' OR dst = 'I_1'")).toBe(0);
  expect(s.getIssue("3")).not.toBeNull();
});

test("links keep the numbers of their ends", () => {
  const s = new Store(":memory:");
  putIssue(s, 1, { links: [{ kind: "blocked_by", from: "I_1", to: "I_9", fromNumber: 1, toNumber: 9 }] });
  expect(s.getLinks("1")).toEqual([{ kind: "blocked_by", from: "I_1", to: "I_9", fromNumber: 1, toNumber: 9 }]);
});

test("listIssues returns every issue that isn't gone", () => {
  const s = new Store(":memory:");
  putIssue(s, 1, { assignees: ["alex"] });
  putIssue(s, 2, { assignees: ["Tiago-0liveira"] });
  putIssue(s, 3);
  s.markGone("3", "left the scope");
  expect(s.listIssues().map((i) => i.id)).toEqual(["1", "2"]);
});

test("purge keeps the links to held issues and drops the rest", () => {
  const s = new Store(":memory:");
  putIssue(s, 1, { links: [{ kind: "parent", from: "I_1", to: "I_2", fromNumber: 1, toNumber: 2 }] });
  putIssue(s, 2, { links: [{ kind: "parent", from: "I_1", to: "I_2", fromNumber: 1, toNumber: 2 }, { kind: "blocked_by", from: "I_2", to: "I_9", fromNumber: 2, toNumber: 9 }] });
  s.purge("2");
  expect(s.getIssue("2")).toBeNull();
  expect(s.getLinks("1")).toEqual([{ kind: "parent", from: "I_1", to: "I_2", fromNumber: 1, toNumber: 2 }]);
  expect((s.db.query("SELECT COUNT(*) AS k FROM links WHERE src = 'I_2' AND dst = 'I_9'").get() as { k: number }).k).toBe(0);
});
