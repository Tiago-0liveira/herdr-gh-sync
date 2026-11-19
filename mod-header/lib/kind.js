// Pure: which header a pane gets, and what the Board tab's title bar shows. No "herdr" imports.
// The keys below are written by the herdr-gh-sync mod (mod/lib/board-tab.js); test/mod-header checks they match.
export const BOARDS_KEY = "herdr-gh-sync.boards"; // { [spaceId]: tabId }
export const HEADS_KEY = "herdr-gh-sync.boardHeads"; // { [tabId]: { title, count, connection } }
export const BOARD_MOD = "herdr-gh-sync";

/** "board" for our mod pane in a registered Board tab; "default" (Herdr's header) for everything else. */
export function headerKind(pane, registry) {
  if (!pane || pane.terminal != null || pane.mod !== BOARD_MOD) return "default";
  return Object.values(registry ?? {}).includes(pane.tab) ? "board" : "default";
}

/** head: what the board copy reported for its tab (HEADS_KEY), or undefined before it has. */
export function boardBarView(head) {
  const parts = [];
  if (head?.title) parts.push(head.title);
  if (head?.count != null) parts.push(`${head.count} ${head.count === 1 ? "issue" : "issues"}`);
  return {
    icon: `mods/${BOARD_MOD}/icons/issues.svg`, title: "Issue board",
    sub: parts.length ? `· ${parts.join(" · ")}` : null, dot: head?.connection ?? "connecting",
  };
}

/** The gear's command: only the board copy in that tab takes it (mod/lib/nav.js commandAction). */
export function settingsCommand(tab) { return `${BOARD_MOD}.settings:${tab}`; }
