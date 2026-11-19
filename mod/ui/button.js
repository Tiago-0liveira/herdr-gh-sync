// The Issues button beside the tab bar (pane-design.md §2, #artboard-V2Topbar): a copy of Herdr's panelButton.
import { alpha } from "../lib/tokens.js";
import { div, h_flex, svg, dot } from "./kit.js";

const stop = (_e, cx) => cx.stop_propagation();

/** bv: buttonView(); onClick(e, cx); onSize(size, cx): the button's measured size (device px).
 *  The button starts at the block's left edge, so it sits as close to Changes as
 *  the tab bar's own right padding allows; the strip right of it keeps dragging the window. */
export function issuesButton(s, bv, onClick, onSize) {
  const t = s.t;
  let b = h_flex().id("issues-button").h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
    .bg(bv.on ? t.selected : t.chrome).text_color(bv.on ? t.foreground : t.muted)
    .hover((x) => x.bg(t.hover)).on_mouse_down("left", stop)
    .on_click((e, cx) => onClick(e, cx))
    .on_size_change((size, cx) => onSize?.(size, cx))
    .child(svg("mods/herdr-gh-sync/icons/issues.svg").size(14)).child(bv.label);
  if (bv.badge) {
    b = b.child(div().min_w(16).h(16).px(4).rounded(8).bg(alpha(t.blocked, 18)).text_color(t.blocked).text_size(10.5).font_semibold()
      .flex().items_center().justify_center().child(String(bv.badge)));
  } else if (bv.dot) b = b.child(dot(bv.dot === "down" ? t.blocked : t.working, 6));
  if (bv.tooltip) b = b.tooltip(bv.tooltip);
  return h_flex().id("button-strip").size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border).child(b);
}
