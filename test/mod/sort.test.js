import { expect, test } from "bun:test";
import { BOARD_SORT, SORT_MENU_MAX_HEIGHT, formatSort, parseSort, sortButton, sortChoice, sortColumn, sortedHeader, sortIssues, sortMenu, sortMenuHeight, sortValue } from "../../mod/lib/sort.js";
import { hubIssue, META } from "./fixtures.js";

const ids = (l) => l.map((i) => i.id);
const run = (s, list) => ids(sortIssues(list, parseSort(s), META));

test("orders by priority asc/desc", () => {
  const l = [hubIssue(1, { fields: { Priority: "P2" } }), hubIssue(2, { fields: { Priority: "P0" } }), hubIssue(3, { fields: { Priority: "P1" } })];
  expect(run("priority:asc", l)).toEqual(["2", "3", "1"]);
  expect(run("priority:desc", l)).toEqual(["1", "3", "2"]);
});
test("orders by updated asc/desc", () => {
  const l = [hubIssue(1, { updatedAt: "2026-11-19T08:00:00Z" }), hubIssue(2, { updatedAt: "2026-11-19T10:00:00Z" }), hubIssue(3, { updatedAt: "2026-11-19T09:00:00Z" })];
  expect(run("updated:desc", l)).toEqual(["2", "3", "1"]);
  expect(run("updated:asc", l)).toEqual(["1", "3", "2"]);
});
test("orders by created asc/desc", () => {
  const l = [hubIssue(1, { createdAt: "2026-11-19T08:00:00Z" }), hubIssue(2, { createdAt: "2026-11-19T10:00:00Z" }), hubIssue(3, { createdAt: "2026-11-19T09:00:00Z" })];
  expect(run("created:desc", l)).toEqual(["2", "3", "1"]);
  expect(run("created:asc", l)).toEqual(["1", "3", "2"]);
});
test("orders by number asc/desc", () => {
  const l = [hubIssue(3), hubIssue(1), hubIssue(2)];
  expect(run("number:asc", l)).toEqual(["1", "2", "3"]);
  expect(run("number:desc", l)).toEqual(["3", "2", "1"]);
});
test("orders by size asc/desc", () => {
  const l = [hubIssue(1, { fields: { Size: "L" } }), hubIssue(2, { fields: { Size: "XS" } }), hubIssue(3, { fields: { Size: "M" } })];
  expect(run("size:asc", l)).toEqual(["2", "3", "1"]);
  expect(run("size:desc", l)).toEqual(["1", "3", "2"]);
});
test("orders by assignee asc/desc, case-insensitive", () => {
  const l = [hubIssue(1, { fields: { assignees: ["Zed"] } }), hubIssue(2, { fields: { assignees: ["amy"] } }), hubIssue(3, { fields: { assignees: ["Bob"] } })];
  expect(run("assignee:asc", l)).toEqual(["2", "3", "1"]);
  expect(run("assignee:desc", l)).toEqual(["1", "3", "2"]);
});
test("orders by target date asc/desc", () => {
  const l = [hubIssue(1, { fields: { "Target date": "2026-12-01" } }), hubIssue(2, { fields: { "Target date": "2026-11-25" } }), hubIssue(3, { fields: { "Target date": "2026-11-30" } })];
  expect(run("target:asc", l)).toEqual(["2", "3", "1"]);
  expect(run("target:desc", l)).toEqual(["1", "3", "2"]);
});
test("title sorts numerically, ignoring case", () => {
  const l = [hubIssue(1, { fields: { title: "issue 10" } }), hubIssue(2, { fields: { title: "Issue 2" } }), hubIssue(3, { fields: { title: "apple" } })];
  expect(run("title:asc", l)).toEqual(["3", "2", "1"]);
});
test("missing values last in both directions", () => {
  const l = [hubIssue(1), hubIssue(2, { fields: { Priority: "P1" } }), hubIssue(3, { fields: { Priority: "P0" } })];
  expect(run("priority:asc", l)).toEqual(["3", "2", "1"]);
  expect(run("priority:desc", l)).toEqual(["2", "3", "1"]);
  const n = [hubIssue("L-3"), hubIssue(5), hubIssue(4)]; // number null for "L-3"
  expect(run("number:desc", n)).toEqual(["5", "4", "L-3"]);
  expect(run("number:asc", n)).toEqual(["4", "5", "L-3"]);
});
test("stable on ties", () => {
  const l = [hubIssue(1, { fields: { Priority: "P1" } }), hubIssue(2, { fields: { Priority: "P1" } }), hubIssue(3, { fields: { Priority: "P1" } })];
  expect(run("priority:desc", l)).toEqual(["1", "2", "3"]);
});
test("select option order: unknown options after known, before missing", () => {
  const l = [hubIssue(1), hubIssue(2, { fields: { Priority: "Urgent" } }), hubIssue(3, { fields: { Priority: "P2" } })];
  expect(run("priority:asc", l)).toEqual(["3", "2", "1"]);
});
test("a field missing from meta keeps board order", () => {
  const meta = { ...META, fields: META.fields.filter((f) => f.name !== "Priority") };
  const l = [hubIssue(1, { fields: { Priority: "P2" } }), hubIssue(2, { fields: { Priority: "P0" } })];
  expect(ids(sortIssues(l, parseSort("priority:asc"), meta))).toEqual(["1", "2"]);
});
test("two Done issues keep board order under any sort", () => {
  const l = [hubIssue(1, { fields: { Status: "Done", Priority: "P2" } }), hubIssue(2, { fields: { Status: "Done", Priority: "P0" } })];
  expect(run("priority:asc", l)).toEqual(["1", "2"]);
});
test("board order changes nothing", () => {
  const l = [hubIssue(3), hubIssue(1), hubIssue(2)];
  expect(run("board", l)).toEqual(["3", "1", "2"]);
});
test("parseSort falls back", () => {
  for (const v of [undefined, null, "", 7, {}, "priority", "priority:up", "nope:asc", "board:asc"]) expect(parseSort(v)).toEqual(BOARD_SORT);
  expect(parseSort("updated:desc")).toEqual({ key: "updated", dir: "desc" });
  expect(formatSort(parseSort("size:asc"))).toBe("size:asc");
  expect(formatSort(BOARD_SORT)).toBe("board");
});

test("sortButtonText", () => {
  expect(sortButton(BOARD_SORT)).toMatchObject({ set: false, text: "Sort" });
  expect(sortButton(parseSort("priority:asc"))).toMatchObject({ set: true, text: "Priority", icon: "arrow-up" });
  expect(sortButton(parseSort("updated:desc"))).toMatchObject({ set: true, text: "Updated", icon: "arrow-down" });
});
test("sortMenu rows", () => {
  const m = sortMenu(parseSort("updated:desc"));
  expect(m.keys.map((k) => k.text)).toEqual(["Board order", "Priority", "Updated", "Created", "Number", "Title", "Size", "Assignee", "Target date", "Linked PRs", "Sub-issues", "Agent step", "Local changes"]);
  expect(m.keys.filter((k) => k.on).map((k) => k.value)).toEqual(["updated"]);
  expect(m.order.map((o) => [o.text, o.on])).toEqual([["Newest first", true], ["Oldest first", false]]);
  expect(m.reset).toBe(true);
  const b = sortMenu(BOARD_SORT);
  expect(b.order).toBeNull();
  expect(b.reset).toBe(false);
  expect(sortMenuHeight(b)).toBe(471);
  expect(sortMenuHeight(sortMenu(parseSort("priority:asc")))).toBe(569);
});
test("sortChoice: a key keeps the menu open with its default direction; a direction closes it", () => {
  const cur = parseSort("priority:asc");
  expect(sortChoice(cur, { kind: "key", value: "updated" })).toEqual({ value: "updated:desc", close: false });
  expect(sortChoice(cur, { kind: "key", value: "board" })).toEqual({ value: "board", close: true });
  expect(sortChoice(cur, { kind: "dir", value: "desc" })).toEqual({ value: "priority:desc", close: true });
  expect(sortChoice(cur, { kind: "reset" })).toEqual({ value: "board", close: true });
});
test("sort column and cell values", () => {
  expect(sortColumn(parseSort("title:asc"))).toBeNull();
  expect(sortedHeader(parseSort("title:desc"))).toEqual({ column: "title", dir: "desc" });
  expect(sortColumn(parseSort("priority:asc"))).toEqual({ id: "sort", label: "Priority", width: 104, dir: "asc" });
  const now = Date.parse("2026-11-19T08:04:00Z");
  expect(sortValue(hubIssue(1), parseSort("updated:desc"), now)).toEqual({ text: "4m", missing: false });
  expect(sortValue(hubIssue(1, { fields: { "Target date": "2026-11-28" } }), parseSort("target:asc"), now)).toEqual({ text: "Nov 28", missing: false });
  expect(sortValue(hubIssue(1), parseSort("priority:asc"), now)).toEqual({ text: "—", missing: true });
});

test("a mixed list groups by Status first, so Done never sorts against open issues (transitive)", () => {
  const l = [hubIssue(1, { fields: { Status: "Done", Priority: "P2" } }), hubIssue(2, { fields: { Status: "Done", Priority: "P0" } }), hubIssue(3, { fields: { Status: "Ready", Priority: "P1" } })];
  expect(run("priority:asc", l)).toEqual(["3", "1", "2"]);
  expect(run("priority:asc", [l[0], l[2], l[1]])).toEqual(["3", "1", "2"]);
});

test("the menu opens tall enough for the Order rows, whatever the sort", () => {
  expect(sortMenuHeight(sortMenu(parseSort("priority:asc")))).toBe(569);
  expect(SORT_MENU_MAX_HEIGHT).toBe(569);
});

test("orders by prs / progress", () => {
  const l = [hubIssue(1, { prs: [{ number: 61 }] }), hubIssue(2), hubIssue(3, { prs: [{ number: 57 }, { number: 70 }] })];
  expect(run("prs:asc", l)).toEqual(["3", "1", "2"]);
  expect(run("prs:desc", l)).toEqual(["1", "3", "2"]);
  const p = { 1: { done: 1, total: 4 }, 2: null, 3: { done: 3, total: 3 } };
  const ctx = { progress: (i) => p[i.id] };
  const ids2 = (s) => sortIssues([hubIssue(1), hubIssue(2), hubIssue(3)], parseSort(s), META, ctx).map((i) => i.id);
  expect(ids2("progress:desc")).toEqual(["3", "1", "2"]);
  expect(ids2("progress:asc")).toEqual(["1", "3", "2"]);
});
test("prs and progress have their own column, so no sort column", () => {
  expect(sortColumn(parseSort("prs:asc"))).toBeNull();
  expect(sortedHeader(parseSort("progress:desc"))).toEqual({ column: "progress", dir: "desc" });
  expect(sortMenu(parseSort("prs:asc")).keys.map((k) => k.text).slice(-4)).toEqual(["Linked PRs", "Sub-issues", "Agent step", "Local changes"]);
});

test("sorting by agent desc puts the furthest step first and issues with no agent last", () => {
  const p = (index, round = 1) => ({ step: "x", label: "X", index, total: 11, round });
  const c = { worker: "w", owner: "tiago" };
  const a = hubIssue(1, { claim: c, progress: p(6) }), b = hubIssue(2, { claim: c, progress: p(8, 1) }), r2 = hubIssue(3, { claim: c, progress: p(8, 2) }), none = hubIssue(4);
  expect(sortIssues([none, a, b, r2], { key: "agent", dir: "desc" }, META).map((i) => i.id)).toEqual(["3", "2", "1", "4"]);
  expect(sortIssues([none, r2, a, b], { key: "agent", dir: "asc" }, META).map((i) => i.id)).toEqual(["1", "2", "3", "4"]);
  expect(parseSort("agent:desc")).toEqual({ key: "agent", dir: "desc" });
  expect(sortColumn({ key: "agent", dir: "desc" })).toBeNull(); expect(sortedHeader({ key: "agent", dir: "desc" })).toEqual({ column: "agent", dir: "desc" });
});

test("orders by local", () => {
  const loc = { A: { files: 3, ahead: 1 }, B: { files: 3, ahead: 4 }, C: null, D: { files: 0, ahead: 2 } };
  const l = ["A", "B", "C", "D"].map((k, i) => hubIssue(i + 1, { fields: { title: k } }));
  const ctx = { local: (i) => loc[i.fields.title] };
  const byTitle = (s) => sortIssues(l, parseSort(s), META, ctx).map((i) => i.fields.title);
  expect(byTitle("local:desc")).toEqual(["B", "A", "D", "C"]);
  expect(byTitle("local:asc")).toEqual(["D", "A", "B", "C"]);
  expect(sortedHeader(parseSort("local:desc"))).toEqual({ column: "local", dir: "desc" });
  expect(sortColumn(parseSort("local:desc"))).toBeNull();
  expect(sortButton(parseSort("local:desc")).text).toBe("Local changes");
  expect(sortMenu(parseSort("local:desc")).order.map((o) => o.text)).toEqual(["Most changes first", "Fewest changes first"]);
  expect(byTitle("board")).toEqual(["A", "B", "C", "D"]);
  expect(sortIssues(l, parseSort("local:desc"), META).map((i) => i.fields.title)).toEqual(["A", "B", "C", "D"]);
});
