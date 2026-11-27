// Breakpoints and fitting (pane-design.md §6). Widths in logical px at the pane's zoom.

export function breakpoint(w) {
  return w < 300 ? "narrow" : w < 460 ? "default" : w < 760 ? "wide" : "board";
}

/** The Board tab's detail pane width: none below 1100, else clamp(w × 0.32, 420, 520). */
export function detailPane(w) {
  return w < 1100 ? null : Math.max(420, Math.min(520, Math.round(w * 0.32)));
}

export function heightMode(h) {
  return h < 260 ? "tiny" : h < 420 ? "short" : "full";
}

/** A folded board column (Needs you at 0, Archive by default): pane-design v3 "Folded column". */
export const FOLDED_W = 96;

/**
 * Board columns in an area of A px (measured, logical): they fill it exactly, A = Σwidths + (n−1)·gap + 2·pad + 2·lead.
 * Each gets floor(inner / n) and the last the remainder. Below `min` they are all `min` and the row scrolls;
 * above `max` they are `max` and the leftover is split either side (`lead`), never left on the right.
 * `folded` more columns sit in the row at FOLDED_W each (with their gaps); `widths` are the n unfolded ones.
 */
export function columns(A, n, { min = 220, max = 480, gap = 8, pad = 8, folded = 0 } = {}) {
  const inner = Math.floor(A) - 2 * pad - gap * (n + folded - 1) - FOLDED_W * folded;
  const each = Math.floor(inner / Math.max(1, n));
  if (each < min) return { widths: Array(n).fill(min), width: min, scroll: true, lead: 0 };
  if (each > max) return { widths: Array(n).fill(max), width: max, scroll: false, lead: (inner - max * n) / 2 };
  const widths = Array(n).fill(each);
  if (n) widths[n - 1] += inner - each * n;
  return { widths, width: each, scroll: false, lead: 0 };
}

export const DROP_ORDER = ["review", "labels", "parent", "age", "progress", "worker", "agents", "step", "avatar"];
export const NEVER_DROP = ["id"];
const GAP = 6, DOT = 5;

/**
 * Which row parts fit in `available` px. Parts are { key, w } in display order; they drop in DROP_ORDER,
 * except the never-drop ones. A dropped Worker chip or agent stack becomes "workerDot".
 * Narrow rows keep only the never-drop parts and the dot.
 */
export function fitRow(bp, parts, available) {
  const keep = (p) => NEVER_DROP.includes(p.key);
  let shown = parts.map((p) => ({ ...p }));
  const dropped = [];
  const drop = (key) => {
    const i = shown.findIndex((p) => p.key === key);
    if (i < 0 || keep(shown[i])) return;
    shown.splice(i, 1);
    dropped.push(key);
    if (key === "worker" || key === "agents") shown.splice(i, 0, { key: "workerDot", w: DOT });
  };
  const width = () => shown.reduce((n, p) => n + p.w, 0) + GAP * Math.max(0, shown.length - 1);
  if (bp === "narrow") for (const k of DROP_ORDER) drop(k);
  else for (const k of DROP_ORDER) { if (width() <= available) break; drop(k); }
  return { shown: shown.map((p) => p.key), dropped };
}

/** on_size_change reports device px with zoom applied (measured 19 Nov: 1386 px at zoom 1.4 for a pane
 *  whose elements lay out at 990); every layout value in this mod is logical, so divide. */
export function logicalSize(size, zoom) {
  const z = Number(zoom) || 1;
  return { width: Math.round(size.width / z), height: Math.round(size.height / z) };
}

/** The width to compare against breakpoints, whether or not Herdr already applied zoom. */
export function unzoom(w, zoom, includesZoom) {
  return includesZoom || !zoom ? w : w / zoom;
}

/** The breakpoint a screen lays out at. The right panel ("main") keeps its list as a list at any width, so
 *  growing the panel never swaps in the column board (author, 19 Nov); its issue page still uses the full
 *  rules, so a wide panel gets the GitHub-style issue page (main column + properties sidebar). */
export function screenBreakpoint(w, role, screen) {
  const bp = breakpoint(w);
  return role === "main" && screen !== "issue" && bp === "board" ? "wide" : bp;
}
