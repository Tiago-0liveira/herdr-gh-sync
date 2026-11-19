import { expect, test } from "bun:test";
import { headerKind, boardBarView, settingsCommand, BOARDS_KEY, HEADS_KEY, BOARD_MOD } from "../../mod-header/lib/kind.js";
import * as boardTab from "../../mod/lib/board-tab.js";

const REG = { sp1: "tbBoard", sp2: "tbOther" };
const boardPane = { pane: "p1", terminal: null, mod: "herdr-gh-sync", tab: "tbBoard", title: "herdr-gh-sync" };

test("our mod pane in a registered Board tab gets the board title bar", () => {
  expect(headerKind(boardPane, REG)).toBe("board");
});
test("terminals, other mods and our mod outside a Board tab keep Herdr's header", () => {
  expect(headerKind({ pane: "p2", terminal: "t4", tab: "tbBoard", title: "zsh" }, REG)).toBe("default");
  expect(headerKind({ ...boardPane, mod: "files" }, REG)).toBe("default");
  expect(headerKind({ ...boardPane, tab: "tbElse" }, REG)).toBe("default");
  expect(headerKind(boardPane, null)).toBe("default");
  expect(headerKind(null, REG)).toBe("default");
});

test("the title bar shows the project title and count in the secondary text", () => {
  expect(boardBarView({ title: "hgs-sandbox", count: 32, connection: "live" })).toEqual({
    icon: "mods/herdr-gh-sync/icons/issues.svg", title: "Issue board", sub: "· hgs-sandbox · 32 issues", dot: "live",
  });
  expect(boardBarView({ title: "hgs-sandbox", count: 1, connection: "live" }).sub).toBe("· hgs-sandbox · 1 issue");
  expect(boardBarView({ title: "hgs-sandbox", count: null, connection: "unreachable" })).toMatchObject({ sub: "· hgs-sandbox", dot: "unreachable" });
});
test("before the board copy reports, the title bar shows only its name and a connecting dot", () => {
  expect(boardBarView(undefined)).toMatchObject({ title: "Issue board", sub: null, dot: "connecting" });
});

test("the gear names its own tab in the command", () => {
  expect(settingsCommand("tbBoard")).toBe("herdr-gh-sync.settings:tbBoard");
});

test("the header copy and the board copy agree on the shared keys and the mod's name", () => {
  expect(BOARDS_KEY).toBe(boardTab.BOARDS_KEY);
  expect(HEADS_KEY).toBe(boardTab.HEADS_KEY);
  expect(BOARD_MOD).toBe(boardTab.BOARD_TAB.mod);
});
