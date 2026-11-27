// The Issues button beside the tab bar and the one-per-space Board tab (pane-design.md §2).
import { detailPane, logicalSize } from "./layout.js";
import { cycleStrip, pausedBanner } from "./format.js";
import { needsYouCount } from "./runs.js";

/** The Board tab's body: the issue in place (below 1100), or the main view with the detail pane beside it. */
export function boardBody({ w, view, detailId }) {
  if (view.kind === "issue") return { kind: "issue", id: view.id };
  if (view.kind === "settings") return { kind: "settings" };
  const width = detailId ? detailPane(w) : null;
  return { kind: "main", detail: width ? { id: detailId, width } : null, mainWidth: w - (width ?? 0) };
}

/** Header rows 1-2 of the Board tab (design §6, §6a). titleBar: the hgs-pane header above shows the
 *  title and count (titleBarShown), so this row leaves them out; its gear stays, right of New issue. */
export function boardHeaderView({ w, title, count, sync, now, titleBar = false }) {
  const wide = w >= 1100;
  return {
    title: titleBar ? null : title, count: wide && !titleBar ? `${count} ${count === 1 ? "issue" : "issues"}` : null,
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
/** { [tabId]: { title, count, connection } }: what the hgs-pane title bar (mod-header/) shows for each Board tab. */
export const HEADS_KEY = "herdr-gh-sync.boardHeads";
export const HEADER_MOD = "hgs-pane";

/** heads with this tab's entry set to head, or null when nothing changed (so render doesn't setShared each time). */
export function boardHeadsUpdate(heads, tab, head) {
  if (!tab) return null;
  const cur = heads?.[tab];
  if (cur && cur.title === head.title && cur.count === head.count && cur.connection === head.connection) return null;
  return { ...(heads ?? {}), [tab]: head };
}

/** From layout(): the first shown tab frame always draws hgs-pane, on a lone pane too (the Board tab has one). */
export function titleBarShown(root) {
  const f = tabFrame(root);
  return !!f && f.lone === true && f.header?.content?.mod === HEADER_MOD && f.header?.reveal !== "hover";
}
function tabFrame(n) {
  if (!n || typeof n !== "object" || n.hidden) return null;
  if (n.content?.tab && n.content.pane) return n.content.pane;
  let kids = n.children ?? [];
  if (n.type === "stack") { const v = kids.filter((c) => !c.hidden); kids = [v.find((c) => c.id === n.active) ?? v[0]]; }
  for (const c of kids) { const f = tabFrame(c); if (f) return f; }
  return null;
}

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
export function buttonView({ panelShown, active, needsYou = 0, questions = null, permission = null, connection, sync }) {
  const on = !!panelShown && active === PANEL_CHILD;
  if (connection === "signedOut" || connection === "refused") return { on, label: "Issues", badge: null, dot: null, tooltip: connection === "refused" ? "Issues · token refused" : "Issues · not signed in" };
  const badge = needsYou > 0 ? needsYou : null;
  const down = connection === "unreachable";
  const paused = !down && !!sync?.paused;
  const dot = badge ? null : down ? "down" : paused ? "paused" : null;
  const why = [...(questions ? [`${questions} question${questions === 1 ? "" : "s"}`] : []), ...(permission ? [`${permission} waiting for permission`] : [])];
  const tooltip = badge ? `Issues · ${badge} ${badge === 1 ? "needs" : "need"} you${why.length ? `: ${why.join(", ")}` : ""}`
    : down ? "Issues · can't reach the hub" : paused ? pausedBanner(sync) : "Issues";
  return { on, label: "Issues", badge, dot, tooltip };
}

/** The button copy polls GET /meta and GET /sync itself (the panel copy may not have started yet).
 *  last: { cfg, meta?, sync?, error?: "unreachable" | "refused" } → buttonView's inputs. */
export function buttonStatus({ cfg, meta = null, sync = null, error = null }, { blocked = [], badge = "needsYou" } = {}) {
  if (!cfg) return { connection: "signedOut", needsYou: 0, questions: 0, permission: 0, sync: null };
  if (error) return { connection: error, needsYou: 0, questions: 0, permission: 0, sync: null };
  const flagged = meta?.me?.needsYou ?? [];
  const needsYou = badge === "nothing" ? 0 : badge === "needsYou" ? needsYouCount(flagged, blocked) : flagged.length;
  // The tooltip's why: flagged issues are questions; blocked ones without a flag wait for permission.
  const questions = needsYou ? flagged.length : 0;
  const permission = needsYou ? Math.max(0, needsYou - questions) : 0;
  return { connection: "live", needsYou, questions, permission, sync };
}

/** Herdr's tab bar pads its right end with px(10); our block sits past it, so it adds that padding itself. */
export const BUTTON_RIGHT_PAD = 10;

/** The Issues block's width: the button as measured (device px from on_size_change) plus that padding, so the
 *  button starts at the block's left edge. null: unchanged or not laid out yet. */
export function buttonBlockPx(size, zoom, currentPx) {
  const w = logicalSize(size, zoom).width;
  if (!(w > 0)) return null;
  const px = w + BUTTON_RIGHT_PAD;
  return px === currentPx ? null : px;
}

/** The Issues block's width now (scripts/layout-transform.ts BUTTON_ID), or null. */
export function issuesBlockPx(root) { return find(root, "issues-button")?.size?.px ?? null; }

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

/** A board copy can't read its own pane id (props() is only { board: true }), but only shown copies render,
 *  and a Board tab holds just our mod pane. So: the focused tab, when its only pane is ours; with the
 *  registry to write when it doesn't already say so (null), or null when this isn't a Board tab. */
export function ownBoardTab(f, panes, registry) {
  if (!f?.space || !f?.tab) return null;
  const inTab = panes.filter((p) => p.tab === f.tab);
  if (inTab.length !== 1 || inTab[0].mod !== BOARD_TAB.mod || inTab[0].terminal != null) return null;
  return { tab: f.tab, registry: registry?.[f.space] === f.tab ? null : { ...(registry ?? {}), [f.space]: f.tab } };
}

const shownTab = (spaces, tabId) => (spaces ?? []).some((sp) => sp.active && (sp.tabs ?? []).some((t) => t.id === tabId && t.active));

/**
 * Is this copy on screen, from Herdr's own state (spec 2026-11-23 §1 "never while hidden")? Every copy re-renders on
 * setShared, so "rendered lately" is no signal. board: its tab is the active tab of the active Space; main (the panel):
 * the right panel is shown and panel-body shows the Issues child; split: one of this mod's non-board panes is in the
 * active tab of the active Space (a split copy can't tell which pane is its own). null: not known (no tab id, no layout).
 */
export function copyShown(role, { spaces = [], layout = null, boardTabId = null, boardTabs = [], panes = [] } = {}) {
  if (role === "board") return boardTabId ? shownTab(spaces, boardTabId) : null;
  if (role === "main") { if (!layout) return null; const p = panelState(layout); return p.panelShown && p.active === PANEL_CHILD; }
  if (role === "split") {
    const skip = new Set([...(boardTabs ?? []), ...(boardTabId ? [boardTabId] : [])]);
    return (panes ?? []).some((p) => p?.mod === "herdr-gh-sync" && !skip.has(p.tab) && shownTab(spaces, p.tab));
  }
  return false;
}
