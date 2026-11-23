// One issue row of the stacked board (pane-design.md §5, §6): one line under 300 px, two lines above.
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, avatar, dot, idText, pill, priority, progress, pulse, reviewChip, segments, sizeTag, startButton, syncGlyph, workerChip, agentStackEl } from "./kit.js";
import { label } from "./label.js";

export const ROW_H = { 1: 30, 2: 52 };

function part(s, rv, p, tips, onChip, onAgents) {
  switch (p.key) {
    case "id": return idText(s, rv.idText);
    case "agents": return agentStackEl(s, `ag-${rv.id}`, p.stack, { tip: p.tip, onClick: onAgents });
    case "worker": return workerChip(s, `wk-${rv.id}`, p, tips.worker);
    case "step": return div().flex_none().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(p.text);
    case "review": return h_flex().flex_none().gap(4).children(p.chips.map((c) => reviewChip(s, c, onChip, `rc-${rv.id}-${c.name}`)));
    case "priority": return priority(s, p.text);
    case "progress": return progress(s, p);
    case "size": return sizeTag(s, p.text);
    case "labels": return h_flex().flex_none().gap(4).children(p.items.map((l) => label(s, l, { small: true, selected: rv.selected }))).when(p.more > 0, (x) => x.child(div().text_size(s.ts(11)).text_color(s.r.sec).child(`+${p.more}`)));
    case "parent": return div().min_w(0).max_w(140).truncate().text_size(s.ts(11)).text_color(s.r.sec).child(p.text);
    case "note": return div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(p.text);
    default: return div();
  }
}

/** The 5 px dot before the title (narrow rows, or a dropped chip): the most urgent agent status when Herdr sees one here. */
const workerDotColor = (s, rv) => (rv.workerTone === "blocked" ? s.t.blocked : rv.workerTone === "idle" ? s.r.textMuted : s.t.working);

export const needsPill = (s) => pill(s, "Needs you", alpha(s.t.blocked, 15), s.t.blocked);

/** rv from rowView; o: { tips: { sync, worker }, onOpen, onMenu, onHover, onHoverState(on, cx), onStart(e, cx), onChip(chip, e, cx), onAgents(e, cx) } */
export function row(s, rv, o) {
  const sel = rv.selected;
  const fg = sel && s.win98 ? s.r.selectedFg : rv.closed ? s.r.textMuted : s.r.text; // closed issues stay, muted (v2 State filter)
  const glyph = rv.errorPill ? syncGlyph(s, `sg-${rv.id}`, "error", o.tips.sync) : syncGlyph(s, `sg-${rv.id}`, rv.syncGlyph, o.tips.sync);
  let el = h_flex().id(`row-${rv.id}`).relative().w_full().flex_none().px(8).rounded(s.rad(8)).cursor_pointer()
    .when(sel, (x) => x.bg(s.r.selectedBg)).hover((x) => x.bg(sel ? s.r.selectedBg : s.r.rowHover))
    .on_click((e, cx) => o.onOpen(e, cx)).on_mouse_down("right", (e, cx) => { cx.stop_propagation(); o.onMenu(e, cx); })
    .on_hover((on, cx) => { if (on) o.onHover?.(cx); o.onHoverState?.(on, cx); });
  const start = rv.showStart ? startButton(s, `st-${rv.id}`, o.onStart) : null;
  if (rv.lines === 1) {
    el = el.h(ROW_H[1]).gap(8).items_center()
      .child(idText(s, rv.idText, sel && s.win98 ? fg : undefined))
      .when(rv.workerDot, (x) => x.child(dot(workerDotColor(s, rv), 5)))
      .child(div().flex_1().min_w(0).truncate().text_color(fg).child(rv.title))
      .when(Boolean(start), (x) => x.child(start))
      .child(glyph);
  } else {
    const wide = rv.line1[0] === "id";
    el = el.h(ROW_H[2]).py(7).gap(10).items_start()
      .child(div().mt(2).child(avatar(s, rv.avatar?.initials)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().h(20).gap(6).items_center()
          .when(wide, (x) => x.child(idText(s, rv.idText)))
          .child(div().flex_1().min_w(0).truncate().text_color(fg).child(rv.title))
          .when(wide && Boolean(rv.age), (x) => x.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(rv.age)))
          .when(rv.needsYou, (x) => x.child(needsPill(s)))
          .when(Boolean(start), (x) => x.child(start))
          .child(glyph))
        .child(h_flex().h(16).gap(6).items_center().min_w(0).overflow_hidden().text_size(s.ts(11)).text_color(s.r.textMuted)
          .when(rv.workerDot, (x) => x.child(dot(workerDotColor(s, rv), 5)))
          .children(rv.line2.map((p) => part(s, rv, p, o.tips, o.onChip, o.onAgents)))));
  }
  if (rv.run?.segs.length) el = el.child(segments(s, rv.run.segs, 2).absolute().left(34).right(8).bottom(3));
  if (rv.needsYou) el = el.child(pulse(s, 8));
  if (rv.fresh) el = el.child(div().absolute().top(0).left(0).size_full().rounded(s.rad(8)).bg(alpha(s.t.accent, 14)).loop("opacity", { from: 0.25, to: 1, period: 1400 }));
  return el;
}
