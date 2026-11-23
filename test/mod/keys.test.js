import { expect, test } from "bun:test";
import { keyAction } from "../../mod/lib/keys.js";

const BOARD = { kind: "board" }, ISSUE = { kind: "issue", id: "12" }, SETTINGS = { kind: "settings" };
const k = (keystroke) => ({ keystroke, key: keystroke.split("-").at(-1) });
const on = (view, ks, editing = false) => keyAction(view, k(ks), { editing });

test("j/k move, Enter opens, ⇧Enter opens beside, / searches, n new, s status", () => {
  expect(on(BOARD, "j")).toBe("down");
  expect(on(BOARD, "down")).toBe("down");
  expect(on(BOARD, "k")).toBe("up");
  expect(on(BOARD, "up")).toBe("up");
  expect(on(BOARD, "enter")).toBe("open");
  expect(on(BOARD, "o")).toBe("open");
  expect(on(BOARD, "shift-enter")).toBe("openBeside");
  expect(on(BOARD, "/")).toBe("search");
  expect(on(BOARD, "n")).toBe("new");
  expect(on(BOARD, "s")).toBe("pick:status");
  expect(on(BOARD, "a")).toBe("pick:assignees");
  expect(on(BOARD, "l")).toBe("pick:labels");
  expect(on(BOARD, "p")).toBe("pick:priority");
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
  expect(on(ISSUE, "e")).toBe("editTitle");
  expect(on(ISSUE, "b")).toBe("editBody");
  expect(on(ISSUE, "c")).toBe("compose");
  expect(on(ISSUE, "z")).toBe("pick:size");
  expect(on(ISSUE, "i")).toBe("pick:iteration");
  expect(on(ISSUE, "s")).toBe("pick:status");
  expect(on(ISSUE, "shift-enter")).toBe("openBeside");
  expect(on(ISSUE, "j")).toBeNull();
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

test("⇧S opens the sort menu; s stays the Status picker", () => {
  expect(keyAction({ kind: "board" }, { keystroke: "shift-s" })).toBe("sortMenu");
  expect(keyAction({ kind: "board" }, { keystroke: "s" })).toBe("pick:status");
});

test("g, ⇧G and ⇧A open the issue, its PR and the Agents popup", () => {
  for (const kind of ["board", "issue"]) {
    expect(keyAction({ kind }, { keystroke: "g" })).toBe("github");
    expect(keyAction({ kind }, { keystroke: "shift-g" })).toBe("githubPr");
    expect(keyAction({ kind }, { keystroke: "G" })).toBe("githubPr");
  }
  expect(keyAction({ kind: "board" }, { keystroke: "shift-a" })).toBe("agents");
  expect(keyAction({ kind: "board" }, { keystroke: "A" })).toBe("agents");
  expect(keyAction({ kind: "issue" }, { keystroke: "A" })).toBeNull();
  expect(keyAction({ kind: "issue" }, { keystroke: "shift-a" })).toBeNull();
  expect(keyAction({ kind: "board" }, { keystroke: "a" })).toBe("pick:assignees");
});
