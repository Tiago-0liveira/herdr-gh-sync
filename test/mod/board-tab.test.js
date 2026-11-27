import { expect, test } from "bun:test";
import { buttonView, buttonClick, panelState, boardTabAction, newBoardTab, panelsWithIssues, PANEL_CHILD, BOARD_TAB } from "../../mod/lib/board-tab.js";
import { screenBreakpoint, detailPane } from "../../mod/lib/layout.js";
import { buttonStatus } from "../../mod/lib/board-tab.js";
import { headerView } from "../../mod/lib/view.js";
import { keyAction } from "../../mod/lib/keys.js";

test("buttonStatus turns the button copy's last poll into buttonView's inputs", () => {
  expect(buttonStatus({ cfg: null })).toEqual({ connection: "signedOut", needsYou: 0, questions: 0, permission: 0, sync: null });
  expect(buttonStatus({ cfg: {}, meta: { me: { needsYou: ["3", "L-2"] } }, sync: { paused: null } })).toEqual({ connection: "live", needsYou: 2, questions: 2, permission: 0, sync: { paused: null } });
  expect(buttonStatus({ cfg: {}, error: "unreachable" })).toMatchObject({ connection: "unreachable", needsYou: 0 });
  expect(buttonStatus({ cfg: {}, error: "refused" }).connection).toBe("refused");
});

test("buttonStatus counts the union of flagged and blocked issues", () => {
  expect(buttonStatus({ cfg: {}, meta: { me: { needsYou: ["12"] } } }, { blocked: ["12", "13"] }).needsYou).toBe(2);
});

test("the panel's list header has a Board button (it opens the Board tab)", () => {
  const h = (o) => headerView({ view: { kind: "board" }, bp: "default", h: 900, filtersActive: 0, sync: null, connection: "live", boardButton: true, ...o });
  expect(h({}).icons).toEqual(["filter", "boardTab", "settings"]); // no New issue "+"
  expect(h({ bp: "wide" }).icons).toEqual(["boardTab", "settings"]);
  expect(h({ view: { kind: "issue", id: "1" } }).icons).not.toContain("boardTab");
  expect(h({ boardButton: false }).icons).not.toContain("boardTab");
});

import { commandAction } from "../../mod/lib/nav.js";
test("the herdr-gh-sync.board command opens the Board tab from the panel copy only", () => {
  expect(commandAction("board", "main")).toEqual({ kind: "boardTab" });
  expect(commandAction("board", "board")).toBeNull();
  expect(commandAction("board", "split")).toBeNull();
});

test("B opens the Board tab and ⇧T toggles the Board tab's view", () => {
  const k = (ks) => keyAction({ kind: "board" }, { keystroke: ks });
  expect(k("shift-b")).toBe("boardTab");
  expect(k("shift-t")).toBe("toggleView");
});

const LAYOUT = (hidden, active) => ({ id: "root", type: "row", children: [{ id: "work", type: "column", children: [
  { id: "panel", type: "column", hidden, children: [{ id: "panel-body", type: "stack", active, children: [{ id: "files" }, { id: "changes" }, { id: "issues" }] }] }] }] });

test("panelState reads panel and panel-body from layout()", () => {
  expect(panelState(LAYOUT(false, "issues"))).toEqual({ panelShown: true, active: "issues" });
  expect(panelState(LAYOUT(true, "issues"))).toEqual({ panelShown: false, active: "issues" });
  expect(panelState(null)).toEqual({ panelShown: false, active: null });
});

const live = { connection: "live", sync: { paused: null } };
test("the button is on only when the panel is shown with our child active", () => {
  expect(buttonView({ panelShown: true, active: PANEL_CHILD, needsYou: 0, ...live }).on).toBe(true);
  expect(buttonView({ panelShown: true, active: "files", needsYou: 0, ...live }).on).toBe(false);
  expect(buttonView({ panelShown: false, active: PANEL_CHILD, needsYou: 0, ...live }).on).toBe(false);
  expect(buttonView({ panelShown: true, active: PANEL_CHILD, needsYou: 0, ...live }).label).toBe("Issues");
});
test("the badge is the needs-you count, or null at 0", () => {
  expect(buttonView({ panelShown: false, active: null, needsYou: 2, ...live }).badge).toBe(2);
  expect(buttonView({ panelShown: false, active: null, needsYou: 0, ...live }).badge).toBeNull();
});
test("the dot reads down when the hub is unreachable and paused when GitHub is paused; a count wins", () => {
  const v = (o) => buttonView({ panelShown: false, active: null, needsYou: 0, ...o });
  expect(v({ connection: "unreachable", sync: null }).dot).toBe("down");
  expect(v({ connection: "live", sync: { paused: { since: "x", reason: "unreachable", banner: "GitHub sync paused since x, 2 changes waiting" } } }).dot).toBe("paused");
  expect(v({ connection: "live", sync: { paused: null } }).dot).toBeNull();
  expect(v({ connection: "unreachable", sync: null, needsYou: 1 }).dot).toBeNull();
  expect(v({ connection: "signedOut", sync: null, needsYou: 3 })).toMatchObject({ badge: null, dot: null, tooltip: "Issues · not signed in" });
});
test("the tooltip says how many need you, and why (pane-design v3 \"Needs you everywhere else\")", () => {
  expect(buttonView({ panelShown: false, active: null, needsYou: 2, questions: 1, permission: 1, ...live }).tooltip).toBe("Issues · 2 need you: 1 question, 1 waiting for permission");
  expect(buttonView({ panelShown: false, active: null, needsYou: 1, questions: 1, permission: 0, ...live }).tooltip).toBe("Issues · 1 needs you: 1 question");
  expect(buttonView({ panelShown: false, active: null, needsYou: 3, questions: 3, permission: 0, ...live }).tooltip).toBe("Issues · 3 need you: 3 questions");
  expect(buttonView({ panelShown: false, active: null, needsYou: 2, ...live }).tooltip).toBe("Issues · 2 need you");
  // The pane's own words, not the hub's log text.
  const since = new Date(2026, 10, 27, 15, 2).toISOString();
  expect(buttonView({ panelShown: false, active: null, needsYou: 0, connection: "live", sync: { paused: { since, reason: "unreachable", banner: "GitHub sync paused since 15:02, 3 changes waiting" } } }).tooltip).toBe("GitHub fetch paused since 15:02");
});
test("a click hides the panel when on, and selects our child then shows the panel when off", () => {
  expect(buttonClick(true)).toEqual([["layout.hide", { id: "panel" }]]);
  expect(buttonClick(false)).toEqual([["layout.select", { stack: "panel-body", child: PANEL_CHILD }], ["layout.show", { id: "panel" }]]);
});

test("boardTabAction focuses a live registered tab", () => {
  expect(boardTabAction({ sp1: "tb2" }, "sp1", ["tb1", "tb2"])).toEqual({ kind: "focus", tab: "tb2" });
});
test("boardTabAction creates one when none is registered for the space", () => {
  expect(boardTabAction({ sp2: "tb9" }, "sp1", ["tb1"])).toEqual({ kind: "create", spec: BOARD_TAB });
  expect(boardTabAction(null, "sp1", [])).toEqual({ kind: "create", spec: BOARD_TAB });
  expect(BOARD_TAB).toEqual({ name: "Issue board", mod: "herdr-gh-sync", props: { board: true }, focus: true });
});
test("boardTabAction recreates when the registered tab was closed by hand", () => {
  expect(boardTabAction({ sp1: "tbGone" }, "sp1", ["tb1"])).toEqual({ kind: "create", spec: BOARD_TAB });
});
test("newBoardTab finds the tab tab.new made: new in that space, holding our mod pane", () => {
  const spaces = [{ id: "sp1", tabs: [{ id: "tb1" }, { id: "tb5" }, { id: "tb6" }] }, { id: "sp2", tabs: [{ id: "tb7" }] }];
  const panes = [{ pane: "p1", tab: "tb5", mod: "other", terminal: null }, { pane: "p2", tab: "tb6", mod: "herdr-gh-sync", terminal: null }, { pane: "p3", tab: "tb7", mod: "herdr-gh-sync", terminal: null }];
  expect(newBoardTab(["tb1"], "sp1", spaces, panes)).toBe("tb6");
  expect(newBoardTab(["tb1", "tb6"], "sp1", spaces, panes)).toBeNull();
});
test("panelsWithIssues appends issues once, keeping what's there", () => {
  expect(panelsWithIssues(undefined)).toEqual(["files", "changes", "issues"]);
  expect(panelsWithIssues(["changes"])).toEqual(["changes", "issues"]);
  expect(panelsWithIssues(["files", "issues"])).toBeNull(); // nothing to write
});

test("the panel copy never takes the board breakpoint", () => {
  expect(screenBreakpoint(1600, "main", "board")).toBe("wide");
  expect(screenBreakpoint(340, "main", "board")).toBe("default");
  expect(screenBreakpoint(1600, "board", "board")).toBe("board");
});
test("detailPane is null below 1100, else clamp(w × 0.32, 420, 520)", () => {
  expect(detailPane(1099)).toBeNull();
  expect(detailPane(1100)).toBe(420);
  expect(detailPane(1500)).toBe(480);
  expect(detailPane(2400)).toBe(520);
});

test("no copy takes a settings:<tab> command any more (the gear is back in the Board tab's own row)", () => {
  expect(commandAction("settings:tbA", "board", { tab: "tbA" })).toBeNull();
  expect(commandAction("settings:tbA", "main", { tab: "tbA" })).toBeNull();
});

import { buttonBlockPx, BUTTON_RIGHT_PAD } from "../../mod/lib/board-tab.js";
test("the Issues block is the measured button plus Herdr's 10 px bar padding, resized only when that changes", () => {
  expect(BUTTON_RIGHT_PAD).toBe(10);
  // on_size_change reports device px: 101 at zoom 1.4 is a 72 px button, so an 82 px block.
  expect(buttonBlockPx({ width: 101, height: 36 }, 1.4, 92)).toBe(82);
  expect(buttonBlockPx({ width: 101, height: 36 }, 1.4, 82)).toBeNull();
  expect(buttonBlockPx({ width: 130, height: 36 }, 1.4, 82)).toBe(103); // a badge widens it
  expect(buttonBlockPx({ width: 0, height: 0 }, 1.4, 82)).toBeNull(); // not laid out yet
});
import { issuesBlockPx } from "../../mod/lib/board-tab.js";
test("the block's current width comes from layout()", () => {
  expect(issuesBlockPx({ id: "root", children: [{ id: "tabs-row", children: [{ id: "issues-button", size: { px: 82 } }] }] })).toBe(82);
  expect(issuesBlockPx({ id: "root", children: [] })).toBeNull();
});
test("buttonStatus adds blocked agents to the hub's needs-you ids once each; the badge pref can turn it off", () => {
  expect(buttonStatus({ cfg: {}, meta: { me: { needsYou: ["3"] } }, sync: null }, { blocked: ["3", "24"] })).toMatchObject({ needsYou: 2, questions: 1, permission: 1 });
  expect(buttonStatus({ cfg: {}, meta: { me: { needsYou: ["3"] } }, sync: null }, { blocked: ["24"], badge: "nothing" }).needsYou).toBe(0);
});

test("copyShown: each copy decides from Herdr's own state", async () => {
  const { copyShown } = await import("../../mod/lib/board-tab.js");
  const tab = (id, active) => ({ id, active });
  const spaces = [{ id: "s1", active: true, tabs: [tab("t1", true), tab("t2", false)] }, { id: "s2", active: false, tabs: [tab("t3", true)] }];
  const lay = (hidden, active) => ({ id: "root", children: [{ id: "panel", hidden, children: [{ id: "panel-body", active, children: [] }] }] });
  // Board tab: its tab is the active tab of the active Space.
  expect(copyShown("board", { spaces, boardTabId: "t1" })).toBe(true);
  expect(copyShown("board", { spaces, boardTabId: "t2" })).toBe(false); // not the shown tab
  expect(copyShown("board", { spaces, boardTabId: "t3" })).toBe(false); // shown tab of a Space that isn't shown
  expect(copyShown("board", { spaces, boardTabId: null })).toBeNull(); // unknown: the caller falls back
  // Panel: the right panel is shown and panel-body shows issues.
  expect(copyShown("main", { layout: lay(false, "issues") })).toBe(true);
  expect(copyShown("main", { layout: lay(true, "issues") })).toBe(false);
  expect(copyShown("main", { layout: lay(false, "files") })).toBe(false);
  expect(copyShown("main", { layout: null })).toBeNull();
  // Split: one of this mod's split panes sits in the shown tab.
  const panes = [{ pane: "p1", terminal: null, mod: "herdr-gh-sync", tab: "t2" }, { pane: "p2", terminal: "x", tab: "t1" }];
  expect(copyShown("split", { spaces, panes, boardTabId: null })).toBe(false);
  expect(copyShown("split", { spaces, panes: [...panes, { pane: "p3", terminal: null, mod: "herdr-gh-sync", tab: "t1" }] })).toBe(true);
  expect(copyShown("split", { spaces, panes: [{ pane: "p4", terminal: null, mod: "herdr-gh-sync", tab: "t1" }], boardTabs: ["t1"] })).toBe(false); // that pane is the Board tab's
});
