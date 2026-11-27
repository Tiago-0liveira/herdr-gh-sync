import { expect, test } from "bun:test";
import { keyAction } from "../../mod/lib/keys.js";

const BOARD = { kind: "board" }, ISSUE = { kind: "issue", id: "12" }, SETTINGS = { kind: "settings" };
const k = (keystroke) => ({ keystroke, key: keystroke.split("-").at(-1) });
const on = (view, ks, editing = false) => keyAction(view, k(ks), { editing });

test("j/k move, Enter opens, ⇧Enter opens beside, / searches", () => {
  expect(on(BOARD, "j")).toBe("down");
  expect(on(BOARD, "down")).toBe("down");
  expect(on(BOARD, "k")).toBe("up");
  expect(on(BOARD, "up")).toBe("up");
  expect(on(BOARD, "enter")).toBe("open");
  expect(on(BOARD, "o")).toBe("open");
  expect(on(BOARD, "shift-enter")).toBe("openBeside");
  expect(on(BOARD, "/")).toBe("search");
  expect(on(BOARD, "f")).toBe("filters");
  expect(on(BOARD, "space")).toBe("fold");
  expect(on(BOARD, "left")).toBe("left");
  expect(on(BOARD, "h")).toBe("left");
  expect(on(BOARD, "right")).toBe("right");
  expect(on(BOARD, "home")).toBe("first");
  expect(on(BOARD, "end")).toBe("last");
  expect(on(BOARD, "cmd-,")).toBe("settings");
  expect(on(BOARD, "escape")).toBe("escape");
  expect(on(BOARD, "x")).toBeNull();
});

test("issue view keys", () => {
  expect(on(ISSUE, "escape")).toBe("back");
  expect(on(ISSUE, "cmd-[")).toBe("back");
  expect(on(ISSUE, "[")).toBe("prev");
  expect(on(ISSUE, "]")).toBe("next");
  expect(on(ISSUE, "shift-enter")).toBe("openBeside");
  expect(on(ISSUE, "j")).toBeNull();
});

test("no New issue, no field pickers, no editors, no PR key (pane-design v3 \"Removed keys\")", () => {
  expect(keyAction(BOARD, { keystroke: "n" })).toBeNull();
  for (const ks of ["n", "s", "a", "l"]) expect(on(BOARD, ks)).toBeNull();
  for (const ks of ["e", "b", "s", "a", "l", "z", "i", "cmd-enter"]) expect(on(ISSUE, ks)).toBeNull();
  for (const v of [BOARD, ISSUE]) for (const ks of ["shift-g", "G"]) expect(on(v, ks)).toBeNull();
});

test("settings: Esc goes back", () => expect(on(SETTINGS, "escape")).toBe("back"));

test("ctrl-h is never swallowed", () => {
  for (const ks of ["ctrl-h", "ctrl-j", "ctrl-k", "ctrl-l"]) for (const v of [BOARD, ISSUE, SETTINGS]) expect(on(v, ks)).toBeNull();
});

test("while an editor is focused only Esc and ⌘↵ act", () => {
  expect(on(ISSUE, "escape", true)).toBe("cancel");
  expect(on(ISSUE, "cmd-enter", true)).toBe("save");
  expect(on(ISSUE, "e", true)).toBeNull();
  expect(on(BOARD, "j", true)).toBeNull();
  expect(on(BOARD, "escape", true)).toBe("cancel");
});

test("other modifiers don't trigger letter actions", () => {
  expect(on(BOARD, "cmd-n")).toBeNull();
  expect(on(BOARD, "alt-s")).toBeNull();
});

test("⇧S opens the sort menu", () => {
  expect(keyAction({ kind: "board" }, { keystroke: "shift-s" })).toBe("sortMenu");
});

test("g and ⇧A open the issue on github.com and the Agents popup", () => {
  for (const kind of ["board", "issue"]) expect(keyAction({ kind }, { keystroke: "g" })).toBe("github");
  expect(keyAction({ kind: "board" }, { keystroke: "shift-a" })).toBe("agents");
  expect(keyAction({ kind: "board" }, { keystroke: "A" })).toBe("agents");
  expect(keyAction({ kind: "issue" }, { keystroke: "A" })).toBeNull();
  expect(keyAction({ kind: "issue" }, { keystroke: "shift-a" })).toBeNull();
});

// pane-design v3 "Keys": the ask keys on a selected Needs you card and in the issue view.
test("board keys: r replies, t jumps, d is Done, p peeks", () => {
  expect(on(BOARD, "r")).toBe("ask:reply");
  expect(on(BOARD, "t")).toBe("ask:terminal");
  expect(on(BOARD, "d")).toBe("ask:done");
  expect(on(BOARD, "p")).toBe("ask:peek");
});

test("issue keys: r t d p, digits 1–6 pick an option, c focuses the note; while a box is focused digits type", () => {
  expect(on(ISSUE, "r")).toBe("ask:reply");
  expect(on(ISSUE, "t")).toBe("ask:terminal");
  expect(on(ISSUE, "d")).toBe("ask:done");
  expect(on(ISSUE, "p")).toBe("ask:peek");
  expect(on(ISSUE, "c")).toBe("note");
  expect(on(ISSUE, "1")).toBe("ask:option:1");
  expect(on(ISSUE, "6")).toBe("ask:option:6");
  expect(on(ISSUE, "7")).toBeNull();
  expect(on(ISSUE, "1", true)).toBeNull();
  expect(on(BOARD, "1")).toBeNull();
});
