// Key → action per view (pane-design.md §11; v3 "Keys" removed n, the field pickers, e, b and ⇧G). Keystrokes are GPUI's spelling ("shift-enter", "cmd-[").

const BOARD = {
  down: "down", j: "down", up: "up", k: "up", left: "left", h: "left", right: "right",
  home: "first", end: "last", enter: "open", o: "open", "shift-enter": "openBeside", space: "fold",
  "/": "search", f: "filters",
  "cmd-,": "settings", escape: "escape", "shift-b": "boardTab", B: "boardTab", "shift-t": "toggleView", T: "toggleView", "shift-s": "sortMenu", S: "sortMenu",
  g: "github", "shift-a": "agents", A: "agents",
};
const ISSUE = {
  escape: "back", "cmd-[": "back", "[": "prev", "]": "next",
  "shift-enter": "openBeside", "cmd-,": "settings", g: "github",
};
const SETTINGS = { escape: "back", "cmd-[": "back" };
const EDITING = { escape: "cancel", "cmd-enter": "save" };

/** The action for a key, or null to let it through (Herdr's pane movement keys always go through). */
export function keyAction(view, event, { editing = false } = {}) {
  const ks = event.keystroke ?? event.key;
  if (/^ctrl-[hjkl]$/.test(ks)) return null;
  if (editing) return EDITING[ks] ?? null;
  const map = view.kind === "issue" ? ISSUE : view.kind === "settings" ? SETTINGS : BOARD;
  return map[ks] ?? null;
}
