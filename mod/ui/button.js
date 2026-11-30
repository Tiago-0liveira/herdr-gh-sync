// The Issues button beside the tab bar (pane-design.md §2, #artboard-V2Topbar): a copy of Herdr's panelButton.
import { alpha } from "../lib/tokens.js";
import { div, h_flex, svg, dot, spinner } from "./kit.js";

const stop = (_e, cx) => cx.stop_propagation();

/** bv: buttonView() (v4: bv.dim draws the icon and label in dim; bv.hub = hubstate.js issuesButtonMark() to draw the mark here);
 *  markEl: ui/hubstate.js issuesButtonMark(s, vm) when the caller draws it; onClick(e, cx); onSize(size, cx): the button's measured size (device px).
 *  The button starts at the block's left edge, so it sits as close to Changes as
 *  the tab bar's own right padding allows; the strip right of it keeps dragging the window. */
export function issuesButton(s, bv, onClick, onSize, markEl = null) {
  const t = s.t;
  // v4: bv.hub is hubstate.js issuesButtonMark(): its mark after the label, "+n", dim for off or not a repo, its tooltip.
  const hub = bv.hub ?? null;
  let b = h_flex().id("issues-button").h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
    .bg(bv.on ? t.selected : t.chrome).text_color(hub?.dim || bv.dim ? t.dim : bv.on ? t.foreground : t.muted)
    .hover((x) => x.bg(t.hover)).on_mouse_down("left", stop)
    .on_click((e, cx) => onClick(e, cx))
    .on_size_change((size, cx) => onSize?.(size, cx))
    .child(svg("mods/herdr-gh-sync/icons/issues.svg").size(14)).child(bv.label);
  if (bv.badge) {
    b = b.child(div().min_w(16).h(16).px(4).rounded(8).bg(alpha(t.blocked, 18)).text_color(t.blocked).text_size(10.5).font_semibold()
      .flex().items_center().justify_center().child(String(bv.badge)));
  } else if (hub?.mark) {
    b = b.child(hub.mark === "spinner" ? spinner(s, t.muted, 11) : hub.mark === "moon" ? svg("mods/herdr-gh-sync/icons/moon.svg").size(11).text_color(t.dim) : dot(t[hub.tone] ?? t.muted, 6));
  } else if (bv.dot) b = b.child(dot(bv.dot === "down" ? t.blocked : t.working, 6));
  if (hub?.plus) b = b.child(div().text_size(10.5).font_semibold().text_color(t.blocked).child(hub.plus));
  if (markEl) b = b.child(markEl); // ui/hubstate.js issuesButtonMark(s, vm), drawn by the caller
  const tip = hub?.tooltip ?? bv.tooltip;
  if (tip) b = b.tooltip(tip);
  return h_flex().id("button-strip").size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border).child(b);
}
