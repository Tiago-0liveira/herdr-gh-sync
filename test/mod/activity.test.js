import { expect, test } from "bun:test";
import { activityState, activityCheck, PING_EVERY_MS } from "../../mod/lib/activity.js";

const rows = [
  { spaceId: "s1", kind: "repo", repo: "t/app", active: true },
  { spaceId: "s2", kind: "repo", repo: "t/app", active: false },
  { spaceId: "s3", kind: "repo", repo: "t/lib", active: false },
  { spaceId: "s4", kind: "notRepo", active: false },
];
const state = (o = {}) => activityState({
  rows: o.rows ?? rows,
  focused: o.focused === undefined ? { space: "s1", pane: "p1", terminal: "t1" } : o.focused,
  agents: o.agents ?? [],
});
const NOW = 10_000_000;

test("activityState: the shown Space, where focus is, and which Spaces have a working agent", () => {
  const s = state({ agents: [{ space: "s3", status: "working" }, { space: "s2", status: "idle" }] });
  expect(s).toEqual({ shown: "s1", focus: "s1/p1/t1", working: ["s3"], repoOf: { s1: "t/app", s2: "t/app", s3: "t/lib" } });
});

test("pane load counts the shown repo, at once", () => {
  const r = activityCheck(null, state(), { now: NOW, lastPing: { "t/app": NOW - 1000 }, immediate: true });
  expect(r.ping).toEqual(["t/app"]);
  expect(r.snapshot).toEqual(state());
});

test("nothing changed and nothing working: no ping (a Space left on screen keeps nothing awake)", () => {
  expect(activityCheck(state(), state(), { now: NOW }).ping).toEqual([]);
});

test("switching the shown Space counts for the new Space's repo", () => {
  const prev = state();
  const cur = state({ rows: rows.map((r) => ({ ...r, active: r.spaceId === "s3" })), focused: { space: "s3", pane: "p9", terminal: "t9" } });
  expect(activityCheck(prev, cur, { now: NOW }).ping).toEqual(["t/lib"]);
});

test("focus moving to another terminal counts for that Space's repo", () => {
  const cur = state({ focused: { space: "s2", pane: "p2", terminal: "t2" } });
  expect(activityCheck(state(), cur, { now: NOW }).ping).toEqual(["t/app"]);
});

test("an agent working counts for its repo every check (state, not change)", () => {
  const s = state({ agents: [{ space: "s3", status: "working" }] });
  expect(activityCheck(s, s, { now: NOW }).ping).toEqual(["t/lib"]);
});

test("the used flag counts for the shown repo", () => {
  expect(activityCheck(state(), state(), { now: NOW, usedFlag: true }).ping).toEqual(["t/app"]);
});

test("a repo pinged under 5 minutes ago is dropped, unless immediate (shown repo only)", () => {
  const s = state({ agents: [{ space: "s3", status: "working" }] });
  const lastPing = { "t/app": NOW - 60_000, "t/lib": NOW - 60_000 };
  expect(activityCheck(s, s, { now: NOW, usedFlag: true, lastPing }).ping).toEqual([]);
  expect(activityCheck(s, s, { now: NOW, usedFlag: true, lastPing, immediate: true }).ping).toEqual(["t/app"]);
  expect(activityCheck(s, s, { now: NOW, usedFlag: true, lastPing: { "t/app": NOW - PING_EVERY_MS } }).ping.sort()).toEqual(["t/app", "t/lib"]);
});

test("only eligible repos (on, hub running) are pinged", () => {
  const s = state({ agents: [{ space: "s3", status: "working" }] });
  expect(activityCheck(null, s, { now: NOW, eligible: ["T/LIB"] }).ping).toEqual(["t/lib"]);
});

test("a shown Space that isn't a repo pings nothing", () => {
  const r = rows.map((x) => ({ ...x, active: x.spaceId === "s4" }));
  expect(activityCheck(null, state({ rows: r, focused: { space: "s4", pane: "p", terminal: null } }), { now: NOW, usedFlag: true, immediate: true }).ping).toEqual([]);
});

test("activity inside the 5-minute spacing waits as pending and goes out at the first check after it (final review M1)", () => {
  const lastPing = { "t/app": NOW - 60_000 };
  const r = activityCheck(state(), state(), { now: NOW, usedFlag: true, lastPing });
  expect(r.ping).toEqual([]);
  expect(r.pending).toEqual(["t/app"]);
  const later = activityCheck(state(), state(), { now: NOW + PING_EVERY_MS, lastPing, pending: r.pending });
  expect(later.ping).toEqual(["t/app"]);
  expect(later.pending).toEqual([]);
});
