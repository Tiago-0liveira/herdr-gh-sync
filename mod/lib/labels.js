// GitHub label colors (pane-design.md §1, §3 "Labels"): the one non-token color in the pane.
// The rule lives here and nowhere else. Pure: takes the theme object.
import { alpha, contrast } from "./tokens.js";

const HEX = /^#?([0-9a-f]{6})$/i;
const hex2 = (n) => Math.round(n).toString(16).padStart(2, "0");

/** A #rrggbbaa color drawn over an opaque #rrggbb, as one opaque color. */
export function blend(top, under) {
  const a = top.length === 9 ? parseInt(top.slice(7), 16) / 255 : 1;
  const ch = (c, i) => parseInt(c.slice(i, i + 2), 16);
  return "#" + [1, 3, 5].map((i) => hex2(ch(top, i) * a + ch(under, i) * (1 - a))).join("");
}

const isDark = (bg) => contrast(bg.slice(0, 7), "#ffffff") > contrast(bg.slice(0, 7), "#000000");

/**
 * How to draw a label of GitHub color `hex` (6-hex, with or without #).
 * o: { dark (default: from the background), win98, selected }.
 * Returns { bg | null, dot, text, ring | null, square }.
 */
export function labelStyle(t, hex, o = {}) {
  const m = HEX.exec(String(hex ?? ""));
  const L = m ? `#${m[1].toLowerCase()}` : t.dim;
  if (o.win98) {
    const edge = o.selected ? t.accent_foreground : t.border;
    return { bg: null, dot: L, text: o.selected ? t.accent_foreground : t.foreground, ring: edge, square: true };
  }
  const B = t.background.slice(0, 7);
  const dark = o.dark ?? isDark(B);
  return { bg: alpha(L, dark ? 22 : 16), dot: L, text: t.foreground, ring: contrast(L, B) < 1.8 ? t.input : null, square: false };
}

/** name → 6-hex from GET /labels ([{ name, color }]) or a ready map. */
export function labelColors(src) {
  if (!src) return {};
  if (Array.isArray(src)) return Object.fromEntries(src.filter((l) => l?.name).map((l) => [l.name, l.color]));
  return { ...src };
}
