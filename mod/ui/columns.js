// Board columns side by side (w ≥ 760): Needs you, one per Status, Archive (pane-design v3 "Board tab"); each
// scrolls alone, sideways scroll when tight. Needs you at 0 and a folded Archive are 96 px slim wells.
import { Scrollbar } from "gpui-base";
import { FOLDED_W } from "../lib/layout.js";
import { div, h_flex, v_flex, icon, columnMark, localTag, well } from "./kit.js";
import { card } from "./card.js";

const small = (s, text, color) => div().flex_none().text_size(s.ts(11)).text_color(color ?? s.r.sec).child(text);

function header(s, cv, o) {
  return h_flex().id(`col-h-${cv.key}`).h(32).flex_none().px(4).gap(6).items_center()
    .when(cv.foldable, (x) => x.cursor_pointer().on_click((e, cx) => o.onFold?.(cv, cx)))
    .child(columnMark(s, cv))
    .child(div().min_w(0).truncate().text_size(s.ts(12)).font_medium().text_color(cv.hollow ? s.r.textMuted : s.r.text).child(cv.label))
    .child(small(s, String(cv.count)))
    .when(cv.today, (x) => x.child(small(s, "· today")))
    .child(div().flex_1())
    .when(Boolean(cv.keep), (x) => x.child(div().flex_none().px(6).py(1).rounded(s.rad(5)).border_1().border_dashed().border_color(s.r.inputBorder).text_size(s.ts(10.5)).text_color(s.r.sec).child(cv.keep)))
    .when(cv.tag && !cv.folded, (x) => x.child(localTag(s)));
}

/** A folded column's slim well: Needs you's "Nothing waiting", or Archive's "Show". A click unfolds Archive. */
function foldedWell(s, cv, o) {
  const needs = cv.mark === "needsYou";
  return v_flex().id(`col-fold-${cv.key}`).flex_1().min_h(0).rounded(s.rad(8)).bg(s.r.columnWell).pt(12).gap(6).items_center()
    .text_size(s.ts(11.5)).text_color(s.r.textMuted)
    .when(!needs, (x) => x.cursor_pointer().hover((y) => y.text_color(s.r.text)).on_click((e, cx) => o.onFold?.(cv, cx)))
    .child(icon(s, needs ? "circle-check" : "chevron-right", needs ? 16 : 12, needs ? s.t.dim : s.r.textMuted))
    .child(div().whitespace_normal().text_center().child(cv.foldedText));
}

const link = (s, id, text, onClick) => div().id(id).h(24).flex().items_center().justify_center().text_size(s.ts(11.5)).text_color(s.r.textMuted)
  .cursor_pointer().hover((y) => y.text_color(s.r.text)).on_click(onClick).child(text);

/**
 * cols: [{ cv: columnView, cards: [{ cv, tips }] }];
 * o: { widths (the unfolded columns', from layout.columns), lead, scroll, width (the measured area), height, onOpen, onMenu,
 *      onHover, onMore(status, cx), onFold(cv, cx), onNeedsLine(status, cx), onEarlier(cx),
 *      drag ({ id, live, home }: a Needs you card being dragged out), onCardDown(id, e, cx), onDragMove(key, e, cx), onDragUp(key, e, cx), onDragCancel(cx) }
 * The columns fill `width` exactly; when they can't (scroll), the row scrolls sideways under an always-shown bar.
 */
export function columns(s, cols, o) {
  let k = 0;
  const col = (c) => {
    const cv = c.cv, w = cv.folded ? FOLDED_W : o.widths[k++];
    let el = v_flex().id(`col-${cv.key}`).w(w).flex_none().h_full().min_h(0).transition("width", { duration: 180, easing: "ease-out" }).child(header(s, cv, o));
    // A Needs you card being dragged out: every column hears the pointer and the release (pane-design v3 "Dragged out").
    if (o.onDragMove) el = el.on_mouse_move((e, cx) => o.onDragMove(cv.key, e, cx)).on_mouse_up("left", (e, cx) => o.onDragUp(cv.key, e, cx));
    if (cv.folded) return el.child(foldedWell(s, cv, o));
    const home = o.drag?.live && o.drag.home === cv.key; // the card lands in its Status column: outlined, with a slot
    return el.child(div().flex_1().min_h(0).rounded(s.rad(8)).bg(s.r.columnWell).when(home, (x) => x.border(1.5).border_color(s.t.accent)).child(well(s,
      v_flex().id(`col-list-${cv.key}`).size_full().p(6).gap(6).overflow_y_scrollbar()
        .when(home, (x) => x.child(h_flex().id(`col-drop-${cv.key}`).h(36).flex_none().px(8).gap(6).items_center().justify_center().rounded(s.rad(6))
          .border_1().border_dashed().border_color(s.t.accent).text_size(s.ts(11.5)).text_color(s.t.accent)
          .child(icon(s, "arrow-down", 12, s.t.accent)).child(div().child("Release to clear the flag"))))
        .when(Boolean(cv.needsLine), (x) => x.child(h_flex().id(`col-needs-${cv.key}`).h(24).flex_none().px(8).gap(6).items_center().rounded(s.rad(6))
          .border_1().border_dashed().border_color(s.r.inputBorder).cursor_pointer().on_click((e, cx) => o.onNeedsLine?.(cv.status, cx))
          .child(columnMark(s, { mark: "needsYou" })).child(div().text_size(s.ts(11.5)).text_color(s.r.sec).child(cv.needsLine))))
        .children(c.cards.map((kc) => card(s, kc.cv, { tips: kc.tips, dragging: !!o.drag?.live && o.drag.id === kc.cv.id,
          onDown: cv.mark === "needsYou" && o.onCardDown ? (e, cx) => o.onCardDown(kc.cv.id, e, cx) : null, onOpen: (e, cx) => o.onOpen(kc.cv.id, e, cx), onMenu: (e, cx) => o.onMenu(kc.cv.id, e, cx), onHover: (cx) => o.onHover(kc.cv.id, cx), onHoverState: (on, cx) => o.onHoverState?.(kc.cv.id, on, cx), onStart: (e, cx) => o.onStart?.(kc.cv.id, e, cx), onChip: o.onChip, onAgents: (e, cx) => o.onAgents?.(kc.cv.id, e, cx) })))
        .when(Boolean(cv.more), (x) => x.child(div().id(`col-more-${cv.key}`).h(28).flex().items_center().justify_center().text_size(s.ts(12)).text_color(s.r.textMuted).cursor_pointer().hover((y) => y.text_color(s.r.text)).on_click((e, cx) => o.onMore(cv.status, cx)).child(cv.more)))
        .when(Boolean(cv.empty), (x) => x.child(v_flex().pt(24).gap(8).items_center().child(div().text_size(s.ts(12)).text_color(s.r.sec).child(cv.empty))))
        .when(Boolean(cv.earlier), (x) => x.child(link(s, `col-earlier-${cv.key}`, cv.earlier, (e, cx) => o.onEarlier?.(cx)))))));
  };
  const lead = o.lead ? [div().w(o.lead).flex_none()] : [];
  const items = [...lead, ...cols.map(col), ...lead];
  // While a drag is open, a press anywhere ends it (its release was lost, off the columns): it only cancels.
  const shield = (el) => (o.drag ? el.on_mouse_down("left", (e, cx) => o.onDragCancel?.(cx)).on_mouse_down_out((e, cx) => o.onDragCancel?.(cx)) : el);
  if (!o.scroll) return shield(h_flex().id("columns").w(o.width).h(o.height).flex_none().px(8).pb(8).gap(8).items_start().children(items));
  const BAR = 10;
  return shield(div().relative().w(o.width).h(o.height).flex_none())
    .child(h_flex().id("columns").absolute().top(0).left(0).w(o.width).h(o.height - BAR).px(8).pb(4).gap(8).items_start().overflow_x_scroll().children(items))
    .child(div().absolute().left(0).bottom(0).w(o.width).h(BAR).child(Scrollbar.horizontal("columns").mode("always").size_full()));
}
