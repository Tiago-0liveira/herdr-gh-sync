import { test, expect } from "bun:test";
import { Store } from "../../src/store/store.ts";
import { ghIssue, listed, putIssue } from "../fakes/factory.ts";
import { StaleVersionError, StateError } from "../../src/shared/errors.ts";

function setup() {
  let now = new Date("2026-11-27T10:00:00Z");
  const store = new Store(":memory:", { now: () => now });
  for (const n of [7, 12, 13]) putIssue(store, n, { status: "Ready" });
  const tick = (ms = 60_000) => { now = new Date(now.getTime() + ms); return now.toISOString(); };
  return { store, tick, now: () => now.toISOString() };
}
const ASK = { text: "Run gh auth login", by: "mbp", host: "mac", terminal: "t3" };
const last = <T>(xs: T[]) => xs[xs.length - 1]!;

test("ask sets the flag and stores a local question", () => {
  const { store, now } = setup();
  const v = store.getIssue("12")!.version;
  const i = store.ask("12", ASK);
  expect(i.needsYou).toEqual({ at: now(), by: "mbp", host: "mac", terminal: "t3" });
  expect(last(i.comments)).toMatchObject({ local: true, kind: "question", author: "mbp", body: "Run gh auth login", ghId: null, options: null });
  expect(i.version).toBe(v + 1);
  expect(i.updatedAt).toBe(now());
});

test("ask with options stores them on the question; the answer has none", () => {
  const { store } = setup();
  const q = store.ask("12", { text: "Which store?", options: ["SQLite", "Postgres"], by: "mbp", host: null, terminal: null });
  expect(last(q.comments)).toMatchObject({ kind: "question", body: "Which store?", options: ["SQLite", "Postgres"] });
  const a = store.answer("12", "SQLite", "tiago", q.version);
  expect(last(a.comments)).toMatchObject({ kind: "answer", body: "SQLite", options: null, local: true });
});

test("ask again keeps at, takes the new terminal, adds a second question", () => {
  const { store, tick } = setup();
  const first = store.ask("12", ASK);
  tick();
  const i = store.ask("12", { ...ASK, text: "And this?", terminal: "t4" });
  expect(i.needsYou).toEqual({ at: first.needsYou!.at, by: "mbp", host: "mac", terminal: "t4" });
  expect(i.comments.filter((c) => c.kind === "question")).toHaveLength(2);
});

test("ask on a closed issue throws StateError", () => {
  const { store } = setup();
  putIssue(store, 12, { state: "CLOSED", closedAt: "2026-11-27T09:00:00Z" });
  expect(() => store.ask("12", ASK)).toThrow(StateError);
  expect(store.getIssue("12")!.comments).toEqual([]);
});

test("answer clears the flag with a local answer; stale and repeat are refused", () => {
  const { store } = setup();
  const v = store.ask("12", ASK).version;
  expect(() => store.answer("12", "yes", "tiago", v - 1)).toThrow(StaleVersionError);
  const i = store.answer("12", "yes", "tiago", v);
  expect(i.needsYou).toBeNull();
  expect(i.version).toBe(v + 1);
  expect(last(i.comments)).toMatchObject({ local: true, kind: "answer", author: "tiago", body: "yes" });
  expect(() => store.answer("12", "yes", "tiago", i.version)).toThrow(StateError);
});

test("clearFlag clears with no note; on an unflagged issue it changes nothing", () => {
  const { store } = setup();
  const q = store.ask("12", ASK);
  const i = store.clearFlag("12", "tiago", "done", q.version);
  expect(i.needsYou).toBeNull();
  expect(i.comments).toHaveLength(q.comments.length);
  expect(i.version).toBe(q.version + 1);
  const again = store.clearFlag("12", "tiago", "done", i.version);
  expect(again.version).toBe(i.version);
  expect(() => store.clearFlag("13", "tiago", "drag", 0)).toThrow(StaleVersionError);
});

test("addNote stores a local note", () => {
  const { store } = setup();
  const v = store.getIssue("12")!.version;
  const i = store.addNote("12", "tests pass", "mbp");
  expect(last(i.comments)).toMatchObject({ kind: "note", local: true, author: "mbp", body: "tests pass", ghId: null, options: null });
  expect(i.version).toBe(v + 1);
});

test("a cycle never touches local notes", () => {
  const { store } = setup();
  store.ask("12", ASK);
  store.addNote("12", "tests pass", "mbp");
  const before = store.getIssue("12")!.comments;
  const r = store.syncComments("12", [], { complete: true });
  expect(r).toEqual({ created: [], updated: [], deleted: [] });
  const after = store.getIssue("12")!.comments;
  expect(after).toEqual(before);
  expect(after.every((c) => c.local && !c.deleted)).toBe(true);
});

test("flaggedIds: flagged, open and not gone, in numeric order", () => {
  const { store } = setup();
  for (const id of ["13", "7", "12"]) store.ask(id, ASK);
  putIssue(store, 13, { state: "CLOSED", closedAt: "2026-11-27T09:00:00Z" });
  store.markGone("7", "left the scope");
  expect(store.flaggedIds()).toEqual(["12"]);
});

test("a held issue closing while flagged clears the flag with an 'issue closed' answer by hub", () => {
  const { store } = setup();
  store.ask("12", ASK);
  const r = putIssue(store, 12, { state: "CLOSED", closedAt: "2026-11-27T09:00:00Z" });
  expect(r.issue.needsYou).toBeNull();
  expect(r.flagCleared).toBe(true);
  expect(last(r.issue.comments)).toMatchObject({ kind: "answer", author: "hub", body: "issue closed", local: true });
});

test("a search row that closes a flagged issue clears the flag the same way", () => {
  const { store } = setup();
  store.ask("12", ASK);
  const gh = ghIssue(12, { state: "CLOSED", closedAt: "2026-11-27T09:00:00Z" });
  const r = store.applyListed(listed(gh, { status: "Ready" }))!;
  expect(r.changed).toBe(true);
  expect(r.flagCleared).toBe(true);
  expect(r.issue.needsYou).toBeNull();
  expect(last(r.issue.comments)).toMatchObject({ kind: "answer", author: "hub", body: "issue closed", local: true });
  expect(store.applyListed(listed(gh, { status: "Ready" }))!.flagCleared).toBe(false);
});
