// Pure: which header a pane gets, and what the Board tab's title bar shows (left: name and project; right:
// the connection dot, then Herdr's pane buttons). No "herdr" imports.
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

/** The hover buttons Herdr's shipped header draws on a pane's right, in its order, with its commands.
 *  main.js draws them on the Board tab's title bar too (its default render keeps Herdr's own code). */
export function paneButtons(p) {
  const pane = p.pane;
  return [
    { id: `ph-r-${pane}`, icon: "split-right", command: "pane.split", args: { direction: "right", pane } },
    { id: `ph-d-${pane}`, icon: "split-down", command: "pane.split", args: { direction: "down", pane } },
    { id: `ph-z-${pane}`, icon: p.zoomed ? "unzoom" : "zoom", command: "pane.zoom", args: { pane } },
    { id: `ph-x-${pane}`, icon: "close", command: "pane.close", args: { pane } },
  ];
}
