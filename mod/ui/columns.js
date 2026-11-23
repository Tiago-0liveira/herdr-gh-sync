// Board columns side by side (w ≥ 760): one per Status, each scrolling alone; sideways scroll when tight.
import { Scrollbar } from "gpui-base";
import { div, h_flex, v_flex, iconButton, statusDot, button, well } from "./kit.js";
import { card } from "./card.js";

/**
 * cols: [{ cv: columnView, cards: [{ cv, tips }] }];
 * o: { widths (from layout.columns), lead, scroll, width (the measured area), height, onOpen, onMenu, onHover, onNew, onMore }
 * The columns fill `width` exactly; when they can't (scroll), the row scrolls sideways under an always-shown bar.
 */
export function columns(s, cols, o) {
  const col = (c, n) => v_flex().id(`col-${c.cv.key}`).w(o.widths[n]).flex_none().h_full().min_h(0)
    .child(h_flex().h(32).flex_none().px(4).gap(6).items_center()
      .child(statusDot(s, c.cv.color))
      .child(div().min_w(0).truncate().text_size(s.ts(12)).font_medium().text_color(s.r.text).child(c.cv.label))
      .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(String(c.cv.count)))
      .child(div().flex_1())
      .when(Boolean(c.cv.keep), (x) => x.child(div().flex_none().px(6).py(1).rounded(s.rad(5)).border_1().border_dashed().border_color(s.r.inputBorder).text_size(s.ts(10.5)).text_color(s.r.sec).child(c.cv.keep)))
      .child(iconButton(s, `col-new-${c.cv.key}`, "plus", (e, cx) => o.onNew(c.cv.status, cx), { tooltip: `New in ${c.cv.label}` })))
    .child(div().flex_1().min_h(0).rounded(s.rad(8)).bg(s.r.columnWell).child(well(s,
      v_flex().id(`col-list-${c.cv.key}`).size_full().p(6).gap(6).overflow_y_scrollbar()
        .children(c.cards.map((k) => card(s, k.cv, { tips: k.tips, onOpen: (e, cx) => o.onOpen(k.cv.id, e, cx), onMenu: (e, cx) => o.onMenu(k.cv.id, e, cx), onHover: (cx) => o.onHover(k.cv.id, cx), onHoverState: (on, cx) => o.onHoverState?.(k.cv.id, on, cx), onStart: (e, cx) => o.onStart?.(k.cv.id, e, cx), onChip: o.onChip, onAgents: (e, cx) => o.onAgents?.(k.cv.id, e, cx) })))
        .when(Boolean(c.cv.more), (x) => x.child(div().id(`col-more-${c.cv.key}`).h(28).flex().items_center().justify_center().text_size(s.ts(12)).text_color(s.r.textMuted).cursor_pointer().hover((y) => y.text_color(s.r.text)).on_click((e, cx) => o.onMore(c.cv.status, cx)).child(c.cv.more)))
        .when(Boolean(c.cv.empty), (x) => x.child(v_flex().pt(24).gap(8).items_center().child(div().text_size(s.ts(12)).text_color(s.r.sec).child(c.cv.empty)).child(button(s, `col-empty-new-${c.cv.key}`, c.cv.newLabel, (e, cx) => o.onNew(c.cv.status, cx), { kind: "plain" })))))));
  const lead = o.lead ? [div().w(o.lead).flex_none()] : [];
  const items = [...lead, ...cols.map(col), ...lead];
  if (!o.scroll) return h_flex().id("columns").w(o.width).h(o.height).flex_none().px(8).pb(8).gap(8).items_start().children(items);
  const BAR = 10;
  return div().relative().w(o.width).h(o.height).flex_none()
    .child(h_flex().id("columns").absolute().top(0).left(0).w(o.width).h(o.height - BAR).px(8).pb(4).gap(8).items_start().overflow_x_scroll().children(items))
    .child(div().absolute().left(0).bottom(0).w(o.width).h(BAR).child(Scrollbar.horizontal("columns").mode("always").size_full()));
}
