// The Sort button (filter-button look) and the Sort menu (#artboard-V2Sort). View models: lib/sort.js.
import { div, h_flex, v_flex, icon, iconButton } from "./kit.js";

/** b: sortButton(); o: { h, onOpen(e, cx), onClear(cx) } */
export function sortButtonEl(s, b, o) {
  let el = h_flex().id("fb-sort").h(o.h ?? 24).gap(5).flex_none().items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12))
    .tooltip(b.tooltip).on_click((e, cx) => o.onOpen(e, cx));
  if (!b.set) {
    return el.pl(8).pr(8).border_1().border_color(s.r.inputBorder).text_color(s.r.textMuted).hover((y) => y.bg(s.r.rowHover))
      .child(icon(s, "arrow-up-down", 12, s.r.sec)).child("Sort");
  }
  el = el.pl(6).pr(2).bg(s.r.rowHover).text_color(s.r.text);
  return el.child(icon(s, "arrow-up-down", 12, s.r.textMuted)).child(div().max_w(140).truncate().child(b.text)).child(icon(s, b.icon, 12, s.r.textMuted))
    .child(iconButton(s, "fb-x-sort", "x", (e, cx) => o.onClear(cx), { size: 11, tooltip: "Back to board order" }).size(18));
}

/** m: sortMenu(); o: { at, onRow(row, cx), onReset(cx), onKey(e, cx), handle }. Rows are keys then order, numbered for ↑↓. */
export function sortMenuView(s, m, o) {
  const row = (r, n, dir) => {
    let el = h_flex().id(`sm-${n}`).h(31).px(8).gap(9).flex_none().items_center().rounded(s.rad(7)).cursor_pointer().text_color(s.r.text).text_size(s.ts(13))
      .when(n === o.at, (x) => x.bg(s.r.rowHover)).hover((x) => x.bg(s.r.rowHover))
      .on_click((_e, cx) => o.onRow(r, cx))
      .child(div().w(14).flex_none().when(r.on, (x) => x.child(icon(s, "check", 14, s.r.text))))
      .child(div().flex_1().min_w(0).truncate().child(r.text));
    return dir ? el.child(icon(s, r.icon, 13, s.r.sec)) : el;
  };
  const order = m.order ?? [];
  return v_flex().id("sort-menu").track_focus(o.handle).on_key_down((e, cx) => o.onKey(e, cx)).w_full().p(5).bg(s.r.popoverBg).text_size(s.ts(13))
    .child(h_flex().h(30).flex_none().px(8).items_center()
      .child(div().flex_1().text_size(s.ts(12)).font_semibold().text_color(s.r.text).child(m.title))
      .when(m.reset, (x) => x.child(div().id("sm-reset").px(6).h(22).flex().items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12)).text_color(s.r.textMuted)
        .hover((y) => y.bg(s.r.rowHover).text_color(s.r.text)).on_click((_e, cx) => o.onReset(cx)).child("Reset"))))
    .children(m.keys.map((r, n) => row(r, n, false)))
    .when(order.length > 0, (x) => x.child(div().h(1).my(4).bg(s.r.divider))
      .child(div().px(8).pt(4).pb(6).text_size(s.ts(11)).text_color(s.r.sec).child("Order"))
      .children(order.map((r, n) => row(r, m.keys.length + n, true))))
    .child(div().h(28).flex_none().px(8).flex().items_center().text_size(s.ts(11)).text_color(s.r.sec).child(m.foot));
}
