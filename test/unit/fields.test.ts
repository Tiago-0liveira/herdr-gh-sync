import { test, expect } from "bun:test";
import { canonLink, linkKey, normalize, sameValue } from "../../src/sync/fields.ts";

test("body CRLF becomes LF", () => expect(normalize("body", "a\r\nb\r\n")).toBe("a\nb\n"));
test("title CRLF becomes LF", () => expect(normalize("title", "x\r\ny")).toBe("x\ny"));
test("labels compare as sorted sets", () => expect(sameValue("labels", ["b", "a"], ["a", "b"])).toBe(true));
test("assignees compare as sorted sets", () => expect(sameValue("assignees", ["z", "y"], ["y", "z"])).toBe(true));
test("empty string and null are the same for Status", () => expect(sameValue("Status", "", null)).toBe(true));
test("different Status values differ", () => expect(sameValue("Status", "Ready", "Done")).toBe(false));
test("undefined-like empty labels equal null", () => expect(sameValue("labels", [], null)).toBe(true));

// canonLink and linkKey, moved from links.ts
test("relates_to is stored with from < to; other kinds keep their direction", () => {
  expect(canonLink({ kind: "relates_to", from: "I_b", to: "I_a" })).toEqual({ kind: "relates_to", from: "I_a", to: "I_b" });
  expect(canonLink({ kind: "blocked_by", from: "I_b", to: "I_a" })).toEqual({ kind: "blocked_by", from: "I_b", to: "I_a" });
});
test("canonLink swaps the numbers with the ends", () => {
  expect(canonLink({ kind: "relates_to", from: "I_b", to: "I_a", fromNumber: 2, toNumber: 1 })).toEqual({ kind: "relates_to", from: "I_a", to: "I_b", fromNumber: 1, toNumber: 2 });
  expect(canonLink({ kind: "parent", from: "I_a", to: "I_b", toNumber: 2 })).toEqual({ kind: "parent", from: "I_a", to: "I_b", toNumber: 2 });
});
test("linkKey tells kinds and directions apart", () => {
  expect(linkKey({ kind: "parent", from: "a", to: "b" })).toBe("parent:a>b");
  expect(linkKey({ kind: "relates_to", from: "a", to: "b" })).not.toBe(linkKey({ kind: "parent", from: "a", to: "b" }));
});
