import { test, expect } from "bun:test";
import { coalesce } from "../../src/sync/coalesce.ts";
import type { Change, ChangeKind, Json } from "../../src/shared/types.ts";

let nextId = 1;
const change = (issue: string, field: ChangeKind, value: Json): Change =>
  ({ id: nextId++, issue, field, value, user: "tiago", at: "2026-11-19T10:00:00Z", state: "pending" });
const edit = change;
const edits = (issue: string, field: ChangeKind, values: Json[]) => values.map((v) => change(issue, field, v));
const create = (issue: string) => change(issue, "create", { title: "t" });

test("five edits to one field become one push with the latest value", () => {
  const p = coalesce(edits("12", "Status", ["Ready", "In progress", "In review", "Ready", "Done"]), () => "Backlog");
  expect(p).toHaveLength(1); expect(p[0]!.value).toBe("Done"); expect(p[0]!.changeIds).toHaveLength(5);
});
test("a value back at its base drops out", () => expect(coalesce(edits("12", "Status", ["Done", "Backlog"]), () => "Backlog")).toEqual([]));
test("creates come first", () => expect(coalesce([edit("12", "title", "x"), create("L-1")], () => null)[0]!.field).toBe("create"));
test("comments and links pass through in queue order, one push each", () => {
  const cs = [change("12", "comment", { op: "create", commentId: 1 }), change("12", "comment", { op: "create", commentId: 2 }), change("12", "link", { op: "add" })];
  const p = coalesce(cs, () => null);
  expect(p.map((x) => x.changeIds[0])).toEqual(cs.map((c) => c.id));
});
test("different issues and fields stay separate, ordered by first change id", () => {
  const a = edit("1", "title", "a"), b = edit("2", "title", "b"), c = edit("1", "Status", "Done"), d = edit("1", "title", "a2");
  const p = coalesce([a, b, c, d], () => null);
  expect(p.map((x) => [x.issue, x.field, x.value])).toEqual([["1", "title", "a2"], ["2", "title", "b"], ["1", "Status", "Done"]]);
});
test("dropped-out changes are reported so they can be settled", () => {
  const cs = edits("12", "Status", ["Done", "Backlog"]);
  const dropped: number[] = [];
  coalesce(cs, () => "Backlog", (ids) => dropped.push(...ids));
  expect(dropped).toEqual(cs.map((c) => c.id));
});
