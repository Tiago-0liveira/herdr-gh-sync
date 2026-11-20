// A boxed card in board-columns mode (pane-design.md §6 "Board").
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, avatar, idText, priority, progress, sizeTag, syncGlyph, workerChip } from "./kit.js";
import { label } from "./label.js";

export function card(s, cv, o) {
  const glyph = syncGlyph(s, `csg-${cv.id}`, cv.errorPill ? "error" : cv.syncGlyph, o.tips.sync);
  let el = v_flex().id(`card-${cv.id}`).relative().flex_none().px(10).py(8).gap(6).rounded(s.rad(8)).bg(s.r.cardBg).border_1()
    .border_color(cv.selected ? s.r.cardSelected : s.r.cardBorder).cursor_pointer().hover((x) => x.bg(s.r.rowHover))
    .on_click((e, cx) => o.onOpen(e, cx)).on_mouse_down("right", (e, cx) => { cx.stop_propagation(); o.onMenu(e, cx); })
    .on_hover((on, cx) => { if (on) o.onHover?.(cx); })
    .child(h_flex().h(16).gap(6).items_center().text_size(s.ts(11)).text_color(s.r.sec)
      .children(cv.meta.map((p) => p.key === "id" ? idText(s, p.text) : p.key === "priority" ? priority(s, p.text) : p.key === "size" ? sizeTag(s, p.text) : div().flex_none().when(Boolean(p.sorted), (x) => x.text_color(s.r.text)).child(p.text)))
      .child(div().flex_1()).child(glyph))
    .child(div().whitespace_normal().max_h(36).overflow_hidden().text_size(s.ts(13)).text_color(cv.closed ? s.r.textMuted : s.r.text).child(cv.title))
    .child(h_flex().h(16).gap(6).items_center().min_w(0).overflow_hidden()
      .children(cv.bottom.map((p) => p.key === "avatar" ? avatar(s, p.initials) : p.key === "worker" ? workerChip(s, `cwk-${cv.id}`, p, o.tips.worker) : p.key === "progress" ? progress(s, p) : label(s, p.text, { small: true })))
      .when(Boolean(cv.note), (x) => x.child(div().text_size(s.ts(11)).text_color(s.r.sec).child(cv.note))));
  if (cv.fresh) el = el.child(div().absolute().top(0).left(0).size_full().rounded(s.rad(8)).bg(alpha(s.t.accent, 14)).loop("opacity", { from: 0.25, to: 1, period: 1400 }));
  return el;
}
