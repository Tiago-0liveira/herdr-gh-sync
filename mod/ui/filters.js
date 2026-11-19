// The filter bar: search, then a filter button + chips (narrow/default) or dropdowns (wide/board).
import { Input } from "gpui-base";
import { div, h_flex, v_flex, icon, iconButton } from "./kit.js";

/** o: { bp, hm, input, q, chips, groups, onClearQ, onChip(key), onDropdown(group, e, cx), searchFocused } */
export function filterBar(s, o) {
  const wide = o.bp === "wide" || o.bp === "board";
  const search = h_flex().id("search").h(28).px(8).gap(6).items_center().rounded(s.rad(7)).border_1().border_color(o.searchFocused ? s.r.inputFocus : s.r.inputBorder)
    .when(wide && o.bp === "board", (x) => x.w(o.searchW ?? 320)).when(!(wide && o.bp === "board"), (x) => x.flex_1().min_w(0))
    .cursor_text().on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); o.onFocus(cx); })
    .child(icon(s, "search", 13, s.r.sec))
    .child(div().flex_1().min_w(0).child(Input.new(o.input).h_full().text_size(s.ts(12))))
    .when(Boolean(o.q), (x) => x.child(iconButton(s, "search-clear", "x", (e, cx) => o.onClearQ(cx), { size: 12, tooltip: "Clear search" })))
    .when(!o.q, (x) => x.child(div().px(4).rounded(s.rad(4)).border_1().border_color(s.r.divider).text_size(s.ts(10.5)).text_color(s.r.sec).child("/")));
  let bar = h_flex().gap(6).items_center().flex_none().child(search)
    .when(wide, (x) => x.children(o.groups.map((g) => {
      const set = g.options.find((op) => op.on);
      return h_flex().id(`dd-${g.key}`).h(o.tab ? 28 : 24).pl(8).pr(6).gap(4).flex_none().items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).cursor_pointer()
        .text_size(s.ts(12)).text_color(set ? s.r.text : s.r.textMuted).when(Boolean(set), (y) => y.bg(s.r.rowHover)).hover((y) => y.bg(s.r.rowHover))
        .on_click((e, cx) => o.onDropdown(g, e, cx))
        .child(set ? set.text : g.label).child(icon(s, "chevron-down", 11, s.r.sec));
    })));
  bar = o.tab ? bar.h(40).px(12).pb(8).when(o.wrap, (x) => x.flex_wrap().h_auto()).child(div().flex_1()).when(Boolean(o.right), (x) => x.child(o.right)) : bar.px(8).pt(8).pb(4);
  const chips = !wide && o.hm === "full" && o.chips.length
    ? h_flex().flex_wrap().px(8).pt(2).pb(4).gap(4).flex_none().children(o.chips.map((c) => h_flex().id(`chip-${c.key}`).h(22).pl(8).pr(4).gap(4).items_center().rounded(s.rad(6)).bg(s.r.rowHover).text_size(s.ts(12)).text_color(s.r.text)
      .child(c.text).child(iconButton(s, `chip-x-${c.key}`, "x", (e, cx) => o.onChip(c.key, cx), { size: 11, tooltip: "Remove" }).size(16))))
    : null;
  return v_flex().flex_none().child(bar).when(Boolean(chips), (x) => x.child(chips));
}
