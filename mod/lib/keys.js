// Key → action per view (pane-design.md §11; v3 "Keys" removed n, the field pickers, e, b and ⇧G). Keystrokes are GPUI's spelling ("shift-enter", "cmd-[").

const BOARD = {
  down: "down", j: "down", up: "up", k: "up", left: "left", h: "left", right: "right",
  home: "first", end: "last", enter: "open", o: "open", "shift-enter": "openBeside", space: "fold",
  "/": "search", f: "filters",
  "cmd-,": "settings", escape: "escape", "shift-b": "boardTab", B: "boardTab", "shift-t": "toggleView", T: "toggleView", "shift-s": "sortMenu", S: "sortMenu",
  g: "github", "shift-a": "agents", A: "agents",
  // pane-design v3 "Keys": on a selected Needs you card (main.js ignores them elsewhere).
  r: "ask:reply", t: "ask:terminal", d: "ask:done", p: "ask:peek",
};
const ISSUE = {
  escape: "back", "cmd-[": "back", "[": "prev", "]": "next",
  "shift-enter": "openBeside", "cmd-,": "settings", g: "github",
  r: "ask:reply", t: "ask:terminal", d: "ask:done", p: "ask:peek", c: "note",
  // 1–6 pick an option while no box is focused (the editing map applies then, so digits type).
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [String(n), `ask:option:${n}`])),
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
