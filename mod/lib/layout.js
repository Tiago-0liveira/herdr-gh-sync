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

/** Board column width: clamp(floor((w − 16 − 8·(n−1)) / n), 220, 300); too many → 240 and scroll. */
export function columns(w, n, { min = 220 } = {}) {
  const gaps = 16 + 8 * (n - 1);
  if (n * min + gaps > w) return { width: 240, scroll: true };
  return { width: Math.max(min, Math.min(300, Math.floor((w - gaps) / n))), scroll: false };
}

export const DROP_ORDER = ["labels", "parent", "age", "size", "progress", "priority", "worker", "avatar"];
export const NEVER_DROP = ["id", "sync", "errorPill"];
const GAP = 6, DOT = 5;

/**
 * Which row parts fit in `available` px. Parts are { key, w, p0? } in display order; they drop in
 * DROP_ORDER, except the never-drop ones and a P0 priority. A dropped Worker chip becomes "workerDot".
 * Narrow rows keep only the never-drop parts and the dot.
 */
export function fitRow(bp, parts, available) {
  const keep = (p) => NEVER_DROP.includes(p.key) || (p.key === "priority" && p.p0);
  let shown = parts.map((p) => ({ ...p }));
  const dropped = [];
  const drop = (key) => {
    const i = shown.findIndex((p) => p.key === key);
    if (i < 0 || keep(shown[i])) return;
    shown.splice(i, 1);
    dropped.push(key);
    if (key === "worker") shown.splice(i, 0, { key: "workerDot", w: DOT });
  };
  const width = () => shown.reduce((n, p) => n + p.w, 0) + GAP * Math.max(0, shown.length - 1);
  if (bp === "narrow") for (const k of DROP_ORDER) drop(k);
  else for (const k of DROP_ORDER) { if (width() <= available) break; drop(k); }
  return { shown: shown.map((p) => p.key), dropped };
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
