// Win98 wells and bevels (pane-design.md §12), drawn like mods/win98/kit.js: nested border_t/l and
// border_r/b divs in whole device pixels. Colors come from the win98 theme's tokens.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared } from "herdr";

/** Whole device pixels, as win98/kit.js's unit(): n × scale ÷ zoom. */
const unit = (s) => { const k = (shared("win98.scale") === 2 ? 2 : 1) / s.zoom; return (n) => n * k; };

/** A white `input` well with a 1 px sunken edge: top/left `border`, bottom/right `input`. */
export function wellIn(s, el) {
  const u = unit(s);
  return v_flex().min_w(0).min_h(0).border_t(u(1)).border_l(u(1)).border_color(s.t.border)
    .child(v_flex().flex_1().min_w(0).min_h(0).border_r(u(1)).border_b(u(1)).border_color(s.t.input).bg(s.t.input).child(el));
}

/** A raised bevel button: outer top/left `input`, bottom/right `ring`, face `surface`; primary gets a `ring` outline. */
export function raised(s, id, text, onClick, o = {}) {
  const u = unit(s);
  const face = h_flex().flex_1().h_full().px(u(8)).items_center().justify_center().bg(s.t.surface)
    .text_size(11 / s.zoom).text_color(o.disabled ? s.t.border : s.t.foreground).child(text);
  let b = v_flex().id(id).h(o.h ?? 24).flex_none().border_t(u(1)).border_l(u(1)).border_color(s.t.input)
    .child(v_flex().flex_1().border_r(u(1)).border_b(u(1)).border_color(s.t.ring).child(face));
  if (o.primary) b = div().flex().flex_col().flex_none().border(u(1)).border_color(s.t.ring).child(b);
  if (onClick) b = b.id(`${id}~btn`).cursor_pointer().on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); });
  return b;
}
