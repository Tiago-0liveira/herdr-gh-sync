// Colored labels (pane-design.md §3 "Labels"). The rule is lib/labels.js; this only draws it.
// Implementer A's Label menu uses labelPill / labelDot with a labelStyle() it computes.
import { labelStyle, labelColors } from "../lib/labels.js";
import { div, h_flex } from "./kit.js";

let COLORS = {};
/** name → 6-hex for this copy, from GET /meta's labelColors (or GET /labels). */
export function setLabelColors(src) { COLORS = labelColors(src); }
export const labelColor = (name) => COLORS[name] ?? null;

/** The label's style in the current theme. o: { selected } */
export const styleFor = (s, name, o = {}) => labelStyle(s.t, labelColor(name), { win98: s.win98, selected: o.selected });

/** The solid dot, ringed when the color is close to the surface. size 7 (6 in rows, 12 in the filter menu). */
export function labelDot(s, st, size = 7) {
  let d = div().size(size).flex_none().rounded(st.square ? 0 : size).bg(st.dot);
  if (st.ring) d = d.border_1().border_color(st.ring);
  return d;
}

/**
 * The pill: h18 radius 9, padding 6/7, gap 5, 11.5 medium (o.small: h16 radius 8, 11, dot 6). Max width 140.
 */
export function labelPill(s, st, text, o = {}) {
  const small = !!o.small;
  let p = h_flex().flex_none().max_w(140).h(small ? 16 : 18).pl(6).pr(7).gap(5).items_center().rounded(st.square ? 0 : small ? 8 : 9)
    .child(labelDot(s, st, small ? 6 : 7))
    .child(div().min_w(0).truncate().text_size(s.ts(small ? 11 : 11.5)).font_medium().text_color(st.text).child(text));
  if (st.bg) p = p.bg(st.bg);
  if (st.ring) p = p.border_1().border_color(st.ring);
  return p;
}

/** A label by name, in this copy's colors. */
export const label = (s, name, o = {}) => labelPill(s, styleFor(s, name, o), name, o);
