import { expect, test } from "bun:test";
import { createModel, EVENTS_HANDLED } from "../../mod/lib/model.js";
import { META, hubIssue } from "./fixtures.js";
import { BOARD_SORT } from "../../mod/lib/sort.js";

const T0 = Date.parse("2026-11-19T12:00:00Z");
function model(issues, me = "tiago") {
  let now = T0;
  const m = createModel({ me, now: () => now });
  m.applySnapshot(issues, META);
  return { m, advance: (ms) => { now += ms; } };
}
const ev = (seq, type, issue, by) => ({ seq, type, data: { issue, by } });
const claim = (worker) => ({ worker, owner: "tiago", since: "2026-11-19T11:00:00Z", host: null, terminal: null });

test("EVENTS_HANDLED lists the issue, comment, Needs you, note, sync and hub state events", () => {
  expect(EVENTS_HANDLED.sort()).toEqual(["comment.created", "comment.deleted", "comment.updated", "cycle", "issue.created", "issue.updated", "needs_you", "note", "sync.state", "hub.state"].sort());
});

test("a needs_you event moves the issue into Needs you; clearing it moves it back", () => {
  const { m } = model([hubIssue(1, { fields: { Status: "Ready" } })]);
  m.applyEvent(ev(1, "needs_you", hubIssue(1, { version: 2, fields: { Status: "Ready" }, needsYou: { at: "2026-11-19T11:00:00Z", by: "mbp", host: null, terminal: null } }), "mbp"));
  expect(m.sections({})[0]).toMatchObject({ key: "Needs you", count: 1 });
  m.applyEvent(ev(2, "needs_you", hubIssue(1, { version: 3, fields: { Status: "Ready" } }), "tiago"));
  expect(m.sections({})[0].count).toBe(0);
  expect(m.sections({}).find((x) => x.key === "Ready").count).toBe(1);
});

test("sections: Needs you, the board's Status order, Archive; empty ones included", () => {
  const { m } = model([hubIssue(1, { fields: { Status: "Ready" } }), hubIssue(2), hubIssue(3, { fields: { Status: "Ready" } })]);
  const s = m.sections({});
  expect(s.map((x) => x.status)).toEqual(["Needs you", "Backlog", "Ready", "In progress", "In review", "Done", "Archive"]);
  expect(s.map((x) => x.count)).toEqual([0, 1, 2, 0, 0, 0, 0]);
  expect(s[2].issues.map((i) => i.id)).toEqual(["1", "3"]);
  expect(s[5].color).toBe("ORANGE");
});

test("an issue with no Status, or one the board doesn't list, sits in the first option", () => {
  const { m } = model([hubIssue(1, { fields: { Status: null } }), hubIssue(2, { fields: { Status: "Shipped" } })]);
  const s = m.sections({});
  expect(s.find((x) => x.status === "Backlog").issues.map((i) => i.id)).toEqual(["1", "2"]);
  expect(s.some((x) => x.status === null)).toBe(false);
});

test("sections put a blocked issue in Needs you only, not also in its Status", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");
  const { m } = model([hubIssue(7), hubIssue(8)]);
  const s = m.sections({}, BOARD_SORT, { blocked: new Set(["7"]), now });
  expect(s[0]).toMatchObject({ key: "Needs you", count: 1 });
  expect(s[0].issues.map((i) => i.id)).toEqual(["7"]);
  expect(s.find((x) => x.key === "Backlog").issues.map((i) => i.id)).toEqual(["8"]);
});

test("Done holds today's only, newest first; the rest are in Archive, newest first", () => {
  const now = new Date(2026, 10, 27, 10, 0).getTime();
  const at = (d, h) => new Date(2026, 10, d, h).toISOString();
  const done = (n, when) => hubIssue(n, { fields: { Status: "Done" }, statusChangedAt: when });
  const { m } = model([done(1, at(27, 8)), done(2, at(27, 9)), done(3, at(25, 9)), done(4, at(26, 9)), done(5, null)]);
  const s = m.sections({}, BOARD_SORT, { now });
  expect(s.find((x) => x.key === "Done").issues.map((i) => i.id)).toEqual(["2", "1"]);
  expect(s.find((x) => x.key === "Archive").issues.map((i) => i.id)).toEqual(["4", "3", "5"]);
});

test("Needs you lists the longest waiting first", () => {
  const flag = (at) => ({ at, by: "mbp", host: null, terminal: null });
  const { m } = model([hubIssue(1, { needsYou: flag("2026-11-19T11:00:00Z") }), hubIssue(2, { needsYou: flag("2026-11-19T10:00:00Z") })]);
  expect(m.sections({})[0].issues.map((i) => i.id)).toEqual(["2", "1"]);
});

test("an issue.updated that says gone drops the issue", () => {
  const i = hubIssue(1);
  const { m } = model([i]);
  m.applyEvent({ type: "issue.updated", data: { issue: { ...i, gone: "older than 30 days" } } });
  expect(m.issue(i.id)).toBeNull();
});

test("an issue.updated from someone else marks it fresh; my own does not", () => {
  const { m } = model([hubIssue(1), hubIssue(2)]);
  expect(m.applyEvent(ev(5, "issue.updated", hubIssue(1, { version: 2 }), "alex"))).toEqual({ changedIds: ["1"] });
  m.applyEvent(ev(6, "issue.updated", hubIssue(2, { version: 2 }), "tiago"));
  expect(m.isFresh("1")).toBe(true);
  expect(m.isFresh("2")).toBe(false);
  expect(m.seq).toBe(6);
  m.applyEvent(ev(7, "issue.updated", hubIssue(2, { version: 3 }), null)); // a pull from GitHub
  expect(m.isFresh("2")).toBe(true);
});

test("fresh clears on clearFresh and expires at the tick after 60 s", () => {
  const { m, advance } = model([hubIssue(1), hubIssue(2)]);
  m.applyEvent(ev(1, "issue.updated", hubIssue(1, { version: 2 }), "alex"));
  m.applyEvent(ev(2, "issue.updated", hubIssue(2, { version: 2 }), "alex"));
  m.clearFresh("2");
  expect(m.isFresh("2")).toBe(false);
  advance(59_000); m.tick();
  expect(m.isFresh("1")).toBe(true);
  advance(2_000); m.tick();
  expect(m.isFresh("1")).toBe(false);
});

test("a status move updates both sections' counts", () => {
  const { m } = model([hubIssue(1), hubIssue(2)]);
  m.applyEvent(ev(1, "issue.updated", hubIssue(1, { version: 2, fields: { Status: "In progress" } }), "alex"));
  expect(m.sections({}).map((x) => x.count)).toEqual([0, 1, 0, 1, 0, 0, 0]);
});

test("issue.created adds it; a gone issue leaves the board; events don't go backwards", () => {
  const { m } = model([hubIssue(1)]);
  m.applyEvent(ev(3, "issue.created", hubIssue("L-1", { number: null }), "alex"));
  expect(m.issue("L-1")).toBeTruthy();
  m.applyEvent(ev(4, "issue.updated", hubIssue(1, { gone: "deleted on GitHub" }), null));
  expect(m.issue("1")).toBeNull();
  expect(m.applyEvent(ev(2, "issue.updated", hubIssue("L-1", { number: null, version: 9 }), "alex"))).toEqual({ changedIds: [] });
  expect(m.issue("L-1").version).toBe(1);
});

test("cycle and sync.state events replace the sync status", () => {
  const { m } = model([]);
  m.applyEvent({ seq: 1, type: "cycle", data: { queueLength: 4 } });
  expect(m.sync.queueLength).toBe(4);
  m.applyEvent({ seq: 2, type: "sync.state", data: { queueLength: 0, paused: null } });
  expect(m.sync.queueLength).toBe(0);
});

test("unreachable keeps the last snapshot; signedOut clears it", () => {
  const { m } = model([hubIssue(1)]);
  m.connection("reconnecting");
  m.connection("unreachable");
  expect(m.state).toBe("unreachable");
  expect(m.hasSnapshot).toBe(true);
  expect(m.sections({})[1].count).toBe(1);
  m.connection("signedOut");
  expect(m.hasSnapshot).toBe(false);
  expect(m.sections({}).every((s) => s.count === 0)).toBe(true);
});

test("with no snapshot yet, unreachable has nothing to show", () => {
  const m = createModel({ me: "tiago" });
  m.connection("unreachable");
  expect(m.hasSnapshot).toBe(false);
});

test("filters combine: label bug + worker any + q 'slug'", () => {
  const { m } = model([
    hubIssue(1, { fields: { title: "Fix the slug parser", labels: ["bug"] }, claim: claim("mbp/claude-1") }),
    hubIssue(2, { fields: { title: "Slug docs", labels: ["chore"] }, claim: claim("mbp/claude-2") }),
    hubIssue(3, { fields: { title: "Other", body: "mentions SLUG here", labels: ["bug"] }, claim: claim("vps/codex") }),
    hubIssue(4, { fields: { title: "slug, unclaimed", labels: ["bug"] } }),
  ]);
  const ids = m.sections({ label: "bug", worker: "any", q: "slug" }).flatMap((s) => s.issues.map((i) => i.id));
  expect(ids).toEqual(["1", "3"]);
});

test("matches: assignee, unassigned, exact worker, and q over the id", () => {
  const { m } = model([]);
  const a = hubIssue(108, { fields: { assignees: ["alex"] }, claim: claim("mbp/claude-1") }), b = hubIssue("L-3", { number: null });
  expect(m.matches(a, { assignee: "alex" })).toBe(true);
  expect(m.matches(a, { assignee: "none" })).toBe(false);
  expect(m.matches(b, { assignee: "none" })).toBe(true);
  expect(m.matches(a, { worker: "mbp/claude-1" })).toBe(true);
  expect(m.matches(a, { worker: "mbp/claude-2" })).toBe(false);
  expect(m.matches(a, { q: "#108" })).toBe(true);
  expect(m.matches(b, { q: "l-3" })).toBe(true);
  expect(m.matches(a, {})).toBe(true);
});

test("an L-3 that gets number 125 keeps its place", () => {
  const { m } = model([hubIssue(1), hubIssue("L-3", { number: null }), hubIssue(2)]);
  const before = m.sections({})[1].issues.map((i) => i.id);
  m.applyEvent(ev(1, "issue.updated", hubIssue("L-3", { number: 125, version: 2 }), null));
  const after = m.sections({})[1].issues;
  expect(after.map((i) => i.id)).toEqual(before);
  expect(after[1].number).toBe(125);
});

test("myClaims returns my claims, newest first", () => {
  const claim = (owner, since, worker) => ({ worker, owner, since, host: "mbp", terminal: "t1" });
  const { m } = model([
    hubIssue(1, { claim: claim("tiago", "2026-11-19T11:00:00Z", "mbp/claude-1") }),
    hubIssue(2, { claim: claim("alex", "2026-11-19T11:30:00Z", "vps/codex") }),
    hubIssue(3, { claim: claim("tiago", "2026-11-19T11:45:00Z", "mbp/claude-2") }),
  ]);
  expect(m.myClaims().map((i) => i.id)).toEqual(["3", "1"]);
});

test("grouping and filtering 500 issues takes under 20 ms", () => {
  const statuses = ["Backlog", "Ready", "In progress", "In review", "Done"];
  const issues = Array.from({ length: 500 }, (_, i) => hubIssue(i + 1, { fields: { title: `Issue ${i} about slugs and things`, Status: statuses[i % 5], labels: i % 3 ? ["bug"] : ["chore"], Worker: i % 7 ? null : "mbp/x" } }));
  const { m } = model(issues);
  m.sections({}); // warm up
  const t = performance.now();
  m.sections({});
  m.sections({ label: "bug", q: "slug", worker: "any" });
  expect(performance.now() - t).toBeLessThan(20);
});

test("who I am can be set after the first /meta", () => {
  const m = createModel({});
  m.applySnapshot([hubIssue(1), hubIssue(2, { claim: { worker: "mbp/a", owner: "tiago", since: "2026-11-19T11:00:00Z", host: null, terminal: null } })], META);
  m.setMe(META.me);
  m.applyEvent(ev(1, "issue.updated", hubIssue(1, { version: 2 }), "tiago"));
  expect(m.isFresh("1")).toBe(false);
  expect(m.myClaims().map((i) => i.id)).toEqual(["2"]);
});

test("parent, children and sub-issue progress come from parent links", () => {
  const link = { kind: "parent", from: "I_1", to: "I_2" }, link2 = { kind: "parent", from: "I_1", to: "I_3" };
  const { m } = model([
    hubIssue(1, { links: [link, link2, { kind: "blocked_by", from: "I_4", to: "I_1" }] }), // the hub lists a link on both ends
    hubIssue(2, { links: [link], fields: { Status: "Done" } }),
    hubIssue(3, { links: [link2], fields: { state: "OPEN" } }),
    hubIssue(4, { links: [{ kind: "blocked_by", from: "I_4", to: "I_1" }] }),
  ]);
  expect(m.children(m.issue("1")).map((i) => i.id)).toEqual(["2", "3"]);
  expect(m.progress(m.issue("1"))).toEqual({ done: 1, total: 2 });
  expect(m.progress(m.issue("2"))).toBeNull();
  expect(m.parent(m.issue("2")).id).toBe("1");
  expect(m.parent(m.issue("4"))).toBeNull();
  expect(m.linksOf(m.issue("4"))).toEqual([{ kind: "blocked_by", label: "Blocked by", issue: m.issue("1") }]);
  expect(m.linksOf(m.issue("1"))).toEqual([{ kind: "blocks", label: "Blocks", issue: m.issue("4") }]);
});

test("an out-of-scope link end renders as #n; one with no number is skipped", () => {
  const { m } = model([
    hubIssue(12, { links: [{ kind: "blocked_by", from: "I_12", to: "I_41", fromNumber: 12, toNumber: 41 }, { kind: "relates_to", from: "I_77", to: "I_12" }] }),
  ]);
  expect(m.linksOf(m.issue("12"))).toEqual([{ kind: "blocked_by", label: "Blocked by", issue: null, ref: "#41" }]);
  const { m: m2 } = model([hubIssue(12, { links: [{ kind: "blocked_by", from: "I_9", to: "I_12", fromNumber: 9, toNumber: 12 }] })]);
  expect(m2.linksOf(m2.issue("12"))).toEqual([{ kind: "blocks", label: "Blocks", issue: null, ref: "#9" }]);
});

test("subIssueRows: held children as { issue }, out-of-scope ones as { issue: null, ref }; progress counts held ones only", () => {
  const held = { kind: "parent", from: "I_12", to: "I_13", fromNumber: 12, toNumber: 13 };
  const away = { kind: "parent", from: "I_12", to: "I_43", fromNumber: 12, toNumber: 43 };
  const { m } = model([hubIssue(12, { links: [held, away] }), hubIssue(13, { links: [held], fields: { Status: "Done" } })]);
  const rows = m.subIssueRows(m.issue("12"));
  expect(rows).toContainEqual({ issue: null, ref: "#43" });
  expect(rows).toEqual([{ issue: m.issue("13") }, { issue: null, ref: "#43" }]);
  expect(m.progress(m.issue("12"))).toEqual({ done: 1, total: 1 });
  expect(m.subIssueRows(m.issue("13"))).toEqual([]);
});

test("parent and progress for every row of a 500-issue board take under 20 ms", () => {
  const issues = Array.from({ length: 500 }, (_, i) => {
    const n = i + 1, parent = n > 50 ? ((n % 50) + 1) : null;
    const links = parent ? [{ kind: "parent", from: `I_${parent}`, to: `I_${n}` }] : [];
    return hubIssue(n, { links });
  });
  for (const i of issues) for (const l of i.links) issues[Number(l.from.slice(2)) - 1].links.push(l);
  const { m } = model(issues);
  const t = performance.now();
  for (const i of m.all()) { m.parent(i); m.progress(i); }
  expect(performance.now() - t).toBeLessThan(20);
});

import { parseSort } from "../../mod/lib/sort.js";

test("sections honour sort; Done keeps newest first", () => {
  const today = (h) => new Date(new Date(T0).setHours(h, 0, 0, 0)).toISOString();
  const { m } = model([
    hubIssue(1, { fields: { title: "b" } }), hubIssue(2, { fields: { title: "a" } }), hubIssue(3, { fields: { title: "c" } }),
    hubIssue(4, { fields: { Status: "Done", title: "b" }, statusChangedAt: today(2) }), hubIssue(5, { fields: { Status: "Done", title: "a" }, statusChangedAt: today(1) }),
  ]);
  const s = m.sections({}, parseSort("title:asc"));
  expect(s[1].issues.map((i) => i.id)).toEqual(["2", "1", "3"]);
  expect(s[5].issues.map((i) => i.id)).toEqual(["4", "5"]);
  expect(m.sections({})[1].issues.map((i) => i.id)).toEqual(["1", "2", "3"]);
});

test("a live title change re-sorts", () => {
  const { m } = model([hubIssue(1, { fields: { title: "b" } }), hubIssue(2, { fields: { title: "c" } })]);
  m.applyEvent(ev(1, "issue.updated", hubIssue(2, { fields: { title: "a" } }), "alex"));
  expect(m.sections({}, parseSort("title:asc"))[1].issues.map((i) => i.id)).toEqual(["2", "1"]);
});

test("sections sort by local: files, then ahead, an issue without a branch last", async () => {
  const { parseSort } = await import("../../mod/lib/sort.js");
  const st = { fields: { Status: "Ready" } };
  const { m } = model([hubIssue(1, st), hubIssue(2, st), hubIssue(3, st), hubIssue(4, st)]);
  const loc = { 1: { files: 3, ahead: 1 }, 2: { files: 3, ahead: 4 }, 3: null, 4: { files: 0, ahead: 2 } };
  const ready = m.sections({}, parseSort("local:desc"), { local: (i) => loc[i.id] }).find((s) => s.status === "Ready");
  expect(ready.issues.map((i) => i.id)).toEqual(["2", "1", "4", "3"]);
});

test("events that arrive while a snapshot loads survive it: newer ones re-apply, older bodies don't win", () => {
  const m = createModel({ me: "tiago" });
  m.seq = 40; // from a hub that has since restarted
  m.beginSnapshot(10); // hello said seq 10
  m.applyEvent(ev(11, "issue.updated", hubIssue(1, { version: 3, fields: { title: "new" } }), "alex"));
  m.applyEvent(ev(12, "issue.created", hubIssue(9), "alex"));
  m.applyEvent(ev(13, "issue.updated", hubIssue(2, { version: 2, gone: true }), "alex"));
  m.applyEvent(ev(14, "issue.updated", hubIssue(4, { version: 2, fields: { title: "older" } }), "alex"));
  // The body was read before 11..13 happened, but after 14 and a later edit of #4.
  m.applySnapshot([hubIssue(1, { version: 2 }), hubIssue(2), hubIssue(4, { version: 3, fields: { title: "newest" } })], META, 10);
  expect(m.issue("1").fields.title).toBe("new");
  expect(m.issue("9")).not.toBeNull();
  expect(m.issue("2")).toBeNull();
  expect(m.issue("4").fields.title).toBe("newest");
  expect(m.seq).toBe(14);
  // The buffer ends with the snapshot: a later snapshot doesn't replay these again.
  m.beginSnapshot(20);
  m.applySnapshot([hubIssue(1, { version: 1 })], META, 20);
  expect(m.issue("1").fields.title).toBe("Issue 1");
  expect(m.issue("9")).toBeNull();
  expect(m.seq).toBe(20);
});

test("a snapshot that fails to load drops its buffer", () => {
  const m = createModel({ me: "tiago" });
  m.beginSnapshot(5);
  m.applyEvent(ev(6, "issue.created", hubIssue(1), "alex"));
  m.cancelSnapshot();
  m.applySnapshot([], META, 6);
  expect(m.issue("1")).toBeNull();
});

test("Needs you ignores the filters and the search, so it matches the Issues button; Agent gone sorts last", () => {
  const flag = (at) => ({ at, by: "mbp", host: null, terminal: null });
  const { m } = model([
    hubIssue(1, { fields: { Status: "Ready", labels: ["bug"] }, needsYou: flag("2026-11-19T10:00:00Z") }),
    hubIssue(2, { fields: { Status: "Ready" }, needsYou: flag("2026-11-19T11:00:00Z") }),
    hubIssue(3, { fields: { Status: "Ready" } }),
    hubIssue(4, { fields: { Status: "Ready", labels: ["bug"] } }),
  ]);
  const s = m.sections({ label: ["bug"], q: "Issue" }, BOARD_SORT, { blocked: new Set(["3"]), goneOf: (i) => i.id === "1" });
  expect(s[0].issues.map((i) => i.id)).toEqual(["2", "3", "1"]);
  expect(s.find((x) => x.key === "Ready").issues.map((i) => i.id)).toEqual(["4"]);
  expect(m.sections({ q: "zzz" })[0].count).toBe(2);
});

test("applying a needs_you event with a newer issue replaces it", () => {
  const { m } = model([hubIssue(12, { version: 1 })]);
  const r = m.applyEvent(ev(1, "needs_you", hubIssue(12, { version: 2, needsYou: { at: "2026-11-19T11:00:00Z", by: "mbp", host: null, terminal: null } }), "mbp"));
  expect(r.changedIds).toEqual(["12"]);
  expect(m.issue("12").version).toBe(2);
});

test("hub.state carries the /sync body: the model keeps it as sync", () => {
  const m = createModel({});
  m.applyEvent({ type: "hub.state", seq: 3, data: { state: "asleep", stateSince: "2026-11-30T03:10:00Z" } });
  expect(m.sync).toEqual({ state: "asleep", stateSince: "2026-11-30T03:10:00Z" });
});

test("no Project (sync.project none or null): Needs you, Open newest first, Done, Archive", () => {
  const a = hubIssue("1", { createdAt: "2026-11-10T08:00:00Z" }), b = hubIssue("2", { createdAt: "2026-11-18T08:00:00Z" });
  const { m } = model([a, b]);
  m.sync = { project: "none" };
  const cols = m.sections({});
  expect(cols.map((c) => c.key)).toEqual(["Needs you", "Open", "Done", "Archive"]);
  expect(cols.find((c) => c.key === "Open").issues.map((i) => i.id)).toEqual(["2", "1"]);
  m.sync = { project: null };
  expect(m.sections({}).map((c) => c.key)).toContain("Open");
  m.sync = null; // legacy hubs say nothing: Status columns as before
  expect(m.sections({}).map((c) => c.key)).not.toContain("Open");
});
