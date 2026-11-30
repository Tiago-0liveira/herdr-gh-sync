// The Board tab's Table view (pane-design.md §6a, v3 "Table", #artboard-V3Table): draws tableView() one to one.
import { Scrollbar, v_virtual_list } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { localCell } from "../lib/local.js";
import { agentStack } from "../lib/issue-agents.js";
import { agentBarWidth, AGENT_COUNT_W } from "../lib/table.js";
import { div, h_flex, v_flex, icon, svg, iconPath, avatar, idText, segments, workerChip, agentIcon, openButton, kindPill, localTag, pulse, iconButton } from "./kit.js";
import { label } from "./label.js";

const HEAD_H = 32, ROW_H = 36;
/** The resize handle's hit zone, inside the header cell's right edge (the next cell would paint over an outer half). */
export const HANDLE_W = 8;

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
  const c = h_flex().h_full().px(10).gap(6).items_center().min_w(0).w(col.width).flex_none();
  return last ? c : c.border_r(1).border_color(s.r.divider);
}

const STATE = {
  open: { icon: "issues", color: (s) => s.t.ansi2 },
  completed: { icon: "circle-check", color: (s) => s.t.ansi5 },
  not_planned: { icon: "circle-slash", color: (s) => s.t.dim },
};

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
  const muted = closed || r.group === "Done" || r.archived || r.ghost;
  const rid = r.id ?? r.key; // a sub-issue shown under its parent too has its own row key
  const n = r.ask;
  // A pinned Needs you row: after the id, the kind pill, the start of the question and "N options" (no reply box).
  const ask = n ? [div().flex_none().ml(8).child(kindPill(s, n, `tb-kp-${r.key}`)),
    div().min_w(0).flex_shrink_1().ml(6).truncate().text_size(s.ts(12)).text_color(s.r.textMuted).child(n.line),
    ...(n.optionsHint ? [div().flex_none().ml(6).text_size(s.ts(11)).text_color(s.r.sec).child(n.optionsHint)] : [])] : [];
  // Row actions on the hovered and the selected Needs you row: reply, terminal, then done (a question) or peek (permission).
  const acts = n && hot(r, o) && o.onAsk ? (n.kind === "gone" ? [["done", "x", "Dismiss ( d )"]] : [["reply", "reply", "Reply ( r )"], ["terminal", "square-terminal", "Go to terminal ( t )"],
    n.kind === "permission" ? ["peek", "eye", "Peek ( p )"] : ["done", "check", "Done ( d )"]])
    .map(([a, ic, tip]) => div().ml(2).child(iconButton(s, `tb-ask-${a}-${r.key}`, ic, (e, cx) => o.onAsk(rid, a, cx), { size: 12, tooltip: tip }).size(20))) : [];
  return [chevron, glyph,
    div().min_w(0).flex_shrink_1().truncate().text_size(s.ts(13)).text_color(muted ? s.r.textMuted : s.r.text).child(r.title),
    div().id(`tb-id-${r.key}`).flex_none().ml(6).child(mono(s, idText(s, r.idText).text_size(s.ts(12)))),
    ...(r.subOf ? [div().flex_none().ml(6).text_size(s.ts(12)).text_color(s.r.textMuted).child(`sub-issue of ${r.subOf}`)] : []),
    ...(r.doneText ? [div().flex_none().ml(6).text_size(s.ts(11)).text_color(s.r.sec).child(r.doneText)] : []),
    ...(r.why ? [whyTag(s, r.why)] : []),
    ...ask, ...acts,
    ...(hot(r, o) && o.onGithub ? [div().ml(4).child(openButton(s, `tb-gh-${r.key}`, "Open issue on github.com ( g )", (e, cx) => o.onGithub(rid, cx)))] : []),
    div().flex_1(),
    ...(r.worker ? [div().ml(8).child(workerChip(s, `tb-w-${r.key}`, { text: r.worker, state: "claim" }).h(18))] : []),
  ];
}

/** Why a sub-issue under its parent is off the board ("filtered", "in Needs you", "not assigned to you"): 11 sec, like doneText. */
const whyTag = (s, text) => div().flex_none().ml(6).text_size(s.ts(11)).text_color(s.r.sec).child(text);

/** A sub-issue the hub doesn't hold: its number in muted mono with external-link 11, as the issue view lists it. */
function refTitleCell(s, r) {
  return [div().size(16).flex_none(), div().size(14).flex_none().ml(4).mr(8).flex().items_center().justify_center().child(icon(s, "external-link", 11, s.r.sec)),
    div().flex_none().child(mono(s, idText(s, r.idText, s.r.textMuted).text_size(s.ts(12)))), whyTag(s, r.why), div().flex_1()];
}

function bodyCell(s, col, r, o) {
  if (r.kind === "ref") return col.id === "title" ? refTitleCell(s, r) : [];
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
    case "local": return localCellEl(s, col, r);
    case "progress": {
      if (!r.progress) return [];
      const p = r.progress, compact = col.mode === "compact";
      return [mono(s, div().min_w(34).flex_none().whitespace_nowrap().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(`${p.done} / ${p.total}`)), bar(s, p, compact),
        ...(compact ? [] : [div().w(34).flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).text_right().child(`${p.pct}%`)])];
    }
    case "agent": return agentCell(s, col, r, o);
    case "labels": return [...r.labels.items.map((l) => label(s, l, { small: true, selected: r.selected })),
      ...(r.labels.more ? [div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(`+${r.labels.more}`)] : [])];
    default: return [];
  }
}

/** The hovered and the selected row show the open buttons and the Start button. */
const hot = (r, o) => r.selected || o.rowHot === r.key;
const num = (s, text, color) => mono(s, div().flex_none().whitespace_nowrap().text_size(s.ts(11.5)).text_color(color).child(text));
const arrow = (s, name, c) => h_flex().flex_none().gap(1).items_center()
  .child(svg(iconPath(name)).size(10).flex_none().text_color(c.zero ? s.t.dim : s.r.text)).child(num(s, c.text, c.zero ? s.t.dim : s.r.text));

/** Local: uncommitted files, +/− lines, ↑ ↓ against the base (spec 2026-11-23 §1). Unknown is an empty cell. */
function localCellEl(s, col, r) {
  const v = localCell(r.local, col.mode);
  if (!v) return [];
  const lead = v.dot ? div().size(7).flex_none().rounded(4).bg(s.t.working)
    : icon(s, v.kind === "clean" ? "check" : "git-branch", 12, s.t.dim);
  return [lead,
    ...(v.files ? [div().flex_none().whitespace_nowrap().text_size(s.ts(12)).text_color(s.r.text).child(v.files)] : []),
    ...(v.word ? [div().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.textMuted).child(v.word)] : []),
    ...(v.added ? [h_flex().flex_none().gap(3).child(num(s, v.added, s.t.ansi2)).child(num(s, v.removed, s.t.ansi1))] : []),
    h_flex().flex_none().gap(5).items_center().child(arrow(s, "arrow-up", v.ahead)).child(arrow(s, "arrow-down", v.behind)),
    ...(v.more ? [div().flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).child(v.more)] : [])];
}

/** Agent column: the agents running in the issue (up to 3 icons, "+n"), then the v2.5 count, a 48 px bar and the step
 *  label in full mode; compact shows the icons only (or, with no agents here, the v2.5 count and segments).
 *  A startable row (Ready, unclaimed) shows a quiet Start button on hover and while selected. */
function agentCell(s, col, r, o) {
  const compact = col.mode === "compact", run = r.agent;
  const stack = agentStack(r.agents, compact ? "compact" : "full");
  if (r.startable && hot(r, o) && !stack) {
    return [h_flex().id(`tb-start-${r.key}`).h(22).px(8).gap(5).flex_none().items_center().rounded(s.rad(5)).border_1().border_color(s.r.inputBorder).cursor_pointer()
      .text_size(s.ts(11.5)).text_color(s.r.textMuted).hover((x) => x.bg(s.r.rowHover).text_color(s.r.text))
      .on_click((e, cx) => { cx.stop_propagation(); o.onStart?.(r.id ?? r.key, e, cx); })
      .child(icon(s, "play", 11, null)).child("Start")];
  }
  const surface = r.selected ? s.r.selectedBg : s.t.background;
  const icons = stack ? [h_flex().flex_none().gap(3).items_center().children(stack.icons.map((ic) => agentIcon(s, ic.program, ic.status, 14, { surface })))
    .when(stack.more > 0, (x) => x.child(div().flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).child(`+${stack.more}`)))] : [];
  if (stack && compact) return icons;
  if (!run) return icons;
  const count = run.total ? `${run.index}/${run.total}` : "";
  return [...icons, mono(s, div().min_w(stack ? 0 : AGENT_COUNT_W).flex_none().whitespace_nowrap().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(count)),
    segments(s, run.segs, 4, { width: agentBarWidth(col, !!stack) }),
    ...(compact ? [] : [div().min_w(0).flex_1().truncate().text_size(s.ts(12)).text_color(s.r.text).child(run.label || (run.live ? "" : "claimed"))])];
}

const sortArrow = (s, dir) => svg(iconPath(dir === "asc" ? "arrow-up" : "arrow-down")).size(12).flex_none().text_color(s.t.accent);

/** The 8 px zone at a resizable header's right edge; its 2 px accent line shows on hover and while dragging. */
function handle(s, c, o) {
  const active = o.drag?.kind === "resize" && o.drag.id === c.id && o.drag.live;
  const lit = active || o.hot === c.id;
  return h_flex().id(`tb-hh-${c.id}`).absolute().top(0).right(0).w(HANDLE_W).h_full().justify_end().cursor_col_resize()
    .on_hover((on, cx) => o.onHot?.(on ? c.id : null, cx))
    .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); o.onHeadDown("resize", c.id, e, cx); })
    .child(div().w(2).h_full().bg(lit ? s.t.accent : alpha(s.t.accent, 0)));
}

function headCell(s, c, n, last, o) {
  const moving = o.drag?.live && o.drag.kind === "move" && o.drag.id === c.id && c.movable;
  let el = cell(s, c, last).id(`tb-h-${c.id}`).relative();
  if (c.id === "title") el = el.pl(30);
  if (c.movable) el = el.cursor_grab();
  if (moving) el = el.bg(alpha(s.r.rowHover, 35));
  el = el.on_mouse_down("left", (e, cx) => o.onHeadDown("move", c.id, e, cx));
  const on = Boolean(c.sorted) || c.id === "sort";
  const dir = c.sorted ?? c.dir;
  const tip = o.headTip?.(c.id);
  if (tip) el = el.tooltip(tip);
  return el.child(div().min_w(0).truncate().when(on, (x) => x.text_color(s.r.text)).child(c.label))
    .when(on && Boolean(dir), (x) => x.child(sortArrow(s, dir)))
    .when(c.resizable, (x) => x.child(handle(s, c, o)));
}

/** The header being carried: where the pointer holds it, not where it will land. */
function lifted(s, c, d) {
  const dir = c.sorted ?? c.dir;
  return h_flex().id("tb-lift").absolute().top(0).left(d.x - (d.x0 - c.x)).w(c.width).h(HEAD_H).px(10).gap(6).items_center()
    .bg(s.r.popoverBg).border_1().border_color(s.r.inputBorder).rounded(s.rad(6)).shadow_lg().cursor_grabbing()
    .text_size(s.ts(12)).font_medium().text_color(s.r.text)
    .child(svg(iconPath("grip")).size(12).flex_none().text_color(s.r.sec))
    .child(div().min_w(0).truncate().child(c.label))
    .when(Boolean(c.sorted ?? c.dir), (x) => x.child(sortArrow(s, dir)));
}

/**
 * tv: tableView(); o: { width, height, onOpen(issueId, e, cx, rowKey), onUrl?(url, rowKey, cx) (a sub-issue outside the scope), onFold(row, cx), onMenu, reviews?(key) → chips, rowHot, onRowHot(key, on, cx), onStart?(key, e, cx),
 * onGithub?(key, cx), onAgents?(key, e, cx), agentsTip?(row), localTip?(row), headTip?(columnId),
 * drag, hot, onHot(id, cx), onHeadDown(kind, id, e, cx), onDragMove(e, cx), onDragUp(e, cx), onDragCancel(cx) }.
 * The move and up events carry `bounds` of the content, so boardtab.js turns them into content x (e.position.x - e.bounds.x).
 */
export function table(s, tv, o) {
  const cols = tv.columns, lastI = cols.length - 1, cw = Math.max(tv.contentWidth, o.width);
  const d = o.drag ?? null;
  const live = d?.live ? d : null;
  const head = h_flex().id("tb-head").h(HEAD_H).flex_none().w_full().border_b(1).border_color(s.r.divider).text_size(s.ts(12)).font_medium().text_color(s.r.textMuted)
    .children(cols.map((c, n) => headCell(s, c, n, n === lastI, o)));
  /** The Archive group's row (in place of the "New issue" footer): chevron, icon, name, count, "done before today". */
  const archiveEl = (r) => h_flex().id("tb-archive").h(ROW_H).flex_none().w(cw).px(14).gap(8).items_center().border_b(1).border_color(s.r.divider).cursor_pointer()
    .when(r.key === o.selected, (x) => x.bg(s.r.selectedBg)).hover((x) => x.bg(s.r.rowHover))
    .on_click((e, cx) => o.onFold(r, cx))
    .child(icon(s, r.chevron === "open" ? "chevron-down" : "chevron-right", 11, s.r.textMuted))
    .child(icon(s, "archive", 13, s.r.sec))
    .child(div().text_size(s.ts(12.5)).font_medium().text_color(s.r.text).child("Archive"))
    .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(String(r.count)))
    .when(r.chevron === "open", (x) => x.child(localTag(s)))
    .child(div().flex_1())
    .child(div().text_size(s.ts(11.5)).text_color(s.r.sec).child("done before today"));
  // Archive's "Show N more" rides at the end of the list as one more 36 px row (the virtual list needs one height).
  const list = tv.archiveMore ? [...tv.rows, { kind: "more", key: "§archive-more", text: tv.archiveMore }] : tv.rows;
  const rowEl = (r) => {
    if (r.kind === "archive") return archiveEl(r);
    if (r.kind === "more") return div().id("tb-archive-more").h(ROW_H).w(cw).pl(32).flex().items_center().flex_none().text_size(s.ts(12)).text_color(s.r.textMuted)
      .cursor_pointer().hover((y) => y.text_color(s.r.text)).on_click((e, cx) => o.onArchiveMore?.(cx)).child(r.text);
    const fill = r.selected ? s.r.selectedBg : r.fresh ? alpha(s.t.accent, 14) : null;
    const rid = r.id ?? r.key;
    let row = h_flex().id(`tb-row-${r.key}`).relative().h(ROW_H).flex_none().w_full().border_b(1).border_color(r.lastPinned ? s.r.inputBorder : s.r.divider)
      .when(Boolean(fill), (x) => x.bg(fill))
      .on_hover((on, cx) => o.onRowHot?.(r.key, on, cx));
    // A sub-issue outside the scope opens on github.com (when the repo is known), like the issue view's #n line.
    if (r.kind === "ref") row = r.url && o.onUrl ? row.cursor_pointer().hover((x) => x.bg(r.selected ? s.r.selectedBg : s.r.rowHover)).on_click((e, cx) => o.onUrl(r.url, r.key, cx)) : row;
    else row = row.cursor_pointer().hover((x) => x.bg(r.selected ? s.r.selectedBg : s.r.rowHover))
      .on_click((e, cx) => o.onOpen(rid, e, cx, r.key))
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); o.onMenu?.(rid, e, cx); });
    if (r.pinned && r.ask?.live && !r.selected) row = row.child(pulse(s, 0)); // the v2.5 ring; a selected row rests it
    return row.children(cols.map((c, n) => {
      let el = cell(s, c, n === lastI).children(bodyCell(s, c, r, o));
      if (c.id === "title") el = el.pl(10 + r.depth * 18).px(0).pr(10);
      if (c.id === "agent" && (r.agent || r.agents?.length)) {
        const rv = o.reviews?.(rid) ?? [];
        const lines = [...(r.agents?.length ? [o.agentsTip?.(r) ?? ""] : []), ...(r.agent ? [r.agent.tooltip, ...rv.map((c) => `${c.reviewer} ${c.text}`)] : [])].filter(Boolean);
        el = el.id(`tb-agent-${r.key}`).tooltip(lines.join("\n"));
        // A click anywhere in the cell opens the Agents popup (it replaced the v2.5 click on the first review chip).
        if (r.agents?.length && o.onAgents) el = el.cursor_pointer().on_click((e, cx) => { cx.stop_propagation(); o.onAgents(rid, e, cx); });
      }
      if (c.id === "local" && r.local && o.localTip) el = el.id(`tb-local-${r.key}`).tooltip(o.localTip(r));
      return el;
    }));
  };
  const bodyH = Math.max(ROW_H, o.height - HEAD_H - 1);
  const mv = cols.filter((c) => c.movable);
  const slotX = live?.kind === "move" && live.slot != null && mv.length ? (live.slot < mv.length ? mv[live.slot].x : mv.at(-1).x + mv.at(-1).width) : null;
  const carried = live?.kind === "move" ? cols.find((c) => c.id === live.id && c.movable) : null;
  const sized = live?.kind === "resize" ? cols.find((c) => c.id === live.id) : null;
  const markH = Math.min(o.height - 1, HEAD_H + 1 + list.length * ROW_H);
  let content = v_flex().id("tb-content").relative().w(cw).h(Math.max(80, o.height - 1)).flex_none()
    // Always listening: a quick click can end before the render that follows its press (both handlers ignore a missing drag).
    .on_mouse_move((e, cx) => o.onDragMove(e, cx))
    .on_mouse_up("left", (e, cx) => o.onDragUp(e, cx))
    .when(live?.kind === "move", (el) => el.cursor_grabbing())
    .when(live?.kind === "resize", (el) => el.cursor_col_resize())
    .child(head)
    // Up to 60 rows a plain scroll area (as the stacked board does); past that a virtual list of 36 px rows.
    .child(list.length <= 60
      ? v_flex().id("tb-body").w(cw).h(bodyH).overflow_y_scrollbar().children(list.map(rowEl))
      : div().relative().w(cw).h(bodyH)
      .child(v_virtual_list("tb-body", list.length, ROW_H, (n) => list[n].key,
        (range) => Array.from({ length: range.end - range.start }, (_, k) => rowEl(list[range.start + k]))).size_full())
      .child(Scrollbar.vertical("tb-body").viewport_from_layout().absolute().inset_0()))
    .when(slotX != null, (el) => el.child(div().id("tb-drop").absolute().top(0).left(slotX - 1).w(2).h(markH).bg(s.t.accent)))
    .when(Boolean(carried), (el) => el.child(lifted(s, carried, live)))
    // While a drag is open a shield covers the table: it sees the pointer over every row and header, its release
    // ends the drag, and a press on it (the last release was lost, off the table) only ends the drag, so no row opens.
    .when(Boolean(d), (el) => el.child(div().id("tb-shield").absolute().inset_0()
      .when(live?.kind === "move", (x) => x.cursor_grabbing()).when(live?.kind === "resize", (x) => x.cursor_col_resize())
      .on_mouse_move((e, cx) => o.onDragMove(e, cx))
      .on_mouse_up("left", (e, cx) => { cx.stop_propagation(); o.onDragUp(e, cx); })
      .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); o.onDragCancel(cx); })))
    .when(Boolean(sized), (el) => el.child(h_flex().id("tb-size").absolute().top(HEAD_H + 6).left(Math.max(0, sized.x + sized.width - 64)).h(20).px(6).items_center()
      .rounded(s.rad(5)).bg(s.r.popoverBg).border_1().border_color(s.r.inputBorder).shadow_lg().text_color(s.r.text).text_size(11)
      .child(mono(s, div().child(`${Math.round(sized.width)} px`)))));
  let el = v_flex().id("table").w(o.width).h(o.height).flex_none().border_t(1).border_color(s.r.divider)
    .when(Boolean(d), (x) => x.on_mouse_down_out((e, cx) => o.onDragCancel(cx))) // a press anywhere else ends a drag whose release was lost
    // Always inside the sideways scroller (it scrolls only when wider than the tab), so tb-body keeps its parent and its scroll.
    .child(div().id("tb-x").w(o.width).h(Math.max(80, o.height - 1)).overflow_x_scrollbar().child(content));
  if (s.win98) el = el.mx(8).mb(8).bg(s.t.input).border_1();
  return el;
}
