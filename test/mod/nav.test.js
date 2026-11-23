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

test("Done starts folded", () => expect(createNav().board.folds.has("Done")).toBe(true));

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

import { boardRows, moveSelection, headerKey, newStatus } from "../../mod/lib/nav.js";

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
  m.applySnapshot([hubIssue(1, { fields: { Priority: "P2" } }), hubIssue(2, { fields: { Priority: "P0" } }), hubIssue(3)], META);
  const rows = boardRows(m.sections({}, parseSort("priority:asc")), new Set());
  const walk = [];
  let sel = moveSelection(rows, null, "down");
  for (let i = 0; i < 3; i++) { walk.push(sel); sel = moveSelection(rows, sel, "down"); }
  expect(walk).toEqual(["2", "1", "3"]);
  expect(moveSelection(rows, "3", "up")).toBe("1");
});

test("newStatus: an issue row gives its real Status, the synthetic Needs you header gives none, other headers their status", () => {
  const issue = { id: "5", fields: { Status: "In progress" } };
  const rows = boardRows([{ status: "Needs you", needsYou: true, count: 1, issues: [issue] }, { status: "Ready", count: 0, issues: [] }], new Set());
  expect(newStatus(rows[0])).toBeNull();
  expect(newStatus(rows[1])).toBe("In progress");
  expect(newStatus(rows[2])).toBe("Ready");
  expect(newStatus(undefined)).toBeNull();
});

test("the row menu opens the issue and its first PR on github.com", async () => {
  const { rowMenuSpec } = await import("../../mod/lib/nav.js");
  const opts = (i) => rowMenuSpec(i, "o/r").groups[0].options;
  const withPr = hubIssue(12, { prs: [{ number: 57, url: "https://github.com/o/r/pull/57", title: "t", state: "OPEN" }] });
  expect(opts(withPr).map((o) => o.value).slice(-4)).toEqual(["copyLink", "github", "githubPr", "close"]);
  expect(opts(withPr).find((o) => o.value === "github")).toEqual({ value: "github", text: "Open issue on github.com", icon: "external-link", key: "g" });
  expect(opts(withPr).find((o) => o.value === "githubPr")).toEqual({ value: "githubPr", text: "Open PR #57 on github.com", icon: "git-pull-request", key: "⇧G" });
  expect(opts(hubIssue(12)).map((o) => o.value)).not.toContain("githubPr");
  expect(opts(hubIssue(12)).map((o) => o.value)).toContain("github");
  const local = opts(hubIssue("L-3", { number: null, prs: [{ number: 1, url: "u", title: "t", state: "OPEN" }] })).map((o) => o.value);
  expect(local).not.toContain("github");
  expect(local).not.toContain("githubPr");
});
