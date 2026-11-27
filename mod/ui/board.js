// The stacked board: Needs you on top, the foldable Status sections, Archive last (pane-design.md §8, v3 "Panel").
import { list } from "gpui-kit";
import { Scrollbar } from "gpui-base";
import { div, h_flex, v_flex, icon, columnMark, localTag, well } from "./kit.js";
import { row, ROW_H } from "./row.js";

export const HEADER_H = 30, LINE_H = 28;
export const VIRTUAL_OVER = 60;

/** sv from sectionView. Needs you has an empty chevron slot (it never folds) and the local tag at the right. */
function sectionHeader(s, sv, o) {
  return h_flex().id(`sec-${sv.key}`).h(HEADER_H).pt(6).px(8).gap(6).flex_none().items_center().rounded(s.rad(6))
    .when(o.selected, (x) => x.bg(s.r.selectedBg))
    .when(sv.foldable, (x) => x.cursor_pointer().hover((y) => y.bg(s.r.rowHover)).on_click((e, cx) => o.onFold(e, cx)))
    .child(sv.foldable ? icon(s, sv.folded ? "chevron-right" : "chevron-down", 11, s.r.sec) : div().size(11).flex_none())
    .child(columnMark(s, sv))
    .child(div().min_w(0).truncate().text_size(s.ts(12)).font_medium().text_color(o.selected && s.win98 ? s.r.selectedFg : sv.hollow ? s.r.textMuted : s.r.text).child(sv.label))
    .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(String(sv.count)))
    .child(div().flex_1())
    .when(Boolean(sv.note), (x) => x.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(sv.note)))
    .when(sv.tag, (x) => x.child(localTag(s)));
}

const line = (s, id, text) => div().id(id).h(LINE_H).pl(32).flex().items_center().flex_none().text_size(s.ts(12)).text_color(s.r.sec).child(text);

/**
 * items: [{ kind: "header", sv, selected } | { kind: "issue", rv, tips } | { kind: "empty", key }], in order.
 * height: the list's known height (needed by the virtual list over VIRTUAL_OVER rows).
 */
export function board(s, items, o) {
  const draw = (it) => {
    if (it.kind === "header") return sectionHeader(s, it.sv, { selected: it.selected, onFold: (e, cx) => o.onFold(it.sv, cx) });
    if (it.kind === "empty") return line(s, it.key, it.text ?? "No issues");
    if (it.kind === "more") return line(s, it.key, it.text).cursor_pointer().hover((x) => x.text_color(s.r.text)).on_click((e, cx) => o.onMore?.(it.status, cx));
    return row(s, it.rv, { tips: it.tips, onOpen: (e, cx) => o.onOpen(it.rv.id, e, cx), onMenu: (e, cx) => o.onMenu(it.rv.id, e, cx), onHover: (cx) => o.onHover(it.rv.id, cx), onHoverState: (on, cx) => o.onHoverState?.(it.rv.id, on, cx), onStart: (e, cx) => o.onStart?.(it.rv.id, e, cx), onChip: o.onChip, onAgents: (e, cx) => o.onAgents?.(it.rv.id, e, cx) });
  };
  let inner;
  if (items.length > VIRTUAL_OVER) {
    inner = div().relative().h(o.height).w_full()
      .child(list("board-list", items.length, (i) => items[i].key ?? items[i].rv?.id ?? String(i), (i) => div().px(8).child(draw(items[i]))).size_full())
      .child(Scrollbar.vertical("board-list").absolute().top(0).left(0).size_full());
  } else {
    inner = div().relative().h(o.height).w_full()
      .child(v_flex().id("board-scroll").absolute().top(0).left(0).size_full().overflow_y_scrollbar().px(8).pb(8).children(items.map(draw)));
  }
  return well(s, inner);
}

export function rowHeight(it) {
  return it.kind === "header" ? HEADER_H : it.kind === "empty" || it.kind === "more" ? LINE_H : ROW_H[it.rv.lines];
}
