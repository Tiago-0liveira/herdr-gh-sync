// A boxed card in board-columns mode (pane-design.md §6 "Board", v3 "Board tab"): a Status card, a Done or
// Archive card (closed glyph, the time or date), or the compact Needs you card (kind pill, first line, "N options").
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, avatar, idText, progress, pulse, reviewChip, segments, startButton, workerChip, agentStackEl, kindPill, closedGlyph, statusDot } from "./kit.js";
import { label } from "./label.js";

function metaPart(s, p) {
  if (p.key === "id") return idText(s, p.text);
  if (p.key === "status") return h_flex().flex_none().gap(5).items_center().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(statusDot(s, p.color)).child(p.text);
  return div().flex_none().when(Boolean(p.sorted), (x) => x.text_color(s.r.text)).child(p.text);
}

export function card(s, cv, o) {
  const needs = cv.ask; // asks.js askCard: the pill, the first line, "N options"; no controls
  // The meta row: id · spacer · age (Status cards), or id · spacer · Status (Needs you cards).
  const [first, ...rest] = cv.meta;
  let el = v_flex().id(`card-${cv.id}`).relative().flex_none().px(10).py(8).gap(6).rounded(s.rad(8)).bg(s.r.cardBg).border_1()
    .border_color(cv.selected ? s.r.cardSelected : s.r.cardBorder).cursor_pointer().hover((x) => x.bg(s.r.rowHover))
    .on_click((e, cx) => o.onOpen(e, cx)).on_mouse_down("right", (e, cx) => { cx.stop_propagation(); o.onMenu(e, cx); })
    .on_hover((on, cx) => { if (on) o.onHover?.(cx); o.onHoverState?.(on, cx); })
    // A flagged Needs you card can be dragged out (it stays in place at 45 % while it moves; no ghost).
    .when(Boolean(o.onDown), (x) => x.on_mouse_down("left", (e, cx) => o.onDown(e, cx)))
    .when(Boolean(o.dragging), (x) => x.opacity(0.45))
    .child(h_flex().h(16).gap(6).items_center().text_size(s.ts(11)).text_color(s.r.sec)
      .when(cv.closedGlyph, (x) => x.child(closedGlyph(s)))
      .child(metaPart(s, first))
      .child(div().flex_1())
      .children(rest.map((p) => metaPart(s, p)))
      .when(Boolean(cv.showStart), (x) => x.child(startButton(s, `cst-${cv.id}`, o.onStart, 16))))
    .child(div().whitespace_normal().max_h(36).overflow_hidden().text_size(s.ts(13)).text_color(cv.closed || cv.closedGlyph ? s.r.textMuted : s.r.text).child(cv.title));
  if (needs) {
    el = el.child(h_flex().h(18).gap(6).items_center()
      .child(kindPill(s, needs, `ckp-${cv.id}`)).child(div().flex_1())
      .when(Boolean(needs.optionsHint), (x) => x.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(needs.optionsHint))))
      .child(div().min_w(0).truncate().text_size(s.ts(12)).line_height("16px").text_color(s.r.textMuted).child(needs.line));
  }
  el = el.child(h_flex().h(16).gap(6).items_center().min_w(0).overflow_hidden()
    .children(cv.bottom.map((p) => p.key === "avatar" ? avatar(s, p.initials) : p.key === "worker" ? workerChip(s, `cwk-${cv.id}`, needs?.live ? { ...p, state: "blocked" } : p, o.tips.worker) : p.key === "agents" ? agentStackEl(s, `cag-${cv.id}`, p.stack, { tip: p.tip, onClick: o.onAgents }) : p.key === "progress" ? progress(s, p) : label(s, p.text, { small: true }))));
  if (cv.progress) {
    el = el.child(h_flex().h(16).gap(8).items_center().min_w(0)
      .when(cv.progress.segs.length > 0, (x) => x.child(segments(s, cv.progress.segs, 3).flex_1().min_w(0)))
      .child(div().flex_none().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(cv.progress.text)));
  }
  if (cv.reviews.length) el = el.child(h_flex().gap(4).flex_wrap().children(cv.reviews.map((c) => reviewChip(s, c, o.onChip, `crc-${cv.id}-${c.name}`))));
  if (cv.needsYou && !cv.selected) el = el.child(pulse(s, 8)); // the selected card rests its pulse
  if (cv.fresh) el = el.child(div().absolute().top(0).left(0).size_full().rounded(s.rad(8)).bg(alpha(s.t.accent, 14)).loop("opacity", { from: 0.25, to: 1, period: 1400 }));
  return el;
}
