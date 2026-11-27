// One issue row of the stacked board (pane-design.md §5, §6): one line under 300 px, two lines above.
import { alpha } from "../lib/tokens.js";
import { dotTone } from "../lib/view.js";
import { div, h_flex, v_flex, avatar, dot, idText, progress, pulse, reviewChip, segments, startButton, workerChip, agentStackEl, tone, kindPill, closedGlyph, statusDot } from "./kit.js";
import { label } from "./label.js";

export const ROW_H = { 1: 30, 2: 52, 3: 70 };

function part(s, rv, p, tips, onChip, onAgents) {
  switch (p.key) {
    case "id": return idText(s, rv.idText);
    case "agents": return agentStackEl(s, `ag-${rv.id}`, p.stack, { tip: p.tip, onClick: onAgents });
    case "worker": return workerChip(s, `wk-${rv.id}`, p, tips.worker);
    case "step": return div().flex_none().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(p.text);
    case "review": return h_flex().flex_none().gap(4).children(p.chips.map((c) => reviewChip(s, c, onChip, `rc-${rv.id}-${c.name}`)));
    case "progress": return progress(s, p);
    case "labels": return h_flex().flex_none().gap(4).children(p.items.map((l) => label(s, l, { small: true, selected: rv.selected }))).when(p.more > 0, (x) => x.child(div().text_size(s.ts(11)).text_color(s.r.sec).child(`+${p.more}`)));
    case "parent": return div().min_w(0).max_w(140).truncate().text_size(s.ts(11)).text_color(s.r.sec).child(p.text);
    default: return div();
  }
}

/** The 5 px dot before the title (narrow rows, or a dropped chip): the most urgent agent status when Herdr sees one here. */
const workerDotColor = (s, rv) => tone(s, dotTone(rv.workerTone));

/** A compact Needs you row (pane-design v3 "Panel"): line 1 title + kind pill; line 2 id · Worker chip · step ·
 *  Status; line 3 the question's first line + "N options". No reply box and no buttons. */
function needsRow(s, el, rv, o, fg) {
  const n = rv.ask;
  const line2 = rv.line2.map((p) => p.key === "id" ? idText(s, rv.idText) : p.key === "worker" ? workerChip(s, `wk-${rv.id}`, { ...p, state: rv.needsYou ? "blocked" : p.state }, o.tips.worker)
    : p.key === "agents" ? agentStackEl(s, `ag-${rv.id}`, p.stack, { tip: p.tip, onClick: o.onAgents })
    : div().flex_none().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(p.text));
  return el.h(ROW_H[3]).py(7).items_start()
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(h_flex().h(20).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_color(fg).child(rv.title))
        .child(kindPill(s, n, `kp-${rv.id}`)))
      .child(h_flex().h(16).gap(6).items_center().min_w(0).overflow_hidden().text_size(s.ts(11)).text_color(s.r.textMuted)
        .children(line2).child(div().flex_1())
        .child(h_flex().flex_none().gap(5).items_center().child(statusDot(s, rv.status.color)).child(div().text_size(s.ts(11.5)).child(rv.status.text))))
      .child(h_flex().h(16).gap(6).items_center().min_w(0)
        .child(div().flex_1().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.textMuted).child(n.line))
        .when(Boolean(n.optionsHint), (x) => x.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(n.optionsHint)))));
}

/** rv from rowView; o: { tips: { worker }, onOpen, onMenu, onHover, onHoverState(on, cx), onStart(e, cx), onChip(chip, e, cx), onAgents(e, cx) } */
export function row(s, rv, o) {
  const sel = rv.selected;
  const fg = sel && s.win98 ? s.r.selectedFg : rv.closed || rv.closedGlyph ? s.r.textMuted : s.r.text; // closed issues stay, muted (v2 State filter); Done and Archive too
  let el = h_flex().id(`row-${rv.id}`).relative().w_full().flex_none().px(8).rounded(s.rad(8)).cursor_pointer()
    .when(sel, (x) => x.bg(s.r.selectedBg)).hover((x) => x.bg(sel ? s.r.selectedBg : s.r.rowHover))
    .on_click((e, cx) => o.onOpen(e, cx)).on_mouse_down("right", (e, cx) => { cx.stop_propagation(); o.onMenu(e, cx); })
    .on_hover((on, cx) => { if (on) o.onHover?.(cx); o.onHoverState?.(on, cx); });
  const start = rv.showStart ? startButton(s, `st-${rv.id}`, o.onStart) : null;
  if (rv.lines === 3) {
    el = needsRow(s, el, rv, o, fg);
  } else if (rv.lines === 1) {
    el = el.h(ROW_H[1]).gap(8).items_center()
      .when(rv.closedGlyph, (x) => x.child(closedGlyph(s)))
      .child(idText(s, rv.idText, sel && s.win98 ? fg : undefined))
      .when(rv.workerDot, (x) => x.child(dot(workerDotColor(s, rv), 5)))
      .child(div().flex_1().min_w(0).truncate().text_color(fg).child(rv.title))
      .when(Boolean(start), (x) => x.child(start));
  } else {
    const wide = rv.line1[0] === "id";
    el = el.h(ROW_H[2]).py(7).gap(10).items_start()
      .child(div().mt(2).child(avatar(s, rv.avatar?.initials)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().h(20).gap(6).items_center()
          .when(wide && rv.closedGlyph, (x) => x.child(closedGlyph(s)))
          .when(wide, (x) => x.child(idText(s, rv.idText)))
          .child(div().flex_1().min_w(0).truncate().text_color(fg).child(rv.title))
          .when(wide && Boolean(rv.age), (x) => x.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(rv.age)))
          .when(Boolean(start), (x) => x.child(start)))
        .child(h_flex().h(16).gap(6).items_center().min_w(0).overflow_hidden().text_size(s.ts(11)).text_color(s.r.textMuted)
          .when(!wide && rv.closedGlyph, (x) => x.child(closedGlyph(s)))
          .when(rv.workerDot, (x) => x.child(dot(workerDotColor(s, rv), 5)))
          .children(rv.line2.map((p) => part(s, rv, p, o.tips, o.onChip, o.onAgents)))));
  }
  if (rv.run?.segs.length) el = el.child(segments(s, rv.run.segs, 2).absolute().left(rv.lines === 3 ? 8 : 34).right(8).bottom(3));
  if (rv.needsYou && !sel) el = el.child(pulse(s, 8)); // a selected row rests its pulse
  if (rv.fresh) el = el.child(div().absolute().top(0).left(0).size_full().rounded(s.rad(8)).bg(alpha(s.t.accent, 14)).loop("opacity", { from: 0.25, to: 1, period: 1400 }));
  return el;
}
