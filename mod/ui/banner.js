// Banners: GitHub paused (working) and hub unreachable (blocked). Always in the tree; height animates.
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, spinner, well } from "./kit.js";

const KINDS = ["unreachable", "paused"];

export function banners(s, list) {
  return v_flex().flex_none().children(KINDS.map((kind) => {
    const b = list.find((x) => x.kind === kind);
    const color = kind === "unreachable" ? s.t.blocked : s.t.working;
    const textColor = kind === "unreachable" ? s.r.errorText : s.r.workingText;
    let box = div().id(`banner-${kind}`).overflow_hidden().transition("height", { duration: 180, easing: "ease-out" });
    if (!b) return box.h(0);
    const h = b.oneLine ? 28 : 52;
    let body = h_flex().h(h - 8).px(10).gap(9).items_center().rounded(s.rad(8)).bg(s.win98 ? s.t.input : alpha(color, 10)).when(!s.win98, (x) => x.border_1().border_color(alpha(color, 35)))
      .child(icon(s, kind === "unreachable" ? "unplug" : "pause-circle", 14, textColor))
      .child(b.oneLine
        ? div().id(`banner-${kind}-line`).flex_1().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.text).child(b.line1).tooltip(b.line2)
        : v_flex().flex_1().min_w(0).text_size(s.ts(12))
          .child(div().truncate().text_color(s.r.text).child(b.line1))
          .child(div().truncate().text_color(s.r.textMuted).child(b.line2)))
      .when(kind === "unreachable" && !b.oneLine, (x) => x.child(h_flex().flex_none().gap(4).items_center().text_size(s.ts(11)).text_color(s.r.sec).child(spinner(s, s.t.working, 11)).child(b.retry)));
    return box.h(h).child(div().mx(8).mt(8).child(well(s, body)));
  }));
}
