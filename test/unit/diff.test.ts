import { test, expect } from "bun:test";
import { diffField, diffIssue } from "../../src/sync/diff.ts";

test("unchanged on both sides → none", () => expect(diffField("title", "a", "a", "a")).toBe("none"));
test("changed only on GitHub → pull", () => expect(diffField("title", "a", "a", "b")).toBe("pull"));
test("changed only in hub → push", () => expect(diffField("title", "a", "b", "a")).toBe("push"));
test("both changed to the same value → settle", () => expect(diffField("title", "a", "b", "b")).toBe("settle"));
test("both changed differently → conflict, hub wins", () => {
  const d = diffIssue({ Status: "Ready" }, { Status: "In progress" }, { Status: "Done" });
  expect(d.conflicts).toEqual([{ field: "Status", hub: "In progress", gh: "Done" }]);
  expect(d.push).toEqual({ Status: "In progress" });
});
test("CRLF-only difference on GitHub is not a change", () => expect(diffField("body", "a\nb", "a\nb", "a\r\nb")).toBe("none"));
test("closing on GitHub does not touch Status (no coupling)", () => {
  const d = diffIssue({ state: "OPEN", Status: "In progress" }, { state: "OPEN", Status: "In progress" }, { state: "CLOSED", Status: "In progress" });
  expect(d.pull).toEqual({ state: "CLOSED" });
  expect(d.push).toEqual({});
});
test("settled fields are listed and pulls are normalized", () => {
  const d = diffIssue({ title: "a", body: "x" }, { title: "b", body: "x" }, { title: "b", body: "y\r\nz" });
  expect(d.settle).toEqual(["title"]);
  expect(d.pull).toEqual({ body: "y\nz" });
});
