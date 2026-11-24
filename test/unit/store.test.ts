import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { StaleVersionError, ForbiddenError } from "../../src/shared/errors.ts";
import { ghIssue } from "../fakes/factory.ts";

function seeded(now = () => new Date("2026-11-19T10:00:00Z")) {
  const s = new Store(":memory:", { now });
  s.upsertFromGitHub(ghIssue(12, { projectFields: { Status: "Ready" } }), { asBase: true });
  return s;
}

test("edit with stale version throws StaleVersionError carrying the current issue", () => {
  const s = seeded();
  expect(s.getIssue("12")!.version).toBe(1);
  let err: unknown;
  try { s.editIssue("12", { title: "x" }, "tiago", 0); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(StaleVersionError);
  expect((err as StaleVersionError).current.version).toBe(1);
});

test("edit queues one pending change per field and writes history with the user", () => {
  const s = seeded();
  const i = s.editIssue("12", { title: "New", Status: "Done" }, "tiago", 1);
  expect(i.version).toBe(2);
  expect(i.fields.title).toBe("New");
  const ch = s.pendingChanges();
  expect(ch.map((c) => [c.issue, c.field, c.value, c.user, c.state])).toEqual([
    ["12", "title", "New", "tiago", "pending"], ["12", "Status", "Done", "tiago", "pending"]]);
  const h = s.history("12").filter((x) => x.source === "hub");
  expect(h.map((x) => [x.field, x.old, x.new, x.user])).toEqual([["title", "Issue 12", "New", "tiago"], ["Status", "Ready", "Done", "tiago"]]);
});

test("an edit that changes nothing queues nothing and keeps the version", () => {
  const s = seeded();
  expect(s.editIssue("12", { title: "Issue 12" }, "tiago", 1).version).toBe(1);
  expect(s.pendingChanges()).toEqual([]);
});

test("hub-born ids are L-1, L-2 and never reused after delete", () => {
  const s = seeded();
  expect(s.createIssue({ title: "a" }, "tiago").id).toBe("L-1");
  expect(s.createIssue({ title: "b" }, "tiago").id).toBe("L-2");
  s.deleteLocal("L-2");
  expect(s.createIssue({ title: "c" }, "tiago").id).toBe("L-3");
});

test("createIssue sets Created by to the hub user", () => {
  const s = seeded();
  const i = s.createIssue({ title: "a" }, "alex");
  expect(i.fields["Created by"]).toBe("alex");
  expect(i.author).toBe("alex");
  expect(s.pendingChanges().map((c) => c.field)).toEqual(["create"]);
  expect(i.sync.state).toBe("pending");
});

test("only the author can edit or delete a hub comment", () => {
  const s = seeded();
  const c = s.addComment("12", "hello", "tiago");
  expect(() => s.editComment(c.id, "x", "alex")).toThrow(ForbiddenError);
  expect(() => s.deleteComment(c.id, "alex")).toThrow(ForbiddenError);
  expect(s.editComment(c.id, "hi", "tiago").body).toBe("hi");
  s.deleteComment(c.id, "tiago");
  expect(s.getIssue("12")!.comments[0]!.deleted).toBe(true);
  expect(s.pendingChanges().filter((x) => x.field === "comment").map((x) => (x.value as any).op)).toEqual(["create", "edit", "delete"]);
});

test("a GitHub comment cannot be edited by a hub user", () => {
  const s = new Store(":memory:");
  s.upsertFromGitHub(ghIssue(12, { comments: [{ id: 5, nodeId: "IC_5", author: "Tiago-0liveira", body: "gh", createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z" }] }), { asBase: true });
  const c = s.getIssue("12")!.comments[0]!;
  expect(() => s.editComment(c.id, "x", "tiago")).toThrow(ForbiddenError);
});

test("GitHub-deleted comment is kept and marked deleted", () => {
  const s = new Store(":memory:");
  const cm = (id: number) => ({ id, nodeId: `IC_${id}`, author: "x", body: `c${id}`, createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z" });
  s.upsertFromGitHub(ghIssue(12, { comments: [cm(1), cm(2)] }), { asBase: true });
  const r = s.syncComments("12", [cm(1)], "hub-bot");
  expect(r.deleted).toHaveLength(1);
  const cs = s.getIssue("12")!.comments;
  expect(cs).toHaveLength(2);
  expect(cs.find((c) => c.ghId === 2)!.deleted).toBe(true);
});

test("syncState is pending while a change is queued, synced after markChanges(pushed) + setBase", () => {
  const s = seeded();
  s.editIssue("12", { Status: "Done" }, "tiago", 1);
  const i = s.getIssue("12")!;
  expect(i.sync.state).toBe("pending");
  expect(i.sync.pendingFields).toEqual(["Status"]);
  const ids = s.pendingChanges().map((c) => c.id);
  s.markChanges(ids, "pushed");
  s.setBase("12", "Status", "Done");
  s.touchMatched("12");
  const j = s.getIssue("12")!;
  expect(j.sync.state).toBe("synced");
  expect(j.sync.matchedAt).toBe("2026-11-19T10:00:00.000Z");
  expect(s.base("12", "Status")).toBe("Done");
});

test("store survives reopen: pending queue is still there", () => {
  const dir = mkdtempSync(join(tmpdir(), "hgs-store-"));
  const path = join(dir, "hub.sqlite");
  const a = new Store(path);
  a.upsertFromGitHub(ghIssue(3), { asBase: true });
  a.editIssue("3", { title: "t" }, "tiago", 1);
  a.close();
  const b = new Store(path);
  expect(b.pendingChanges().map((c) => c.field)).toEqual(["title"]);
  expect(b.getIssue("3")!.fields.title).toBe("t");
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
  expect(ids({ q: "slug" })).toEqual(["1", "2"]);
});

test("statusChangedAt moves when Status changes from the hub or from GitHub, not on other edits", () => {
  let t = new Date("2026-11-19T10:00:00Z");
  const s = new Store(":memory:", { now: () => t });
  s.upsertFromGitHub(ghIssue(12), { asBase: true });
  const first = s.getIssue("12")!.statusChangedAt;
  t = new Date("2026-11-19T11:00:00Z");
  s.editIssue("12", { title: "x" }, "tiago", 1);
  expect(s.getIssue("12")!.statusChangedAt).toBe(first);
  s.editIssue("12", { Status: "Ready" }, "tiago", 2);
  expect(s.getIssue("12")!.statusChangedAt).toBe("2026-11-19T11:00:00.000Z");
  t = new Date("2026-11-19T12:00:00Z");
  s.applyPull("12", { Status: "Done" });
  expect(s.getIssue("12")!.statusChangedAt).toBe("2026-11-19T12:00:00.000Z");
});

test("a failed change shows in sync.errors with attempts, firstFailedAt, nextTryAt and permanent", () => {
  const s = seeded();
  s.editIssue("12", { Status: "Gone" }, "tiago", 1);
  s.editIssue("12", { title: "t2" }, "tiago", 2);
  const [st, ti] = s.pendingChanges();
  s.markChanges([ti!.id], "pending", "network down", { nextTryAt: "2026-11-19T10:05:00.000Z" });
  s.markChanges([st!.id], "failed", "unknown option Gone");
  const e = s.getIssue("12")!.sync;
  expect(e.state).toBe("error");
  expect(e.errors).toEqual([
    { field: "Status", message: "unknown option Gone", attempts: 1, firstFailedAt: "2026-11-19T10:00:00.000Z", nextTryAt: null, permanent: true },
    { field: "title", message: "network down", attempts: 1, firstFailedAt: "2026-11-19T10:00:00.000Z", nextTryAt: "2026-11-19T10:05:00.000Z", permanent: false },
  ]);
  expect(s.pendingChanges().map((c) => c.id)).toEqual([ti!.id]);
});

test("conflict shows until the issue's next edit or 24 h", () => {
  let t = new Date("2026-11-19T10:00:00Z");
  const s = new Store(":memory:", { now: () => t });
  s.upsertFromGitHub(ghIssue(12), { asBase: true });
  s.recordConflicts("12", [{ field: "Status", ghValue: "Done", commentId: null }]);
  expect(s.getIssue("12")!.sync.state).toBe("conflict");
  expect(s.getIssue("12")!.sync.conflicts[0]!.ghValue).toBe("Done");
  t = new Date("2026-11-20T10:00:01Z");
  expect(s.getIssue("12")!.sync.state).toBe("synced");
  s.recordConflicts("12", [{ field: "Status", ghValue: "Done", commentId: 9 }]);
  s.editIssue("12", { title: "x" }, "tiago", 1);
  expect(s.getIssue("12")!.sync.conflicts).toEqual([]);
});

test("number lookup finds a hub-born issue once it has a GitHub number", () => {
  const s = new Store(":memory:");
  const i = s.createIssue({ title: "a" }, "tiago");
  s.setGitHubIds(i.id, { nodeId: "I_40", number: 40, itemId: "PVTI_40" });
  expect(s.getIssue("40")!.id).toBe("L-1");
  expect(s.findByNode("I_40")!.id).toBe("L-1");
});

test("links touching an issue are returned and setLinks queues one link change", () => {
  const s = new Store(":memory:");
  s.upsertFromGitHub(ghIssue(1, { links: [{ kind: "parent", from: "I_1", to: "I_2" }] }), { asBase: true });
  s.upsertFromGitHub(ghIssue(2, { links: [{ kind: "parent", from: "I_1", to: "I_2" }] }), { asBase: true });
  expect(s.getLinks("2")).toEqual([{ kind: "parent", from: "I_1", to: "I_2" }]);
  s.setLinks("2", [], "tiago");
  expect(s.getLinks("1")).toEqual([]);
  expect(s.linkBase("I_1")).toEqual([{ kind: "parent", from: "I_1", to: "I_2" }]);
  expect(s.pendingChanges().map((c) => c.field)).toEqual(["link"]);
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

test("needsYou lists an open issue after this user's push failed, and drops it after a re-edit is pushed", () => {
  const s = seeded();
  s.editIssue("12", { Status: "Gone" }, "tiago", 1);
  const [c] = s.pendingChanges();
  s.markChanges([c!.id], "failed", "unknown option Gone");
  expect(s.needsYou("tiago")).toEqual(["12"]);
  s.editIssue("12", { Status: "Done" }, "tiago", 2);
  expect(s.needsYou("tiago")).toEqual(["12"]);
  const [d] = s.pendingChanges();
  s.markChanges([d!.id], "pushed");
  expect(s.needsYou("tiago")).toEqual([]);
});
test("needsYou counts a transient error on this user's change", () => {
  const s = seeded();
  s.editIssue("12", { title: "t2" }, "tiago", 1);
  const [c] = s.pendingChanges();
  s.markChanges([c!.id], "pending", "network down", { nextTryAt: null });
  expect(s.needsYou("tiago")).toEqual(["12"]);
});
test("another user's error does not count for needsYou", () => {
  const s = seeded();
  s.editIssue("12", { Status: "Gone" }, "alex", 1);
  s.markChanges([s.pendingChanges()[0]!.id], "failed", "x");
  expect(s.needsYou("tiago")).toEqual([]);
  expect(s.needsYou("alex")).toEqual(["12"]);
});
test("needsYou counts errors of a machine token the user owns, and skips closed issues", () => {
  const s = seeded();
  s.putUser({ name: "mbp", hash: "h", role: "write", owner: "tiago" });
  s.upsertFromGitHub(ghIssue(13, { state: "CLOSED", projectFields: { Status: "Done" } }), { asBase: true });
  s.editIssue("12", { title: "a" }, "mbp", 1);
  s.editIssue("13", { title: "b" }, "tiago", 1);
  for (const c of s.pendingChanges()) s.markChanges([c.id], "failed", "x");
  expect(s.needsYou("tiago")).toEqual(["12"]);
});

test("syncComments credits a machine token's comments without rebuilding the issue per comment", () => {
  const s = seeded();
  s.putUser({ name: "mbp", hash: "h", role: "write", owner: "tiago" });
  s.claim("12", { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T10:00:00Z", host: null, terminal: null });
  const gh = [1, 2, 3].map((n) => {
    const c = s.addComment("12", `note ${n}`, "mbp");
    s.markCommentPosted(c.id, { id: 100 + n, nodeId: `IC_${n}` });
    return { id: 100 + n, nodeId: `IC_${n}`, author: "tiago", body: s.hubCommentText("mbp", "12", `note ${n}`, c.id), createdAt: "2026-11-19T10:00:00Z", updatedAt: "2026-11-19T10:00:00Z" };
  });
  expect(gh[0]!.body).toContain("via hub (mbp/claude-1)");
  s.markChanges(s.pendingChanges().map((c) => c.id), "pushed");
  let builds = 0; const get = s.getIssue.bind(s); s.getIssue = (id) => { builds++; return get(id); };
  expect(s.syncComments("12", gh, "tiago", { complete: true })).toEqual({ created: [], updated: [], deleted: [] });
  expect(builds).toBe(0);
});
test("timeline lists hub and GitHub changes oldest first, with who, source, field, from and to", () => {
  let t = Date.parse("2026-11-19T10:00:00Z");
  const s = seeded(() => new Date(t));
  t += 60_000; s.editIssue("12", { Status: "In progress" }, "tiago", 1);
  t += 60_000; s.applyPull("12", { labels: ["bug"] });
  expect(s.timeline("12")).toEqual([
    { at: "2026-11-19T10:01:00.000Z", by: "tiago", source: "hub", field: "Status", from: "Ready", to: "In progress" },
    { at: "2026-11-19T10:02:00.000Z", by: null, source: "github", field: "labels", from: [], to: ["bug"] },
  ]);
});

test("timeline leaves out the fields a hub-born issue was created with", () => {
  let t = Date.parse("2026-11-19T10:00:00Z");
  const s = seeded(() => new Date(t));
  const i = s.createIssue({ title: "a", Status: "Ready" }, "tiago");
  expect(s.timeline(i.id)).toEqual([]);
  t += 60_000; s.editIssue(i.id, { Status: "Done" }, "alex", i.version);
  expect(s.timeline(i.id).map((e) => [e.by, e.field, e.from, e.to])).toEqual([["alex", "Status", "Ready", "Done"]]);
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
  const local = s.createIssue({ title: "hub born" }, "tiago");
  s.setPrs(local.id, [{ number: 5, url: "u", title: "t", state: "OPEN" }]);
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
