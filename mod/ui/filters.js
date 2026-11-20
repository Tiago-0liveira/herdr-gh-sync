// The filter bar (v2, design §8): the search field, then the Assignee, Label, Worker and State buttons.
// In the panel they sit on their own row under search; in the Board tab they share row 2 with it.
import { Input } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, iconButton, avatar } from "./kit.js";
import { filterRowH } from "../lib/view.js";
import { sortButtonEl } from "./sort.js";

/** o: { bp, input, q, buttons (filterButtons()), searchFocused, onFocus, onClearQ, onOpen(kind, e, cx), onClear(kind, cx), sort? (sortButton()), onSort(e, cx), onSortClear(cx), needs? ({ on, count, onToggle(cx) }), tab?, searchW?, wrap?, right? } */
export function filterBar(s, o) {
  const search = h_flex().id("search").h(28).px(8).gap(6).items_center().rounded(s.rad(7)).border_1().border_color(o.searchFocused ? s.r.inputFocus : s.r.inputBorder)
    .when(Boolean(o.tab), (x) => x.w(o.searchW ?? 320).flex_none()).when(!o.tab, (x) => x.flex_1().min_w(0))
    .cursor_text().on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); o.onFocus(cx); })
    .child(icon(s, "search", 13, s.r.sec))
    .child(div().flex_1().min_w(0).child(Input.new(o.input).h_full().text_size(s.ts(12))))
    .when(Boolean(o.q), (x) => x.child(iconButton(s, "search-clear", "x", (e, cx) => o.onClearQ(cx), { size: 12, tooltip: "Clear search" })))
    .when(!o.q, (x) => x.child(div().px(4).rounded(s.rad(4)).border_1().border_color(s.r.divider).text_size(s.ts(10.5)).text_color(s.r.sec).child("/")));
  const buttons = filterButtonsRow(s, o.buttons, { h: o.tab ? 28 : 24, onOpen: o.onOpen, onClear: o.onClear });
  const sortEl = o.sort ? sortButtonEl(s, o.sort, { h: o.tab ? 28 : 24, onOpen: o.onSort, onClear: o.onSortClear }) : null;
  if (o.tab) {
    return h_flex().id("filter-row").flex_none().px(12).pb(8).gap(6).items_center().when(o.wrap, (x) => x.flex_wrap()).when(!o.wrap, (x) => x.h(40))
      .child(search).children(buttons).when(Boolean(sortEl), (x) => x.child(sortEl)).when(Boolean(o.needs), (x) => x.child(needsToggle(s, o.needs))).child(div().flex_1()).when(Boolean(o.right), (x) => x.child(o.right));
  }
  return v_flex().flex_none()
    .child(h_flex().px(8).pt(8).pb(6).items_center().flex_none().child(search))
    .child(h_flex().id("filter-buttons").px(8).pb(6).gap(6).flex_wrap().items_center().flex_none().children(buttons)
      .when(Boolean(sortEl), (x) => x.child(div().flex_1()).child(sortEl)))
    .when(Boolean(o.needs), (x) => x.child(h_flex().id("filter-needs").px(8).pb(6).flex_none().child(needsToggle(s, o.needs))));
}

/** The "Needs you first" toggle: h28, radius 6, 1 px input border, 12 px muted; on, the blocked tint. */
function needsToggle(s, n) {
  const c = s.t.blocked;
  return h_flex().id("needs-first").h(28).px(8).gap(6).flex_none().items_center().rounded(s.rad(6)).border_1().cursor_pointer().text_size(s.ts(12))
    .border_color(n.on ? alpha(c, 45) : s.r.inputBorder).text_color(n.on ? c : s.r.textMuted)
    .when(n.on, (x) => x.bg(alpha(c, 14))).when(!n.on, (x) => x.hover((y) => y.bg(s.r.rowHover)))
    .on_click((_e, cx) => n.onToggle(cx))
    .child("Needs you first")
    .when(n.count > 0, (x) => x.child(div().px(5).h(16).rounded(s.rad(8)).flex().items_center().text_size(s.ts(10.5)).font_semibold().text_color(n.on ? c : s.r.textMuted)
      .bg(n.on ? alpha(c, 22) : s.t.hover).child(String(n.count))));
}

/** A label's dot in its GitHub color, with a 1 px input ring so it reads on any background (labels.js has the full rule). */
export const labelDot = (s, hex, size = 12) => (hex
  ? div().size(size).flex_none().rounded(size).bg(`#${hex}`).border_1().border_color(s.r.inputBorder)
  : div().size(size).flex_none().rounded(size).border_1().border_color(s.r.textMuted));

/** The closed filter buttons (design §8): empty = input border + muted; set = hover fill, its value, and a clearing ✕.
 *  buttons: filterButtons(); o: { h, onOpen(kind, e, cx), onClear(kind, cx) } */
export function filterButtonsRow(s, buttons, o) {
  return buttons.map((b) => {
    let el = h_flex().id(`fb-${b.kind}`).h(o.h ?? 24).gap(5).flex_none().items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12))
      .on_click((e, cx) => o.onOpen(b.kind, e, cx));
    if (!b.set) return el.pl(8).pr(6).border_1().border_color(s.r.inputBorder).text_color(s.r.textMuted).hover((y) => y.bg(s.r.rowHover))
      .child(b.text).child(icon(s, "chevron-down", 11, s.r.sec));
    el = el.pl(6).pr(2).bg(s.r.rowHover).text_color(s.r.text);
    if (b.kind === "assignee") el = el.child(avatar(s, b.avatar, 16));
    if (b.kind === "label" && b.dots?.length) el = el.child(h_flex().flex_none().children(b.dots.map((d, n) => div().when(n > 0, (x) => x.ml(-4)).child(labelDot(s, d, 10)))));
    if (b.kind === "worker") el = el.child(icon(s, "agent", 13, s.t.working));
    return el.child(div().max_w(140).truncate().child(b.text))
      .child(iconButton(s, `fb-x-${b.kind}`, "x", (e, cx) => o.onClear(b.kind, cx), { size: 11, tooltip: "Clear" }).size(18));
  });
}

/** A filter menu (#artboard-V2Filters): header + Clear, search, then rows with a 14 px check column. */
export function filterMenuView(s, m, o) {
  const H = filterRowH(m.kind);
  const row = (r, n) => {
    let el = h_flex().id(`fm-${n}`).h(H).px(8).gap(8).flex_none().items_center().rounded(s.rad(7)).cursor_pointer().text_color(s.r.text)
      .when(n === o.at, (x) => x.bg(s.r.rowHover)).hover((x) => x.bg(s.r.rowHover))
      .on_click((_e, cx) => o.onRow(r, cx))
      .child(div().w(14).flex_none().when(r.on, (x) => x.child(icon(s, "check", 14, s.r.text))));
    if (m.kind === "assignee") el = el.child(avatar(s, r.avatar, 20));
    if (m.kind === "label") el = el.child(labelDot(s, r.color));
    if (m.kind === "worker") el = el.child(icon(s, r.value === "any" ? "agent" : "agent", 16, s.t.working));
    const two = r.description != null || m.kind === "label" || m.kind === "worker";
    const main = div().min_w(0).truncate().text_size(s.ts(13)).when(m.kind === "label", (x) => x.font_medium()).child(r.text);
    el = el.child(two
      ? v_flex().flex_1().min_w(0).child(main).when(Boolean(r.description), (x) => x.child(div().min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(r.description)))
      : div().flex_1().min_w(0).child(main));
    return r.hint ? el.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(r.hint)) : el;
  };
  const items = m.rows.flatMap((r, n) => [...(m.selectedCount && n === m.selectedCount ? [div().h(1).my(4).bg(s.r.divider)] : []), row(r, n)]);
  return v_flex().id("filter-menu").track_focus(o.handle).on_key_down((e, cx) => o.onKey(e, cx)).w_full().p(5).bg(s.r.popoverBg).text_size(s.ts(13))
    .child(h_flex().h(30).flex_none().px(8).items_center()
      .child(div().flex_1().text_size(s.ts(12)).font_semibold().text_color(s.r.text).child(o.title))
      .when(o.set, (x) => x.child(div().id("fm-clear").px(6).h(22).flex().items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12)).text_color(s.r.textMuted)
        .hover((y) => y.bg(s.r.rowHover).text_color(s.r.text)).on_click((_e, cx) => o.onClear(cx)).child("Clear"))))
    .when(Boolean(o.input), (x) => x.child(div().mx(3).mb(8).h(28).flex_none().px(8).flex().items_center().rounded(s.rad(7)).border_1().border_color(s.t.accent)
      .child(Input.new(o.input).h_full().text_size(s.ts(12.8)))))
    .child(v_flex().id("fm-list").w_full().flex_none().h(Math.max(32, Math.min(320, m.rows.length * H + (m.selectedCount ? 9 : 0)))).overflow_y_scrollbar().children(items)
      .when(m.rows.length === 0, (x) => x.child(div().px(8).h(32).flex().items_center().text_color(s.r.sec).child("No matches"))));
}
