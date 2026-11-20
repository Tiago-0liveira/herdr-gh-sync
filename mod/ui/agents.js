// My agents: docked at the bottom (at most 3 rows, the rest scroll), one 30 px line when short.
import { image, svg } from "gpui-kit";
import { div, h_flex, v_flex, kicker, dot, idText, iconPath, spinner, bang } from "./kit.js";

export const AGENT_ROW_H = 30;

function stateMark(s, r) {
  if (r.state === "working") return spinner(s, s.t.working, 12);
  if (r.state === "blocked") return bang(s);
  if (r.state === "done") return dot(s.t.done, 7);
  if (r.state === "idle") return div().size(7).flex_none().rounded(4).border_1().border_color(s.t.idle);
  return dot(s.t.working, 6); // a claim with no live agent: In progress
}

function programIcon(s, p) {
  if (p?.icon) return p.tint ? svg(p.icon).size(16).flex_none().text_color(s.r.textMuted) : image(p.icon).w(16).h(16).flex_none();
  return svg(iconPath("agent")).size(16).flex_none().text_color(s.r.textMuted);
}

export function agentRow(s, r, onOpen) {
  return h_flex().id(`ag-${r.issue}`).h(AGENT_ROW_H).flex_none().px(8).gap(9).items_center().rounded(s.rad(8)).cursor_pointer().hover((x) => x.bg(s.r.rowHover))
    .on_click((e, cx) => onOpen(r.issue, cx)).tooltip(`${r.worker} · ${r.label}`)
    .child(programIcon(s, r.program))
    .child(div().flex_none().text_color(s.r.text).child(r.worker))
    .child(idText(s, r.idText))
    .child(div().flex_1().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.sec).child(r.title))
    .when(Boolean(r.step), (x) => x.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(r.step)))
    .child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(r.age))
    .child(stateMark(s, r));
}

/** v from myAgentsView; o: { onOpen(issue, cx), onPopup(e, cx) } */
export function myAgents(s, v, o) {
  if (v.mode === "none" || v.mode === "header") return null;
  if (v.mode === "line") {
    return h_flex().id("my-agents-line").h(30).flex_none().px(14).gap(6).items_center().border_t(1).border_color(s.r.divider).cursor_pointer().hover((x) => x.bg(s.r.rowHover))
      .on_click((e, cx) => o.onPopup(e, cx)).child(div().flex_1().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.textMuted).child(v.line));
  }
  return v_flex().id("my-agents").flex_none().border_t(1).border_color(s.r.divider)
    .child(h_flex().h(34).pt(8).px(16).items_center().child(kicker(s, `My agents ${v.rows.length}`)))
    .child(v_flex().id("my-agents-list").max_h(3 * AGENT_ROW_H).px(8).pb(6).overflow_y_scrollbar().children(v.rows.map((r) => agentRow(s, r, o.onOpen))));
}

export const myAgentsHeight = (v) => (v.mode === "dock" ? 34 + 6 + Math.min(3, v.rows.length) * AGENT_ROW_H + 1 : v.mode === "line" ? 31 : 0);
