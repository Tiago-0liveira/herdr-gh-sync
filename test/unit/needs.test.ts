import { test, expect } from "bun:test";
import { nextFlag, checkOptions, HUB_AUTHOR, CLOSED_ANSWER, MAX_OPTIONS, MAX_OPTION_LEN } from "../../src/sync/needs.ts";
import { StateError, ValidationError } from "../../src/shared/errors.ts";
import type { NeedsYou } from "../../src/shared/types.ts";

const F: NeedsYou = { at: "T0", by: "mbp", host: "mac", terminal: "t3" };
const open = (flag: NeedsYou | null) => ({ flag, closed: false });

function throwsState(fn: () => unknown, message: string) {
  try { fn(); throw new Error("no throw"); }
  catch (e) { expect(e).toBeInstanceOf(StateError); expect((e as Error).message).toBe(message); }
}

test("ask sets the flag", () => {
  expect(nextFlag(open(null), { kind: "ask", at: "T1", by: "mbp", host: "mac", terminal: "t4", text: "Run gh auth login" })).toEqual({
    flag: { at: "T1", by: "mbp", host: "mac", terminal: "t4" }, changed: true,
    note: { kind: "question", author: "mbp", body: "Run gh auth login", at: "T1" },
  });
});
test("ask again keeps at, takes the new terminal", () => {
  expect(nextFlag(open(F), { kind: "ask", at: "T1", by: "mbp2", host: "vps", terminal: "t9", text: "And this?" })).toEqual({
    flag: { at: "T0", by: "mbp2", host: "vps", terminal: "t9" }, changed: true,
    note: { kind: "question", author: "mbp2", body: "And this?", at: "T1" },
  });
});
test("ask on a closed issue throws StateError", () => {
  throwsState(() => nextFlag({ flag: null, closed: true }, { kind: "ask", at: "T1", by: "mbp", host: null, terminal: null, text: "?" }), "the issue is closed");
});
test("answer clears the flag", () => {
  expect(nextFlag(open(F), { kind: "answer", at: "T2", by: "tiago", text: "done" })).toEqual({
    flag: null, changed: true, note: { kind: "answer", author: "tiago", body: "done", at: "T2" },
  });
});
test("answer with no flag throws StateError", () => {
  throwsState(() => nextFlag(open(null), { kind: "answer", at: "T2", by: "tiago", text: "done" }), "nothing is waiting on an answer");
});
test("clear (done, resume and drag alike) clears with no note", () => {
  for (const how of ["done", "resume", "drag"] as const) {
    expect(nextFlag(open(F), { kind: "clear", at: "T2", by: "tiago", how })).toEqual({ flag: null, changed: true, note: null });
  }
});
test("clear is idempotent", () => {
  expect(nextFlag(open(null), { kind: "clear", at: "T2", by: "tiago", how: "done" })).toEqual({ flag: null, changed: false, note: null });
});
test("closed clears with a note by hub", () => {
  expect(HUB_AUTHOR).toBe("hub");
  expect(CLOSED_ANSWER).toBe("issue closed");
  expect(nextFlag(open(F), { kind: "closed", at: "T3" })).toEqual({
    flag: null, changed: true, note: { kind: "answer", author: "hub", body: "issue closed", at: "T3" },
  });
});
test("closed with no flag changes nothing", () => {
  expect(nextFlag(open(null), { kind: "closed", at: "T3" })).toEqual({ flag: null, changed: false, note: null });
});

// ---- question options

function throwsValidation(fn: () => unknown, message: string) {
  try { fn(); throw new Error("no throw"); }
  catch (e) {
    expect(e).toBeInstanceOf(ValidationError); expect((e as Error).message).toBe(message);
    expect((e as ValidationError).details.field).toBe("options");
  }
}

test("checkOptions: none is null; items are trimmed", () => {
  expect(MAX_OPTIONS).toBe(6);
  expect(MAX_OPTION_LEN).toBe(200);
  expect(checkOptions(undefined)).toBeNull();
  expect(checkOptions(null)).toBeNull();
  expect(checkOptions([])).toBeNull();
  expect(checkOptions([" SQLite ", "Postgres"])).toEqual(["SQLite", "Postgres"]);
  expect(checkOptions(["a".repeat(200)])).toEqual(["a".repeat(200)]);
});
test("checkOptions refuses bad lists", () => {
  throwsValidation(() => checkOptions(["1", "2", "3", "4", "5", "6", "7"]), "at most 6 options");
  throwsValidation(() => checkOptions(["a", "  "]), "an option is empty");
  throwsValidation(() => checkOptions(["a".repeat(201)]), "an option is over 200 characters");
  throwsValidation(() => checkOptions(["a", " a"]), "options must be unique");
  throwsValidation(() => checkOptions("a"), "options must be a list of strings");
  throwsValidation(() => checkOptions([1]), "options must be a list of strings");
});
test("ask carries its options on the question note", () => {
  expect(nextFlag(open(null), { kind: "ask", at: "T1", by: "mbp", host: null, terminal: null, text: "Which store?", options: ["SQLite", "Postgres"] }).note)
    .toEqual({ kind: "question", author: "mbp", body: "Which store?", at: "T1", options: ["SQLite", "Postgres"] });
});
