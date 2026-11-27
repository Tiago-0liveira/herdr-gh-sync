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
  expect(h(1500).cycle).toMatch(/^Last cycle \d\d:\d\d · next \d\d:\d\d \(in 3m\)$/); // the hub only reads: nothing waits
  expect(h(1000)).toMatchObject({ count: null, cycle: "next 3m", searchW: 240, wrap: false });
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

import { logicalSize } from "../../mod/lib/layout.js";
test("on_size_change reports device px (zoom applied): measured 1386 × 1167 at zoom 1.4 is 990 × 834 logical", () => {
  expect(logicalSize({ width: 1386, height: 1167 }, 1.4)).toEqual({ width: 990, height: 834 });
  expect(logicalSize({ width: 340, height: 800 }, undefined)).toEqual({ width: 340, height: 800 });
});
test("the detail pane turns on only from the measured (logical) tab width", () => {
  const w = logicalSize({ width: 1386, height: 1167 }, 1.4).width;
  expect(boardBody({ w, view: { kind: "board" }, detailId: "4" }).detail).toBeNull();
  expect(boardBody({ w: logicalSize({ width: 2100, height: 900 }, 1.4).width, view: { kind: "board" }, detailId: "4" }).detail).toEqual({ id: "4", width: 480 });
});

test("with the detail pane open, columns may shrink to 200 before scrolling", () => {
  expect(columns(1100, 5, { min: 200 })).toMatchObject({ width: 210, scroll: false });
  expect(columns(1100, 5)).toMatchObject({ width: 220, scroll: true });
});

import { boardHeadsUpdate, titleBarShown, HEADS_KEY } from "../../mod/lib/board-tab.js";
test("with the hgs-pane title bar above it, the Board tab's own row drops the title and count but keeps the gear", () => {
  const h = boardHeaderView({ w: 1500, title: "hgs-sandbox", count: 32, sync: SYNC, now: NOW, titleBar: true });
  expect(h).toMatchObject({ title: null, count: null, searchW: 320, wrap: false });
  expect(h).not.toHaveProperty("settings"); // the gear always shows, right of New issue
  expect(h.cycle).toMatch(/^Last cycle/);
  expect(boardHeaderView({ w: 1500, title: "hgs-sandbox", count: 32, sync: SYNC, now: NOW })).toMatchObject({ title: "hgs-sandbox", count: "32 issues" });
});

const frame = (header, lone = true) => ({ type: "column", children: [{ id: "x", type: "block", content: { tab: "active", pane: { header, lone } } }] });
test("the title bar is there when the layout's tab frame always shows hgs-pane, also on a lone pane", () => {
  expect(titleBarShown(frame({ content: { mod: "hgs-pane" }, reveal: "always" }))).toBe(true);
  expect(titleBarShown(frame({ content: { mod: "hgs-pane" } }))).toBe(true);
  expect(titleBarShown(frame({ content: { mod: "pane" }, reveal: "always" }))).toBe(false);
  expect(titleBarShown(frame({ content: { mod: "hgs-pane" }, reveal: "hover" }))).toBe(false);
  expect(titleBarShown(frame({ content: { mod: "hgs-pane" } }, false))).toBe(false);
  expect(titleBarShown(null)).toBe(false);
});

test("the board copy reports its tab's title, count and connection to the header, only when they change", () => {
  expect(HEADS_KEY).toBe("herdr-gh-sync.boardHeads");
  const head = { title: "hgs-sandbox", count: 32, connection: "live" };
  expect(boardHeadsUpdate(undefined, "tbA", head)).toEqual({ tbA: head });
  expect(boardHeadsUpdate({ tbA: { ...head } }, "tbA", head)).toBeNull();
  expect(boardHeadsUpdate({ tbB: head }, "tbA", { ...head, count: 3 })).toEqual({ tbB: head, tbA: { ...head, count: 3 } });
  expect(boardHeadsUpdate({}, null, head)).toBeNull();
});

import { ownBoardTab } from "../../mod/lib/board-tab.js";
test("a rendering board copy is in the shown tab when that tab holds only our mod pane, and re-registers it", () => {
  const ours = { pane: "p1", terminal: null, mod: "herdr-gh-sync", tab: "tbNew" };
  const f = { space: "sp1", tab: "tbNew" };
  expect(ownBoardTab(f, [ours], { sp1: "tbOld" })).toEqual({ tab: "tbNew", registry: { sp1: "tbNew" } });
  expect(ownBoardTab(f, [ours], { sp1: "tbNew" })).toEqual({ tab: "tbNew", registry: null });
  expect(ownBoardTab(f, [ours, { pane: "p2", terminal: "t3", tab: "tbNew" }], {})).toBeNull(); // an "Open beside" split
  expect(ownBoardTab(f, [{ ...ours, mod: "files" }], {})).toBeNull();
  expect(ownBoardTab(null, [ours], {})).toBeNull();
});
