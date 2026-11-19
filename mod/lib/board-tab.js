// The Issues button beside the tab bar and the one-per-space Board tab (pane-design.md §2).
import { detailPane } from "./layout.js";
import { cycleStrip } from "./format.js";

/** The Board tab's body: the issue in place (below 1100), or the main view with the detail pane beside it. */
export function boardBody({ w, view, detailId }) {
  if (view.kind === "issue") return { kind: "issue", id: view.id };
  if (view.kind === "settings") return { kind: "settings" };
  const width = detailId ? detailPane(w) : null;
  return { kind: "main", detail: width ? { id: detailId, width } : null, mainWidth: w - (width ?? 0) };
}

/** Header rows 1-2 of the Board tab (design §6, §6a). */
export function boardHeaderView({ w, title, count, sync, now }) {
  const wide = w >= 1100;
  return {
    title, count: wide ? `${count} ${count === 1 ? "issue" : "issues"}` : null,
    cycle: sync ? cycleStrip(sync, wide ? "board" : "narrow", now) : null,
    searchW: wide ? 320 : w >= 800 ? 240 : 180, wrap: w < 760,
  };
}

/** The panel copy's side of "Open in panel": a new nonce means push that issue. */
export function takeOpen(value, seenNonce, now = Date.now()) {
  if (!value || value.issue == null || value.nonce == null || value.nonce === seenNonce) return null;
  if (value.at != null && now - value.at > 10_000) return null; // left over from before this copy started
  return { id: String(value.issue), nonce: value.nonce };
}

/** The pane's id in the layout's panel-body stack (scripts/layout-transform.ts puts it there). */
export const PANEL_CHILD = "issues";
export const BOARD_TAB = { name: "Issue board", mod: "herdr-gh-sync", props: { board: true }, focus: true };
export const BOARDS_KEY = "herdr-gh-sync.boards";

function find(n, id) {
  if (!n || typeof n !== "object") return null;
  if (n.id === id) return n;
  for (const c of n.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}

/** From layout(): is the right panel shown, and which stack child does it show. */
export function panelState(root) {
  const panel = find(root, "panel"), body = find(root, "panel-body");
  return { panelShown: !!panel && !panel.hidden, active: body?.active ?? null };
}

/** { on, label, badge, dot, tooltip }. The badge counts "needs you"; without one, a dot for paused or down. */
export function buttonView({ panelShown, active, needsYou = 0, connection, sync }) {
  const on = !!panelShown && active === PANEL_CHILD;
  if (connection === "signedOut" || connection === "refused") return { on, label: "Issues", badge: null, dot: null, tooltip: connection === "refused" ? "Issues · token refused" : "Issues · not signed in" };
  const badge = needsYou > 0 ? needsYou : null;
  const down = connection === "unreachable";
  const paused = !down && !!sync?.paused;
  const dot = badge ? null : down ? "down" : paused ? "paused" : null;
  const tooltip = badge ? `Issues · ${badge} of your changes ${badge === 1 ? "needs" : "need"} you`
    : down ? "Issues · can't reach the hub" : paused ? sync.paused.banner : "Issues";
  return { on, label: "Issues", badge, dot, tooltip };
}

/** The button copy polls GET /meta and GET /sync itself (the panel copy may not have started yet).
 *  last: { cfg, meta?, sync?, error?: "unreachable" | "refused" } → buttonView's inputs. */
export function buttonStatus({ cfg, meta = null, sync = null, error = null }) {
  if (!cfg) return { connection: "signedOut", needsYou: 0, sync: null };
  if (error) return { connection: error, needsYou: 0, sync: null };
  return { connection: "live", needsYou: meta?.me?.needsYou?.length ?? 0, sync };
}

/** The commands a click runs, as Herdr's panelButton does. */
export function buttonClick(on) {
  if (on) return [["layout.hide", { id: "panel" }]];
  return [["layout.select", { stack: "panel-body", child: PANEL_CHILD }], ["layout.show", { id: "panel" }]];
}

/** registry: { [spaceId]: tabId } (shared). Focus the space's live Board tab, or make one. */
export function boardTabAction(registry, spaceId, liveTabIds) {
  const tab = registry?.[spaceId];
  if (tab && liveTabIds.includes(tab)) return { kind: "focus", tab };
  return { kind: "create", spec: BOARD_TAB };
}

/** After tab.new: the tab in this space that wasn't there before and holds our mod pane, or null. */
export function newBoardTab(beforeIds, spaceId, spaces, panes) {
  const space = spaces.find((s) => s.id === spaceId);
  for (const t of space?.tabs ?? []) {
    if (beforeIds.includes(t.id)) continue;
    if (panes.some((p) => p.tab === t.id && p.mod === "herdr-gh-sync" && p.terminal == null)) return t.id;
  }
  return null;
}

/** tabs restores a space's panel only for ids in shared("workspace.panels"); add ours. null: already there. */
export function panelsWithIssues(list) {
  const cur = Array.isArray(list) ? list : ["files", "changes"];
  return cur.includes(PANEL_CHILD) ? null : [...cur, PANEL_CHILD];
}
