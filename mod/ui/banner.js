// Banners: hub unreachable and errors (blocked), GitHub paused (working). Always in the tree; height animates (180 ms).
// v4: the paused banner carries the "GitHub usage" link; an error over a stored board has one button (view.js bannerView).
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, spinner, well, button } from "./kit.js";

const KINDS = ["unreachable", "error", "paused"];

/** list: view.js bannerView(); on: { openSettings?(tab, e, cx), bannerButton?(button, e, cx) } */
export function banners(s, list, on = {}) {
  return v_flex().flex_none().children(KINDS.map((kind) => {
    const b = list.find((x) => x.kind === kind);
    const blocked = kind !== "paused";
    const color = blocked ? s.t.blocked : s.t.working;
    const textColor = blocked ? s.r.errorText : s.r.workingText;
    let box = div().id(`banner-${kind}`).overflow_hidden().transition("height", { duration: 180, easing: "ease-out" });
    if (!b) return box.h(0);
    const h = b.oneLine ? 28 : 52;
    const glyph = b.icon ?? (kind === "paused" ? "pause-circle" : "unplug");
    const action = b.button ? button(s, `banner-${kind}-btn`, b.button.text, (e, cx) => on.bannerButton?.(b.button, e, cx), { h: 24, kind: "secondary", icon: b.button.act === "terminal" ? "square-terminal" : undefined })
      : b.link ? div().id(`banner-${kind}-link`).flex_none().text_size(s.ts(12)).text_color(s.t.accent).cursor_pointer().hover((x) => x.underline())
        .on_click((e, cx) => { cx.stop_propagation(); on.openSettings?.(b.link.tab, e, cx); }).child(b.link.text)
        : null;
    let body = h_flex().h(h - 8).px(10).gap(9).items_center().rounded(s.rad(8)).bg(s.win98 ? s.t.input : alpha(color, 10)).when(!s.win98, (x) => x.border_1().border_color(alpha(color, 35)))
      .child(icon(s, glyph, 14, textColor))
      .child(b.oneLine
        ? div().id(`banner-${kind}-line`).flex_1().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.text).child(b.line1).tooltip(b.line2)
        : v_flex().flex_1().min_w(0).text_size(s.ts(12))
          .child(div().truncate().text_color(s.r.text).child(b.line1))
          .child(div().id(`banner-${kind}-l2`).truncate().text_color(s.r.textMuted).child(b.line2).tooltip(b.line2)))
      .when(kind === "unreachable" && !b.oneLine, (x) => x.child(h_flex().flex_none().gap(4).items_center().text_size(s.ts(11)).text_color(s.r.sec).child(spinner(s, s.t.working, 11)).child(b.retry)))
      .when(Boolean(action), (x) => x.child(action));
    return box.h(h).child(div().mx(8).mt(8).child(well(s, body)));
  }));
}
