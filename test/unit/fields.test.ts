import { test, expect } from "bun:test";
import { normalize, sameValue } from "../../src/sync/fields.ts";

test("body CRLF becomes LF", () => expect(normalize("body", "a\r\nb\r\n")).toBe("a\nb\n"));
test("title CRLF becomes LF", () => expect(normalize("title", "x\r\ny")).toBe("x\ny"));
test("labels compare as sorted sets", () => expect(sameValue("labels", ["b", "a"], ["a", "b"])).toBe(true));
test("assignees compare as sorted sets", () => expect(sameValue("assignees", ["z", "y"], ["y", "z"])).toBe(true));
test("empty string and null are the same for text project fields", () => expect(sameValue("Worker", "", null)).toBe(true));
test("Estimate compares numerically", () => expect(sameValue("Estimate", 2, 2.0)).toBe(true));
test("Estimate given as a numeric string equals the number", () => expect(sameValue("Estimate", "2", 2)).toBe(true));
test("different Status values differ", () => expect(sameValue("Status", "Ready", "Done")).toBe(false));
test("undefined-like empty labels equal null", () => expect(sameValue("labels", [], null)).toBe(true));
