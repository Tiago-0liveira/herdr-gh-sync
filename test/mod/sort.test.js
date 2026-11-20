import { expect, test } from "bun:test";
import { BOARD_SORT, formatSort, parseSort, sortIssues } from "../../mod/lib/sort.js";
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
