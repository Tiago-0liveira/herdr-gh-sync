import { test, expect } from "bun:test";
import { nextFlag, HUB_AUTHOR, CLOSED_ANSWER } from "../../src/sync/needs.ts";
import { StateError } from "../../src/shared/errors.ts";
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
