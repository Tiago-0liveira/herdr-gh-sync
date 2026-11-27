import { expect, test } from "bun:test";
import { createNav, createPicks, afterRender, copyRole, commandAction, openAction } from "../../mod/lib/nav.js";
import { issueView } from "../../mod/lib/view.js";
import { hubIssue } from "./fixtures.js";

test("board → issue → issue → back → back returns to the board with its selection", () => {
  const nav = createNav();
  expect(nav.top()).toEqual({ kind: "board" });
  nav.board.selection = "12";
  nav.board.folds.add("Ready");
  nav.board.scroll = 340;
  nav.push({ kind: "issue", id: "12" });
  nav.push({ kind: "issue", id: "13" });
  expect(nav.top()).toEqual({ kind: "issue", id: "13" });
  expect(nav.depth).toBe(3);
  nav.back();
  expect(nav.top()).toEqual({ kind: "issue", id: "12" });
  nav.back();
  expect(nav.top()).toEqual({ kind: "board" });
  expect(nav.board.selection).toBe("12");
  expect(nav.board.folds.has("Ready")).toBe(true);
  expect(nav.board.scroll).toBe(340);
  nav.back();
  expect(nav.top()).toEqual({ kind: "board" }); // the board is the floor
});

test("pushing the issue already on top doesn't stack it twice", () => {
  const nav = createNav();
  nav.push({ kind: "issue", id: "12" });
  nav.push({ kind: "issue", id: "12" });
  expect(nav.depth).toBe(2);
});

test("nothing starts folded in the nav: Done is unfolded and Archive's fold is saved per person", () => expect(createNav().board.folds.size).toBe(0));

test("a draft survives a breakpoint change", () => {
  const nav = createNav();
  nav.push({ kind: "issue", id: "12" });
  nav.setDraft("12", "title", "New tit");
  const i = hubIssue(12);
  issueView(i, { bp: "default", h: 900 });
  issueView(i, { bp: "board", h: 900 }); // the tree is rebuilt for the new breakpoint
  expect(nav.draft("12", "title")).toBe("New tit");
  expect(nav.draft("12", "body")).toBeUndefined();
  nav.clearDraft("12", "title");
  expect(nav.draft("12", "title")).toBeUndefined();
});

test("drafts survive leaving the issue and coming back", () => {
  const nav = createNav();
  nav.push({ kind: "issue", id: "12" });
  nav.setDraft("12", "comment", "half a thought");
  nav.back();
  nav.push({ kind: "issue", id: "12" });
  expect(nav.draft("12", "comment")).toBe("half a thought");
});

test("a pick result is applied once, only by the copy that asked", () => {
  const docked = createPicks("docked-1"), split = createPicks("split-2");
  const nonce = docked.request("status", "12", 4, "Status");
  const shared = { nonce, owner: "docked-1", value: "Ready" };
  expect(split.accept(shared)).toBeNull();
  expect(docked.accept(shared)).toEqual({ kind: "status", issue: "12", version: 4, field: "Status", value: "Ready" });
  expect(docked.accept(shared)).toBeNull(); // a re-render with the same shared value
  expect(docked.accept(null)).toBeNull();
  expect(docked.accept({ nonce: "other", owner: "docked-1", value: "x" })).toBeNull();
});

test("nonces are unique per request", () => {
  const p = createPicks("a");
  expect(p.request("status", "1", 1, "Status")).not.toBe(p.request("status", "1", 1, "Status"));
});

// Herdr's phase rules, measured live on 20 Nov (a probe mod opened with mod.open): a cx.spawn body runs at
// once, still in the caller's phase, until its first await; cx.notify() throws in the render phase; after
// any await (null, cx.sleep(0)) the body is in the task phase and may notify.
function fakeHerdr() {
  const h = { phase: "none", notified: 0, task: null };
  const cx = {
    notify() { if (h.phase === "render") throw new Error("cx.notify() is not allowed during the `render` phase"); h.notified++; },
    spawn(body) { h.task = Promise.resolve(body(cx)); return {}; }, // calls body at once and adopts its promise
    sleep: (ms = 0) => new Promise((r) => setTimeout(r, ms)),
  };
  h.render = (fn) => { h.phase = "render"; try { fn(cx); } finally { h.phase = "task"; } };
  return h;
}

test("the fake matches Herdr: a spawn started in render that notifies before its first await rejects", async () => {
  const h = fakeHerdr();
  h.render((cx) => cx.spawn(async (cx) => { cx.notify(); }));
  await expect(h.task).rejects.toThrow("not allowed during the `render` phase");
  expect(h.notified).toBe(0);
});

// The picker bug (docs/bugs/2026-11-19-pickers-dont-apply.md): takePicks spawned applyPick from render, so
// write() reached `this.saving = true; cx.notify()` in the render phase and threw before its PATCH.
test("afterRender runs the work out of the render phase, so it can notify, then redraws once", async () => {
  const h = fakeHerdr();
  const phases = [];
  h.render((cx) => afterRender(cx, async (cx) => { phases.push(h.phase); cx.notify(); }));
  expect(phases).toEqual([]); // nothing of the work ran while rendering
  await h.task;
  expect(phases).toEqual(["task"]);
  expect(h.notified).toBe(2); // the work's own notify, then afterRender's redraw
});

import * as navLib from "../../mod/lib/nav.js";
import { boardRows, moveSelection, headerKey, shownRows } from "../../mod/lib/nav.js";

const secs = [
  { status: "Backlog", count: 2, issues: [{ id: "1" }, { id: "2" }] },
  { status: "Ready", count: 0, issues: [] },
  { status: "In progress", count: 1, issues: [{ id: "3" }] },
  { status: "Done", count: 2, issues: [{ id: "8" }, { id: "9" }] },
];

test("boardRows: headers, issues, 'No issues' for empty unfolded sections; folded sections show only their header", () => {
  const rows = boardRows(secs, new Set(["Done"]));
  expect(rows.map((r) => r.key)).toEqual([headerKey("Backlog"), "1", "2", headerKey("Ready"), "empty:Ready", headerKey("In progress"), "3", headerKey("Done")]);
  expect(rows.find((r) => r.key === "3")).toMatchObject({ kind: "issue", status: "In progress" });
});

test("moveSelection walks issues across sections and skips folded ones", () => {
  const rows = boardRows(secs, new Set(["Done"]));
  expect(moveSelection(rows, null, "down")).toBe("1");
  expect(moveSelection(rows, "2", "down")).toBe("3");
  expect(moveSelection(rows, "3", "down")).toBe("3");
  expect(moveSelection(rows, "3", "up")).toBe("2");
  expect(moveSelection(rows, "1", "up")).toBe("1");
  expect(moveSelection(rows, "2", "first")).toBe("1");
  expect(moveSelection(rows, "1", "last")).toBe("3");
  expect(moveSelection(rows, null, "up")).toBe("3");
});

test("← on a row jumps to its header; ↓ from a header goes to the next issue", () => {
  const rows = boardRows(secs, new Set());
  expect(moveSelection(rows, "3", "left")).toBe(headerKey("In progress"));
  expect(moveSelection(rows, headerKey("In progress"), "down")).toBe("3");
  expect(moveSelection(rows, headerKey("Done"), "up")).toBe("3");
});

test("boardRows: an empty Needs you is its header only; a limit shows the first n and a Show N more row", () => {
  const rows = boardRows([{ status: "Needs you", count: 0, issues: [] }, { status: "Archive", count: 3, issues: [{ id: "7" }, { id: "8" }, { id: "9" }] }], new Set(), { limits: { Archive: 2 } });
  expect(rows.map((r) => r.key)).toEqual([headerKey("Needs you"), headerKey("Archive"), "7", "8", "more:Archive"]);
  expect(rows.at(-1)).toMatchObject({ kind: "more", status: "Archive", text: "Show 1 more" });
  expect(moveSelection(rows, "8", "down")).toBe("8"); // the more row isn't an issue
});

test("a selection that left the board starts over at the top", () => {
  expect(moveSelection(boardRows(secs, new Set()), "77", "down")).toBe("1");
});

test("a multi-select popup can send several results under one nonce; each seq applies once", () => {
  const p = createPicks("a");
  const nonce = p.request("filter", null, null, "label", { multi: true });
  expect(p.accept({ nonce, owner: "a", seq: 1, value: ["bug"] })).toMatchObject({ value: ["bug"] });
  expect(p.accept({ nonce, owner: "a", seq: 1, value: ["bug"] })).toBeNull();
  expect(p.accept({ nonce, owner: "a", seq: 2, value: ["bug", "ui"] })).toMatchObject({ value: ["bug", "ui"] });
});

test("a copy's props come from props() (where Herdr puts overlay and split props), not init's argument", () => {
  expect(copyRole({ block: true }, () => ({ menu: "filter", overlay: 3 }))).toEqual({ role: "menu", props: { menu: "filter", overlay: 3 } });
  expect(copyRole(undefined, () => ({ dialog: "new" })).role).toBe("dialog");
  expect(copyRole({}, () => ({ issue: 18 })).role).toBe("split");
  expect(copyRole(undefined, () => null)).toEqual({ role: "main", props: {} });
});

test("copyRole reads the button and board roles, in the order menu, dialog, button, board, split, main", () => {
  const role = (p) => copyRole(undefined, () => p).role;
  expect(role({ button: true })).toBe("button");
  expect(role({ board: true })).toBe("board");
  expect(role({ menu: "x", button: true })).toBe("menu");
  expect(role({ dialog: "new", board: true })).toBe("dialog");
  expect(role({ button: true, board: true })).toBe("button");
  expect(role({ board: true, issue: 3 })).toBe("board");
  expect(role({ issue: 3 })).toBe("split");
  expect(role({})).toBe("main");
});

test("commandAction opens an issue in the panel and board copies only", () => {
  expect(commandAction("open:12", "main")).toEqual({ kind: "open", id: "12" });
  expect(commandAction("open:12", "board")).toEqual({ kind: "open", id: "12" });
  for (const r of ["split", "button", "menu", "dialog"]) expect(commandAction("open:12", r)).toBeNull();
  expect(commandAction("focus", "main")).toEqual({ kind: "focus" });
  expect(commandAction("frobnicate", "main")).toBeNull();
  expect(commandAction("open", "main")).toBeNull();
});

// Herdr hands nextCommand() only the text after "herdr-gh-sync." in the command's name: a command's
// args object never arrives (`herdr-app do herdr-gh-sync.open '{"issue":"1"}'` delivers "open").
test("the open action carries the issue in the command name, because its args never reach nextCommand", () => {
  const a = openAction("21");
  expect(a).toEqual({ name: "herdr-gh-sync.open:21" });
  const delivered = a.name.slice("herdr-gh-sync.".length);
  expect(commandAction(delivered, "main")).toEqual({ kind: "open", id: "21" });
  expect(commandAction("open", "main")).toBeNull(); // what the args-object form delivers
});

import { createModel } from "../../mod/lib/model.js";
import { parseSort } from "../../mod/lib/sort.js";
import { META } from "./fixtures.js";

test("navigation follows sorted rows", () => {
  const m = createModel({ me: "tiago" });
  m.applySnapshot([hubIssue(1, { fields: { title: "b" } }), hubIssue(2, { fields: { title: "a" } }), hubIssue(3, { fields: { title: "c" } })], META);
  const rows = boardRows(m.sections({}, parseSort("title:asc")), new Set());
  const walk = [];
  let sel = moveSelection(rows, null, "down");
  for (let i = 0; i < 3; i++) { walk.push(sel); sel = moveSelection(rows, sel, "down"); }
  expect(walk).toEqual(["2", "1", "3"]);
  expect(moveSelection(rows, "3", "up")).toBe("1");
});

test("the editing helpers are gone", () => {
  for (const name of ["pickerSpec", "pickPatch", "resolveStale", "staleNote", "linkKinds", "issueSearchSpec", "workerAction", "pushErrorToast", "newStatus"]) expect(navLib[name]).toBeUndefined();
});

test("the row menu is read-only: open, open beside, copy link and github.com; Start first when startable", async () => {
  const { rowMenuSpec } = await import("../../mod/lib/nav.js");
  const values = (spec) => spec.groups.map((g) => g.options.map((o) => o.value));
  expect(values(rowMenuSpec(hubIssue(12), "o/r"))).toEqual([["open", "openBeside", "copyLink", "github"]]);
  expect(rowMenuSpec(hubIssue(12), "o/r").groups[0].options.find((o) => o.value === "github")).toEqual({ value: "github", text: "Open issue on github.com", icon: "external-link", key: "g" });
  const ready = hubIssue(12, { fields: { Status: "Ready" } });
  expect(values(rowMenuSpec(ready, "o/r", { subtitle: "claude-code" }))).toEqual([["start"], ["open", "openBeside", "copyLink", "github"]]);
  expect(rowMenuSpec(ready, "o/r", { subtitle: "claude-code" }).groups[0].options[0]).toMatchObject({ value: "start", text: "Start with agent", key: "s", sub: "claude-code" });
  // A started (claimed) issue has no Start; nothing in the menu edits GitHub.
  const claimed = hubIssue(12, { fields: { Status: "Ready", Worker: "mbp/claude-1" }, claim: { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T12:00:00Z", host: null, terminal: null } });
  expect(values(rowMenuSpec(claimed, "o/r", { subtitle: "x" }))).toEqual([["open", "openBeside", "copyLink", "github"]]);
});

test("shownRows: with Archive unfolded and 12 archived, only the 10 shown are navigable; show more raises it", () => {
  const archive = { status: "Archive", count: 12, issues: Array.from({ length: 12 }, (_, k) => ({ id: `a${k + 1}` })) };
  const secs2 = [{ status: "Needs you", count: 0, issues: [] }, { status: "Ready", count: 1, issues: [{ id: "1" }] }, archive];
  const ids = (rows) => rows.filter((r) => r.kind === "issue").map((r) => r.key);
  const rows = shownRows(secs2, new Set());
  expect(ids(rows)).toEqual(["1", ...Array.from({ length: 10 }, (_, k) => `a${k + 1}`)]);
  expect(moveSelection(rows, "a10", "down")).toBe("a10"); // #11 isn't drawn, so j can't reach it
  expect(moveSelection(rows, "a1", "last")).toBe("a10");
  expect(ids(shownRows(secs2, new Set(), 20))).toHaveLength(13);
  expect(ids(shownRows(secs2, new Set(["Archive"])))).toEqual(["1"]);
});
