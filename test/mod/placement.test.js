import { expect, test } from "bun:test";
import { NEEDS_YOU, ARCHIVE, DONE, OPEN, isNoProject, LOCAL_ORDER, localMidnight, isArchived, columnOf, boardColumns, dropAction, needsByStatus, needsYouOrder, finishedFirst, beginCardDrag, moveCardDrag, endCardDrag } from "../../mod/lib/placement.js";
import { STATUS_OPTIONS, hubIssue } from "./fixtures.js";

// Local time throughout: the Archive cutoff is the viewer's own midnight.
const now = new Date(2026, 10, 27, 10, 0).getTime();
const today0 = new Date(2026, 10, 27).toISOString(); // 00:00:00.000 local
const lastNight = new Date(2026, 10, 27, 0, 0, 0, -1).toISOString(); // yesterday 23:59:59.999 local
const yesterday = new Date(2026, 10, 26, 15, 0).toISOString();
const options = STATUS_OPTIONS;
const ctx = (o = {}) => ({ options, blocked: new Set(), now, ...o });
const flag = { at: "2026-11-27T09:00:00Z", by: "mbp", host: "mac", terminal: "t3" };
const st = (Status, o = {}) => hubIssue(o.n ?? 1, { fields: { Status, ...(o.fields ?? {}) }, ...(o.rest ?? {}) });

test("the names and the local columns' places", () => {
  expect([NEEDS_YOU, ARCHIVE, DONE]).toEqual(["Needs you", "Archive", "Done"]);
  expect(LOCAL_ORDER).toEqual({ needsYou: "first", archive: "last" });
});

test("localMidnight is today's 00:00 local", () => {
  expect(localMidnight(now)).toBe(new Date(2026, 10, 27).getTime());
});

test("flagged: Needs you, whatever the Status, even Done yesterday", () => {
  expect(columnOf(st("Ready", { rest: { needsYou: flag } }), ctx())).toBe("Needs you");
  expect(columnOf(st("Done", { rest: { needsYou: flag, statusChangedAt: yesterday } }), ctx())).toBe("Needs you");
});

test("blocked: Needs you", () => {
  expect(columnOf(st("Ready"), ctx({ blocked: new Set(["1"]) }))).toBe("Needs you");
});

test("by status", () => {
  expect(columnOf(st("Ready"), ctx())).toBe("Ready");
  expect(columnOf(st("In review"), ctx())).toBe("In review");
});

test("no or unknown status: the first option", () => {
  expect(columnOf(st(null), ctx())).toBe("Backlog");
  expect(columnOf(st("Shipped"), ctx())).toBe("Backlog");
});

test("Done today stays in Done; Done before local midnight is Archive; Done at an unknown time is Archive", () => {
  expect(columnOf(st("Done", { rest: { statusChangedAt: today0 } }), ctx())).toBe("Done");
  expect(columnOf(st("Done", { rest: { statusChangedAt: lastNight } }), ctx())).toBe("Archive");
  expect(columnOf(st("Done", { rest: { statusChangedAt: null } }), ctx())).toBe("Archive");
  expect(isArchived(st("Done", { rest: { statusChangedAt: today0 } }), now)).toBe(false);
  expect(isArchived(st("Ready", { rest: { statusChangedAt: lastNight } }), now)).toBe(false);
});

test("closed elsewhere: the Status decides, not the state", () => {
  expect(columnOf(st("In progress", { fields: { state: "CLOSED" } }), ctx())).toBe("In progress");
  expect(columnOf(st("Done", { fields: { state: "CLOSED" }, rest: { statusChangedAt: today0 } }), ctx())).toBe("Done");
});

test("no options yet: the status itself", () => {
  expect(columnOf(st("X"), ctx({ options: [] }))).toBe("X");
});

test("boardColumns: Needs you, the options, Archive; counts; an empty Needs you is there with 0", () => {
  const issues = [
    st("Ready", { n: 1, rest: { needsYou: flag } }),
    st("Ready", { n: 2 }),
    st("Ready", { n: 3 }),
    st(null, { n: 4 }),
    st("Done", { n: 5, rest: { statusChangedAt: today0 } }),
    st("Done", { n: 6, rest: { statusChangedAt: lastNight } }),
    st("Done", { n: 7, rest: { statusChangedAt: null } }),
    st("In review", { n: 8 }),
  ];
  const cols = boardColumns(issues, ctx({ blocked: new Set(["2"]) }));
  expect(cols.map((c) => c.key)).toEqual(["Needs you", "Backlog", "Ready", "In progress", "In review", "Done", "Archive"]);
  expect(cols.map((c) => c.count)).toEqual([2, 1, 1, 0, 1, 1, 2]);
  expect(cols.map((c) => c.issues.map((i) => i.id))).toEqual([["1", "2"], ["4"], ["3"], [], ["8"], ["5"], ["6", "7"]]);
  expect(cols.filter((c) => c.local).map((c) => c.key)).toEqual(["Needs you", "Archive"]);
  expect(cols.find((c) => c.key === "Ready")).toMatchObject({ label: "Ready", color: "BLUE", local: false });
  const empty = boardColumns([st("Ready")], ctx());
  expect(empty[0]).toMatchObject({ key: "Needs you", local: true, count: 0, issues: [] });
  expect(empty.at(-1)).toMatchObject({ key: "Archive", local: true, count: 0 });
});

test("boardColumns without options keeps each status as its own column", () => {
  const cols = boardColumns([st("X"), st("Y", { n: 2 })], ctx({ options: [] }));
  expect(cols.map((c) => c.key)).toEqual(["Needs you", "X", "Y", "Archive"]);
});

test("dropAction: only out of Needs you clears the flag", () => {
  expect(dropAction("Needs you", "Ready")).toBe("clear");
  expect(dropAction("Needs you", "Archive")).toBe("clear");
  expect(dropAction("Needs you", "Needs you")).toBeNull();
  expect(dropAction("Ready", "Needs you")).toBeNull();
  expect(dropAction("Ready", "Done")).toBeNull();
});

// pane-design v3 "Dragged out": only a flagged Needs you card drags, only out; under 4 px it is a click.
test("a card drag: only a flagged Needs you card starts one", () => {
  const flagged = hubIssue(12, { needsYou: { at: "2026-11-27T09:00:00Z", by: "mbp", host: null, terminal: null } });
  expect(beginCardDrag(flagged, "Needs you", 10, 10)).toMatchObject({ id: "12", from: "Needs you", live: false });
  expect(beginCardDrag(hubIssue(13), "Needs you", 10, 10)).toBeNull(); // permission-only: no flag to clear
  expect(beginCardDrag(flagged, "Ready", 10, 10)).toBeNull();
});

test("a card drag: 4 px makes it live; releasing outside Needs you clears, inside cancels, a short one is a click", () => {
  const flagged = hubIssue(12, { version: 4, needsYou: { at: "2026-11-27T09:00:00Z", by: "mbp", host: null, terminal: null } });
  const d0 = beginCardDrag(flagged, "Needs you", 10, 10);
  expect(moveCardDrag(d0, 12, 11, "Needs you").live).toBe(false);
  const d1 = moveCardDrag(d0, 10, 15, "Ready");
  expect(d1).toMatchObject({ live: true, over: "Ready" });
  expect(endCardDrag(d1, "Ready")).toEqual({ clear: "12", version: 4, key: "at:2026-11-27T09:00:00Z" }); // the question it was pressed on (none: the flag)
  expect(endCardDrag(d1, "Archive")).toEqual({ clear: "12", version: 4, key: "at:2026-11-27T09:00:00Z" });
  const asked = { ...flagged, comments: [{ id: 7, ghId: null, author: "lead-12", body: "Which?", createdAt: "2026-11-27T09:00:00Z", updatedAt: "2026-11-27T09:00:00Z", deleted: false, local: true, kind: "question", options: null }] };
  expect(endCardDrag(moveCardDrag(beginCardDrag(asked, "Needs you", 10, 10), 10, 20, "Ready"), "Ready")).toEqual({ clear: "12", version: 4, key: 7 });
  expect(endCardDrag(d1, "Needs you")).toEqual({ cancel: true });
  expect(endCardDrag(d0, "Needs you")).toEqual({ click: true });
  expect(endCardDrag(null, "Ready")).toEqual({});
});

test("needsByStatus counts the Needs you issues per the column they'd sit in otherwise", () => {
  const m = needsByStatus([st("Ready", { rest: { needsYou: flag } }), st("Ready", { n: 2 }), st(null, { n: 3, rest: { needsYou: flag } })], ctx());
  expect([...m]).toEqual([["Ready", 2], ["Backlog", 1]]);
});

test("needsYouOrder: flagged by waiting time, longest first, then blocked-only; finishedFirst: newest first", () => {
  const f = (n, at) => st("Ready", { n, rest: { needsYou: { ...flag, at } } });
  expect(needsYouOrder([st("Ready", { n: 9 }), f(1, "2026-11-27T09:30:00Z"), f(2, "2026-11-27T09:00:00Z")]).map((i) => i.id)).toEqual(["2", "1", "9"]);
  const d = (n, at) => st("Done", { n, rest: { statusChangedAt: at } });
  expect(finishedFirst([d(1, yesterday), d(2, today0), d(3, null)]).map((i) => i.id)).toEqual(["2", "1", "3"]);
});

test("needsYouOrder: an Agent gone card sorts last", () => {
  const f = (n, at) => st("Ready", { n, rest: { needsYou: { ...flag, at } } });
  const list = [st("Ready", { n: 9 }), f(1, "2026-11-27T09:30:00Z"), f(2, "2026-11-27T09:00:00Z")];
  expect(needsYouOrder(list, (i) => i.id === "2").map((i) => i.id)).toEqual(["1", "9", "2"]);
});

// ------------------------------------------------------------------ no Project (pane-design v4 "Project picker")

const noProj = (o = {}) => ({ options: [], blocked: new Set(), now, project: "none", ...o });
const open = (n, o = {}) => hubIssue(n, { fields: { Status: null, state: "OPEN" }, ...o });
const closed = (n, closedAt) => hubIssue(n, { fields: { Status: null, state: "CLOSED" }, closedAt });

test("no Project: OPEN is Open; closed today is Done; closed earlier or at an unknown time is Archive; flagged is Needs you", () => {
  expect(OPEN).toBe("Open");
  expect(columnOf(open(1), noProj())).toBe("Open");
  expect(columnOf(closed(2, today0), noProj())).toBe("Done");
  expect(columnOf(closed(3, lastNight), noProj())).toBe("Archive");
  expect(columnOf(closed(4, null), noProj())).toBe("Archive");
  expect(columnOf(open(5, { needsYou: flag }), noProj())).toBe("Needs you");
  // project null (not chosen) works the same way until a pick, and noProject forces it
  expect(columnOf(closed(2, today0), noProj({ project: null }))).toBe("Done");
  expect(columnOf(st("Ready"), ctx({ noProject: true }))).toBe("Open");
});

test("no Project: boardColumns are Needs you, Open (an ansi2 dot), Done, Archive", () => {
  const cols = boardColumns([open(1), closed(2, today0), closed(3, yesterday), open(4, { needsYou: flag })], noProj());
  expect(cols.map((c) => [c.key, c.count, c.color, c.local])).toEqual([["Needs you", 1, null, true], ["Open", 1, "GREEN", false], ["Done", 1, "GRAY", false], ["Archive", 1, null, true]]);
  expect(cols[3].issues[0].id).toBe("3");
});

test("no Project is also read from the issues: no options, no project given and no issue with a Status", () => {
  const cols = boardColumns([open(1), closed(2, today0)], { options: [], now });
  expect(cols.map((c) => c.key)).toEqual(["Needs you", "Open", "Done", "Archive"]);
  // with a Status somewhere, the old behaviour stays (before /meta has options)
  expect(boardColumns([st("X")], { options: [], now }).map((c) => c.key)).toEqual(["Needs you", "X", "Archive"]);
  // a Project given wins even with no options yet
  expect(boardColumns([open(1)], { options: [], now, project: { id: "P", number: 4, title: "T" } }).map((c) => c.key)).toEqual(["Needs you", null, "Archive"]);
});

test("needsByStatus with no Project counts Open", () => {
  expect([...needsByStatus([open(1, { needsYou: flag })], { options: [], now, project: "none" })]).toEqual([["Open", 1]]);
});

test("isNoProject", () => {
  expect(isNoProject({ project: "none" })).toBe(true);
  expect(isNoProject({ project: null })).toBe(true);
  expect(isNoProject({ project: { id: "P" } })).toBe(false);
  expect(isNoProject({ options: [{ name: "A" }] })).toBe(false);
  expect(isNoProject({ options: [], issues: [open(1)] })).toBe(true);
  expect(isNoProject({ options: [], issues: [] })).toBe(false);
});
