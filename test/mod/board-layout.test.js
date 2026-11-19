import { expect, test } from "bun:test";
import { boardBody, boardHeaderView, takeOpen } from "../../mod/lib/board-tab.js";
import { columns } from "../../mod/lib/layout.js";

const SYNC = { lastCycle: { finishedAt: "2026-11-19T12:41:00Z" }, nextCycleAt: new Date(Date.parse("2026-11-19T12:41:00Z") + 3 * 60_000).toISOString(), queueLength: 3, errors: [], running: false };
const NOW = Date.parse("2026-11-19T12:41:00Z");

test("at ≥ 1100 an open issue goes in the detail pane beside the main view, which keeps the rest", () => {
  expect(boardBody({ w: 1500, view: { kind: "board" }, detailId: "21" })).toEqual({ kind: "main", detail: { id: "21", width: 480 }, mainWidth: 1020 });
  expect(boardBody({ w: 1500, view: { kind: "board" }, detailId: null })).toEqual({ kind: "main", detail: null, mainWidth: 1500 });
});
test("below 1100 there is no detail pane: the issue replaces the main view", () => {
  expect(boardBody({ w: 900, view: { kind: "board" }, detailId: "21" })).toEqual({ kind: "main", detail: null, mainWidth: 900 });
  expect(boardBody({ w: 900, view: { kind: "issue", id: "21" }, detailId: null })).toEqual({ kind: "issue", id: "21" });
  expect(boardBody({ w: 900, view: { kind: "settings" }, detailId: null })).toEqual({ kind: "settings" });
});

test("the Board tab header drops the count and long cycle words below 1100, and narrows search", () => {
  const h = (w) => boardHeaderView({ w, title: "hgs-sandbox", count: 32, sync: SYNC, now: NOW });
  expect(h(1500)).toMatchObject({ title: "hgs-sandbox", count: "32 issues", searchW: 320, wrap: false });
  expect(h(1500).cycle).toMatch(/^Last cycle \d\d:\d\d · next \d\d:\d\d \(in 3m\) · 3 changes waiting$/);
  expect(h(1000)).toMatchObject({ count: null, cycle: "next 3m · 3 waiting", searchW: 240, wrap: false });
  expect(h(790)).toMatchObject({ searchW: 180, wrap: false });
  expect(h(740)).toMatchObject({ wrap: true });
  expect(boardHeaderView({ w: 1500, title: "x", count: 1, sync: null, now: NOW })).toMatchObject({ count: "1 issue", cycle: null });
});

test("the panel copy takes an \"Open in panel\" request once per nonce", () => {
  expect(takeOpen({ issue: "21", nonce: "a" }, null)).toEqual({ id: "21", nonce: "a" });
  expect(takeOpen({ issue: "21", nonce: "a" }, "a")).toBeNull();
  expect(takeOpen(null, "a")).toBeNull();
  expect(takeOpen({ issue: 7, nonce: "b" }, "a")).toEqual({ id: "7", nonce: "b" });
});
test("a panel copy starting late still takes a fresh request, but not a stale one from an earlier session", () => {
  expect(takeOpen({ issue: "21", nonce: "a", at: 1000 }, null, 5000)).toEqual({ id: "21", nonce: "a" });
  expect(takeOpen({ issue: "21", nonce: "a", at: 1000 }, null, 60_000)).toBeNull();
});

test("with the detail pane open, columns may shrink to 200 before scrolling", () => {
  expect(columns(1100, 5, { min: 200 })).toEqual({ width: 210, scroll: false });
  expect(columns(1100, 5)).toEqual({ width: 240, scroll: true });
});
