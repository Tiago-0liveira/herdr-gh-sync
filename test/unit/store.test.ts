import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { ghIssue } from "../fakes/factory.ts";

function seeded(now = () => new Date("2026-11-19T10:00:00Z")) {
  const s = new Store(":memory:", { now });
  s.upsertFromGitHub(ghIssue(12, { projectFields: { Status: "Ready" } }), { asBase: true });
  return s;
}

test("GitHub-deleted comment is kept and marked deleted", () => {
  const s = new Store(":memory:");
  const cm = (id: number) => ({ id, nodeId: `IC_${id}`, author: "x", body: `c${id}`, createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z" });
  s.upsertFromGitHub(ghIssue(12, { comments: [cm(1), cm(2)] }), { asBase: true });
  const r = s.syncComments("12", [cm(1)]);
  expect(r.deleted).toHaveLength(1);
  const cs = s.getIssue("12")!.comments;
  expect(cs).toHaveLength(2);
  expect(cs.find((c) => c.ghId === 2)!.deleted).toBe(true);
});

test("HubIssue has no sync", () => {
  const s = new Store(":memory:");
  s.upsertFromGitHub(ghIssue(8), { asBase: true });
  expect(Object.keys(s.getIssue("8")!)).not.toContain("sync");
});

test("store survives reopen: a pulled change is still there", () => {
  const dir = mkdtempSync(join(tmpdir(), "hgs-store-"));
  const path = join(dir, "hub.sqlite");
  const a = new Store(path);
  a.upsertFromGitHub(ghIssue(3), { asBase: true });
  a.applyPull("3", { title: "t" });
  a.close();
  const b = new Store(path);
  expect(b.getIssue("3")!.fields.title).toBe("t");
  expect(b.getIssue("3")!.version).toBe(2);
  b.close();
});

test("filter by status, assignee, label, worker and q (title/body substring, case-insensitive)", () => {
  const s = new Store(":memory:");
  s.upsertFromGitHub(ghIssue(1, { title: "Slugify helper", labels: ["bug"], assignees: ["tiago"], projectFields: { Status: "Ready", Worker: "mbp/claude-1" } }), { asBase: true });
  s.upsertFromGitHub(ghIssue(2, { body: "about SLUGS", labels: ["chore"], projectFields: { Status: "Done" } }), { asBase: true });
  s.upsertFromGitHub(ghIssue(3, { labels: ["bug"], projectFields: { Status: "Ready" } }), { asBase: true });
  const ids = (f: Parameters<Store["listIssues"]>[0]) => s.listIssues(f).map((i) => i.id);
  expect(ids({ status: "Ready" })).toEqual(["1", "3"]);
  expect(ids({ assignee: "tiago" })).toEqual(["1"]);
  expect(ids({ label: "bug", status: "Ready" })).toEqual(["1", "3"]);
  expect(ids({ worker: "mbp/claude-1" })).toEqual(["1"]);
  s.claim("3", { worker: "mbp/codex-2", owner: "tiago", since: "2026-11-19T10:00:00Z", host: null, terminal: null });
  expect(ids({ worker: "mbp/codex-2" })).toEqual(["3"]); // a claim counts, now that Worker stays GitHub's
  expect(ids({ q: "slug" })).toEqual(["1", "2"]);
});

test("statusChangedAt moves when GitHub changes Status, not on other pulled changes", () => {
  let t = new Date("2026-11-19T10:00:00Z");
  const s = new Store(":memory:", { now: () => t });
  s.upsertFromGitHub(ghIssue(12), { asBase: true });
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
  s.upsertFromGitHub(ghIssue(1, { links: [{ kind: "parent", from: "I_1", to: "I_2" }] }), { asBase: true });
  s.upsertFromGitHub(ghIssue(2, { links: [{ kind: "parent", from: "I_1", to: "I_2" }] }), { asBase: true });
  expect(s.getLinks("2")).toEqual([{ kind: "parent", from: "I_1", to: "I_2" }]);
  s.putLinks("I_2", [{ kind: "relates_to", from: "I_3", to: "I_2" }]);
  expect(s.getLinks("1")).toEqual([]);
  expect(s.getLinks("2")).toEqual([{ kind: "relates_to", from: "I_2", to: "I_3" }]);
});

function filterable() {
  const s = new Store(":memory:", { now: () => new Date("2026-11-19T10:00:00Z") });
  s.upsertFromGitHub(ghIssue(1, { labels: ["bug", "area:core"], assignees: ["ana"], projectFields: { Status: "Ready", Worker: "mbp/claude-1" } }), { asBase: true });
  s.upsertFromGitHub(ghIssue(2, { labels: ["bug"], projectFields: { Status: "Ready" } }), { asBase: true });
  s.upsertFromGitHub(ghIssue(3, { labels: [], title: "Unlabeled thing", projectFields: { Status: "Ready" } }), { asBase: true });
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

test("setPrs reports a change only when the stored list differs; openPrs lists open PRs with an id on live issues", () => {
  const s = seeded();
  s.upsertFromGitHub(ghIssue(13), { asBase: true });
  s.upsertFromGitHub(ghIssue(14), { asBase: true });
  const open = { id: "PR_a", number: 1, url: "u", title: "t", state: "OPEN" as const };
  expect(s.setPrs("12", [open, { number: 2, url: "u", title: "t", state: "OPEN" }])).toBe(true);
  expect(s.setPrs("12", [open, { number: 2, url: "u", title: "t", state: "OPEN" }])).toBe(false);
  expect(s.setPrs("12", [{ ...open, review: "APPROVED" }, { number: 2, url: "u", title: "t", state: "OPEN" }])).toBe(true);
  s.setPrs("13", [{ id: "PR_m", number: 3, url: "u", title: "t", state: "MERGED" }]);
  s.setPrs("14", [{ id: "PR_g", number: 4, url: "u", title: "t", state: "OPEN" }]);
  s.markGone("14", "deleted");
  expect(s.openPrs()).toEqual([{ issue: "12", prs: [{ ...open, review: "APPROVED" }, { number: 2, url: "u", title: "t", state: "OPEN" }] }]);
});

test("prsWithoutIds lists the node ids of live issues with an open PR saved without an id", () => {
  const s = seeded();
  s.upsertFromGitHub(ghIssue(13), { asBase: true });
  s.upsertFromGitHub(ghIssue(14), { asBase: true });
  s.setPrs("12", [{ number: 1, url: "u", title: "t", state: "OPEN" }]);
  s.setPrs("13", [{ number: 2, url: "u", title: "t", state: "MERGED" }, { id: "PR_x", number: 3, url: "u", title: "t", state: "OPEN" }]);
  s.setPrs("14", [{ number: 4, url: "u", title: "t", state: "OPEN" }]);
  s.markGone("14", "deleted");
  expect(s.prsWithoutIds()).toEqual(["I_12"]);
});

// ---------------------------------------------------------------- assignee scope (assigned-only sync, 24 Nov)

test("scope() resolves \"me\" to the hub login, and to nothing while the login is unknown", () => {
  const s = new Store(":memory:");
  expect(s.scope()).toBeNull();
  s.meta.set("assignees", "me");
  expect(s.scope()).toEqual([]);
  s.meta.set("hubLogin", "Tiago-0liveira");
  expect(s.scope()).toEqual(["Tiago-0liveira"]);
  s.meta.set("assignees", JSON.stringify(["a", "b"]));
  expect(s.scope()).toEqual(["a", "b"]);
});

test("worthReading: in scope, unknown assignees, or held and visible", () => {
  const s = new Store(":memory:");
  s.meta.set("hubLogin", "me"); s.meta.set("assignees", "me");
  s.upsertFromGitHub(ghIssue(1, { assignees: ["alex"] }), { asBase: true }); // held, hidden
  s.upsertFromGitHub(ghIssue(2, { assignees: ["me"] }), { asBase: true }); // held, visible
  s.upsertFromGitHub(ghIssue(3, { assignees: ["alex"] }), { asBase: true }); // held, claimed
  s.claim("3", { worker: "mbp/claude-1", owner: "me", since: "2026-11-24T10:00:00Z", host: null, terminal: null });
  const node = (n: number) => s.getIssue(String(n))!.nodeId!;
  expect(s.worthReading("I_new1", ["me"])).toBe(true);
  expect(s.worthReading("I_new2", ["alex"])).toBe(false);
  expect(s.worthReading("I_new3", [])).toBe(false);
  expect(s.worthReading("I_new4", null)).toBe(true);
  expect(s.worthReading(node(2), ["alex"])).toBe(true); // was mine: read once so the unassign lands
  expect(s.worthReading(node(1), ["alex"])).toBe(false); // hidden and still someone else's
  expect(s.worthReading(node(3), ["alex"])).toBe(true); // claimed stays until stop
  s.meta.set("assignees", null);
  expect(s.worthReading("I_new2", ["alex"])).toBe(true);
});
