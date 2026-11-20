// The Board tab's Table view (pane-design.md §6a, #artboard-V2Table): draws tableView() one to one.
import { Scrollbar, v_virtual_list } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, svg, iconPath, avatar, idText, syncGlyph, workerChip } from "./kit.js";

const HEAD_H = 32, ROW_H = 36, FOOT_H = 36; // the footer is a virtual-list item, so it shares the row height

/** The Table | Board segmented control in header row 1. */
export function viewSwitch(s, view, onSwitch) {
  const seg = (id, name, label) => {
    const on = view === id;
    return h_flex().id(`vs-${id}`).h(22).px(8).gap(5).items_center().rounded(s.rad(5)).cursor_pointer().text_size(s.ts(12))
      .bg(on ? s.r.selectedBg : alpha(s.t.background, 0)).text_color(on ? (s.win98 ? s.r.selectedFg : s.r.text) : s.r.textMuted).when(on, (x) => x.font_medium())
      .when(!on, (x) => x.hover((y) => y.bg(s.r.rowHover)))
      .on_click((e, cx) => { cx.stop_propagation(); if (!on) onSwitch(id, cx); })
      .child(svg(iconPath(name)).size(13)).child(label);
  };
  return h_flex().id("view-switch").flex_none().p(2).gap(2).items_center().rounded(s.rad(7)).border_1().border_color(s.r.inputBorder)
    .tooltip("Table or Board ( ⇧T )")
    .child(seg("table", "table", "Table")).child(seg("board", "board", "Board"));
}

function cell(s, col, last) {
  let c = h_flex().h_full().px(10).gap(6).items_center().min_w(0);
  c = col.width == null ? c.flex_1().min_w(col.min ?? 0) : c.w(col.width).flex_none();
  return last ? c : c.border_r(1).border_color(s.r.divider);
}

const STATE = {
  open: { icon: "issues", color: (s) => s.t.ansi2 },
  completed: { icon: "circle-check", color: (s) => s.t.ansi5 },
  not_planned: { icon: "circle-slash", color: (s) => s.t.dim },
};
const PR = { open: "ansi2", merged: "ansi5", closed: "ansi1" };

function statusPill(s, st) {
  const c = s.statusColor(st.color);
  if (s.win98) {
    return h_flex().h(20).px(8).gap(5).flex_none().items_center().bg(s.t.input).border_1().border_color(s.r.divider).text_size(s.ts(11.5)).text_color(s.r.text)
      .child(div().size(7).bg(c)).child(st.name);
  }
  return h_flex().h(20).px(8).gap(5).flex_none().items_center().rounded(10).bg(alpha(c, 16)).border_1().border_color(alpha(c, 45))
    .text_size(s.ts(11.5)).font_medium().text_color(c).child(div().min_w(0).truncate().child(st.name));
}

function bar(s, p, compact) {
  const W = compact ? 40 : 56;
  if (p.segmented) {
    const seg = Math.max(1, Math.floor((W - 2 * (p.total - 1)) / p.total));
    return h_flex().w(W).h(6).gap(2).flex_none().children(Array.from({ length: p.total }, (_, n) =>
      div().w(seg).h(6).rounded(s.rad(2)).bg(n < p.done ? s.t.ansi5 : s.win98 ? s.t.raised : s.r.inputBorder)));
  }
  return div().w(W).h(6).flex_none().rounded(s.rad(2)).bg(s.r.inputBorder).child(div().h_full().rounded(s.rad(2)).bg(s.t.ansi5).w(Math.round((W * p.pct) / 100)));
}

const mono = (s, el) => (s.mono ? el.font_family(s.mono) : el);

function titleCell(s, r, o) {
  const st = STATE[r.state];
  const closed = r.state !== "open";
  const glyph = div().relative().size(14).flex_none().ml(4).mr(8)
    .child(svg(iconPath(st.icon)).size(14).text_color(st.color(s)))
    .when(r.blocked, (x) => x.child(div().absolute().right(-2).bottom(-2).size(10).rounded(5).bg(r.selected ? s.r.selectedBg : s.t.background).flex().items_center().justify_center()
      .child(div().size(7).rounded(4).bg(s.t.blocked))));
  const chevron = div().id(`tb-chev-${r.key}`).size(16).flex_none().flex().items_center().justify_center()
    .when(Boolean(r.chevron), (x) => x.cursor_pointer().rounded(s.rad(4)).hover((y) => y.bg(s.r.rowHover))
      .on_click((e, cx) => { cx.stop_propagation(); o.onFold(r, cx); })
      .child(icon(s, r.chevron === "open" ? "chevron-down" : "chevron-right", 11, s.r.textMuted)));
  return [chevron, glyph,
    div().min_w(0).flex_shrink_1().truncate().text_size(s.ts(13)).text_color(closed ? s.r.textMuted : s.r.text).child(r.title),
    div().id(`tb-id-${r.key}`).flex_none().ml(6).child(mono(s, idText(s, r.idText).text_size(s.ts(12)))).when(r.pendingId, (x) => x.tooltip(o.bornTip ?? "Created in the hub · gets a number at the next cycle")),
    div().flex_1(),
    ...(r.worker ? [div().ml(8).child(workerChip(s, `tb-w-${r.key}`, { text: r.worker, state: "claim" }).h(18))] : []),
    ...(r.sync ? [div().ml(8).child(syncGlyph(s, `tb-s-${r.key}`, r.sync === "error" ? "error" : r.sync, o.syncTip?.(r)))] : []),
  ];
}

function bodyCell(s, col, r, o) {
  switch (col.id) {
    case "num": return [div().flex_1(), mono(s, div().text_size(s.ts(11)).text_color(s.r.sec).child(r.number != null ? String(r.number) : ""))];
    case "title": return titleCell(s, r, o);
    case "sort": {
      const v = r.sortValue;
      return v ? [mono(s, div().min_w(0).truncate().text_size(s.ts(11.5)).text_color(v.missing ? s.r.sec : s.r.text).child(v.text))] : [];
    }
    case "assignees": {
      if (!r.assignees.first) return [];
      const a = r.assignees;
      if (col.mode === "avatar") return [avatar(s, a.first.initials, 18)];
      return [avatar(s, a.first.initials, 18), div().min_w(0).truncate().text_size(s.ts(12.5)).text_color(s.r.text).child(a.first.login),
        ...(a.more ? [div().flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).child(`+${a.more}`)] : [])];
    }
    case "status": return [statusPill(s, r.status)];
    case "prs": {
      if (!r.prs) return [];
      return [svg(iconPath("git-pull-request")).size(13).flex_none().text_color(s.t[PR[r.prs.first.state] ?? "ansi2"]),
        mono(s, div().text_size(s.ts(12)).text_color(s.r.text).child(`#${r.prs.first.number}`)),
        ...(r.prs.more ? [div().text_size(s.ts(11.5)).text_color(s.r.sec).child(`+${r.prs.more}`)] : [])];
    }
    case "progress": {
      if (!r.progress) return [];
      const p = r.progress, compact = col.mode === "compact";
      return [mono(s, div().min_w(34).flex_none().whitespace_nowrap().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(`${p.done} / ${p.total}`)), bar(s, p, compact),
        ...(compact ? [] : [div().w(34).flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).text_right().child(`${p.pct}%`)])];
    }
    default: return [];
  }
}

/** tv: tableView(); o: { width, height, onOpen(key, e, cx), onFold(row, cx), onPick(key, field, e, cx), onMenu, onNew, syncTip(row) } */
export function table(s, tv, o) {
  const cols = tv.columns, lastI = cols.length - 1;
  const head = h_flex().id("tb-head").h(HEAD_H).flex_none().w_full().border_b(1).border_color(s.r.divider).text_size(s.ts(12)).font_medium().text_color(s.r.textMuted)
    .children(cols.map((c, n) => {
      let el = cell(s, c, n === lastI);
      if (c.id === "title") el = el.pl(30);
      if (c.id === "add") return el.justify_center().child(icon(s, "plus", 13, s.t.dim));
      const on = Boolean(c.sorted) || c.id === "sort";
      const dir = c.sorted ?? c.dir;
      return el.child(div().min_w(0).truncate().when(on, (x) => x.text_color(s.r.text)).child(c.label))
        .when(on && Boolean(dir), (x) => x.child(svg(iconPath(dir === "asc" ? "arrow-up" : "arrow-down")).size(12).flex_none().text_color(s.t.accent)));
    }));
  const rowEl = (r) => {
    const fill = r.selected ? s.r.selectedBg : r.fresh ? alpha(s.t.accent, 14) : null;
    let row = h_flex().id(`tb-row-${r.key}`).h(ROW_H).flex_none().w_full().border_b(1).border_color(s.r.divider).cursor_pointer()
      .when(Boolean(fill), (x) => x.bg(fill)).hover((x) => x.bg(r.selected ? s.r.selectedBg : s.r.rowHover))
      .on_click((e, cx) => o.onOpen(r.key, e, cx))
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); o.onMenu?.(r.key, e, cx); });
    return row.children(cols.map((c, n) => {
      let el = cell(s, c, n === lastI).children(bodyCell(s, c, r, o));
      if (c.id === "title") el = el.pl(10 + r.depth * 18).px(0).pr(10);
      if (c.id === "status" || c.id === "assignees") {
        const field = c.id === "status" ? "Status" : "assignees";
        el = el.id(`tb-${c.id}-${r.key}`).on_click((e, cx) => { cx.stop_propagation(); o.onPick(r.key, field, e, cx); });
      }
      return el;
    }));
  };
  const foot = h_flex().id("tb-foot").h(FOOT_H).flex_none().px(14).gap(8).items_center().cursor_pointer().text_size(s.ts(12)).text_color(s.r.textMuted)
    .hover((x) => x.bg(s.r.rowHover).text_color(s.r.text)).on_click((e, cx) => o.onNew(e, cx))
    .child(icon(s, "plus", 13, null)).child("New issue").child(div().px(4).rounded(s.rad(4)).border_1().border_color(s.r.divider).text_size(s.ts(10.5)).text_color(s.r.sec).child("n"));
  const bodyH = Math.max(ROW_H, o.height - HEAD_H - 1);
  let el = v_flex().id("table").w(o.width).h(o.height).flex_none().border_t(1).border_color(s.r.divider)
    .child(head)
    // Up to 60 rows a plain scroll area (as the stacked board does); past that a virtual list of 36 px rows.
    .child(tv.rows.length <= 60
      ? v_flex().id("tb-body").w_full().h(bodyH).overflow_y_scrollbar().children(tv.rows.map(rowEl)).child(foot)
      : div().relative().w_full().h(bodyH)
      .child(v_virtual_list("tb-body", tv.rows.length + 1, ROW_H, (n) => (n < tv.rows.length ? tv.rows[n].key : "__foot"),
        (range) => Array.from({ length: range.end - range.start }, (_, k) => { const n = range.start + k; return n < tv.rows.length ? rowEl(tv.rows[n]) : foot; })).size_full())
      .child(Scrollbar.vertical("tb-body").viewport_from_layout().absolute().inset_0()));
  if (s.win98) el = el.mx(8).mb(8).bg(s.t.input).border_1();
  return el;
}
