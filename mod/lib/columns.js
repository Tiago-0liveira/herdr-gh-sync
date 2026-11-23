// The Table's column layout (docs/superpowers/specs/2026-11-20-table-columns-design.md): the saved
// order and widths, the §6a drop/compact rules, move and resize math, header clicks and the drag
// state machine. Pure: mod/ui/table.js only draws what this returns.
import { HEADER_KEY, SORT_KEYS, sortColumn, sortedHeader } from "./sort.js";

export const MOVABLE = ["sort", "local", "assignees", "status", "agent", "prs", "progress"];
export const DEFAULT_LAYOUT = { v: 1, order: [...MOVABLE], widths: {}, titleMin: 280, statusDir: "asc" };
export const CLICK_PX = 4;

const W = { num: 40, sort: 104, local: 200, assignees: 168, status: 132, prs: 236, agent: 240, progress: 156, add: 36 };
/** v2.6 narrow rules (spec 2026-11-23 §6): table widths below which a column goes compact, avatar-only or away. */
const LOCAL_COMPACT = 940, WIDE_COLS = 1240, PRS_DROP = 800, PRS_WORDS = 360, PRS_SELF_COMPACT = 200;
const LABEL = { local: "Local", assignees: "Assignees", status: "Status", agent: "Agent", prs: "Linked PRs", progress: "Sub-issues", title: "Title" };
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

const fresh = () => ({ ...DEFAULT_LAYOUT, order: [...DEFAULT_LAYOUT.order], widths: {} });

/** A saved value → a layout; anything malformed reads as the default. Never throws. */
export function parseLayout(v) {
  if (!v || typeof v !== "object" || v.v !== 1) return fresh();
  const order = [];
  for (const id of Array.isArray(v.order) ? v.order : []) if (MOVABLE.includes(id) && !order.includes(id)) order.push(id);
  // A layout saved before the Local column existed gets it first, so it stays in view when the table scrolls.
  if (order.length && !order.includes("local")) order.unshift("local");
  for (const id of MOVABLE) if (!order.includes(id)) order.push(id);
  const widths = {};
  if (v.widths && typeof v.widths === "object") for (const id of MOVABLE) { const n = num(v.widths[id]); if (n != null) widths[id] = clamp(n, 60, 480); }
  const t = num(v.titleMin);
  return { v: 1, order, widths, titleMin: t == null ? 280 : clamp(t, 280, 800), statusDir: v.statusDir === "desc" ? "desc" : "asc" };
}

/** The visible columns at table width T, in order, with their x in content coordinates. */
export function layoutColumns(T, layout, sort) {
  const sc = sortColumn(sort), sh = sortedHeader(sort);
  const wide = T >= 680;
  const movable = [];
  for (const id of layout.order) {
    const w = layout.widths[id];
    if (id === "sort") { if (sc && T >= 1040) movable.push({ id, label: sc.label, width: w ?? W.sort, dir: sc.dir }); }
    else if (id === "local") movable.push(T >= LOCAL_COMPACT ? { id, label: LABEL[id], width: w ?? W.local, mode: "full" } : { id, label: LABEL[id], width: 104, mode: "compact" });
    else if (id === "assignees") movable.push(T >= WIDE_COLS ? { id, label: LABEL[id], width: w ?? W.assignees, mode: "full" } : { id, label: "Who", width: 48, mode: "avatar" });
    else if (id === "agent") movable.push(T >= WIDE_COLS ? { id, label: LABEL[id], width: w ?? W.agent, mode: "full" } : { id, label: LABEL[id], width: 88, mode: "compact" });
    else if (id === "prs") {
      if (T < PRS_DROP) continue;
      if (T < WIDE_COLS) { movable.push({ id, label: LABEL[id], width: 156, mode: "compact" }); continue; }
      const width = w ?? W.prs;
      // The cell picks its own form from its width; a user-chosen narrow width stays resizable.
      movable.push({ id, label: LABEL[id], width, mode: width >= PRS_WORDS ? "words" : width >= PRS_SELF_COMPACT ? "full" : "compact", self: true });
    }
    else if (id === "progress") movable.push(T >= 800 ? { id, label: LABEL[id], width: w ?? W.progress, mode: "full" } : { id, label: LABEL[id], width: 96, mode: "compact" });
    else if (id === "status") movable.push({ id, label: LABEL[id], width: w ?? W.status, ...(layout.statusDir === "desc" ? { sorted: "desc" } : {}) });
  }
  const left = wide ? [{ id: "num", label: "", width: W.num }] : [];
  const right = [{ id: "add", label: "", width: W.add }];
  const others = [...left, ...movable, ...right].reduce((n, c) => n + c.width, 0);
  const titleWidth = Math.max(layout.titleMin, T - others);
  const all = [...left, { id: "title", label: LABEL.title, width: titleWidth, fill: T - others }, ...movable, ...right];
  let x = 0;
  const columns = all.map((c) => {
    const { self, ...rest } = c;
    const col = { ...rest, x, movable: MOVABLE.includes(c.id), resizable: !(c.id === "num" || c.id === "add" || c.mode === "avatar" || (c.mode === "compact" && !self)) };
    if (sh && sh.column === c.id) col.sorted = sh.dir;
    x += c.width;
    return col;
  });
  return { columns, contentWidth: x, titleWidth };
}

export function resizeTo(layout, id, px) {
  const n = num(px);
  if (n == null) return layout;
  if (id === "title") return { ...layout, titleMin: clamp(n, 280, 800) };
  if (!MOVABLE.includes(id)) return layout;
  return { ...layout, widths: { ...layout.widths, [id]: clamp(n, 60, 480) } };
}

export function resetWidth(layout, id) {
  if (id === "title") return { ...layout, titleMin: 280 };
  const { [id]: _gone, ...widths } = layout.widths;
  return { ...layout, widths };
}

/** The boundary among the visible movable columns nearest to x: 0 (just after Title) to n (before +). */
export function dropSlot(columns, x) {
  const mv = columns.filter((c) => c.movable);
  if (!mv.length) return 0;
  const edges = [...mv.map((c) => c.x), mv.at(-1).x + mv.at(-1).width];
  let best = 0;
  edges.forEach((e, n) => { if (Math.abs(e - x) < Math.abs(edges[best] - x)) best = n; });
  return best;
}

/** Moves id to sit before the visible movable at slot (or after the last one). Hidden ids keep their places. */
export function moveTo(layout, id, slot, columns) {
  if (!MOVABLE.includes(id) || !layout.order.includes(id)) return layout;
  const vis = columns.filter((c) => c.movable).map((c) => c.id);
  const s = clamp(slot, 0, vis.length);
  if (vis[s] === id) return layout;
  const rest = layout.order.filter((x) => x !== id);
  let at;
  if (s < vis.length) at = rest.indexOf(vis[s]);
  else { const last = vis.filter((x) => x !== id).at(-1); at = last ? rest.indexOf(last) + 1 : rest.length; }
  return { ...layout, order: [...rest.slice(0, at), id, ...rest.slice(at)] };
}

const flip = (d) => (d === "asc" ? "desc" : "asc");

/** What a click on a header does: the next sort, the flipped Status order, or nothing. */
export function headerClick(sort, layout, id) {
  if (id === "status") return { layout: { ...layout, statusDir: flip(layout.statusDir) } };
  if (id === "sort") return sort.key === "board" ? {} : { sort: { key: sort.key, dir: flip(sort.dir) } };
  const key = HEADER_KEY[id];
  if (!key) return {};
  if (sort.key === key) return { sort: { key, dir: flip(sort.dir) } };
  return { sort: { key, dir: SORT_KEYS.find((k) => k.id === key).dir } };
}

// ---- drag state machine ----

/** A press on a header (move) or its handle (resize). A double-click on a handle is a reset, not a drag. */
export function beginDrag(kind, id, x, columns, clickCount = 1) {
  if (kind === "resize" && clickCount === 2) return { reset: id };
  const col = columns.find((c) => c.id === id);
  return { kind, id, x0: x, x, start: col?.width ?? 0, fill: col?.fill ?? null, slot: null, live: false };
}

/** A resize to px. Title fills the room the others leave, so its handle only raises titleMin past that room;
 *  inside it, the handle can only lower a minimum set earlier (so a wide tab never saves a big minimum). */
function resized(layout, drag, x) {
  const px = drag.start + (x - drag.x0);
  if (drag.id !== "title") return resizeTo(layout, drag.id, px);
  return resizeTo(layout, "title", px > (drag.fill ?? 0) ? px : Math.min(layout.titleMin, px));
}

const liveAt = (d, x) => d.live || Math.abs(x - d.x0) >= CLICK_PX;

/** layout is the saved one, never the preview: the preview is derived from it each move. */
export function dragTo(drag, x, layout, columns) {
  const live = liveAt(drag, x);
  const next = { ...drag, x, live };
  if (!live) return { drag: next, layout };
  if (drag.kind === "resize") return { drag: next, layout: resized(layout, drag, x) };
  return { drag: { ...next, slot: MOVABLE.includes(drag.id) ? dropSlot(columns, x) : null }, layout };
}

/** What a mouse-up saves: a click sorts, a live resize or move changes the layout, nothing else writes. */
export function endDrag(drag, x, layout, columns, sort) {
  if (!liveAt(drag, x)) return drag.kind === "move" ? headerClick(sort, layout, drag.id) : {};
  if (drag.kind === "resize") return { layout: resized(layout, drag, x) };
  if (!MOVABLE.includes(drag.id)) return {}; // # and Title are pinned: a drag on them is ignored
  return { layout: moveTo(layout, drag.id, dropSlot(columns, x), columns) };
}

/** Esc, or a press that arrives while a drag is still open (a lost mouse-up). */
export const cancelDrag = () => null;
