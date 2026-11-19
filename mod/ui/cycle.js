// The cycle strip (h28) and the header connection dot. Display only: never starts a sync.
import { div, h_flex, dot, spinner } from "./kit.js";

export function connDot(s, connection) {
  if (connection === "connecting") return spinner(s, s.r.textMuted, 11);
  if (connection === "reconnecting") return spinner(s, s.t.working, 11);
  return dot(connection === "live" ? s.t.ansi2 : connection === "unreachable" ? s.t.blocked : s.r.sec, 7);
}

export function cycleStrip(s, text, connection) {
  return h_flex().id("cycle").h(28).flex_none().px(14).gap(6).items_center().border_b(1).border_color(s.r.divider).text_size(s.ts(11)).text_color(s.r.sec)
    .child(connDot(s, connection))
    .children(text.split(" · ").flatMap((seg, i) => [
      ...(i ? [div().child("·")] : []),
      div().flex_none().when(/errors?$/.test(seg), (x) => x.text_color(s.r.errorText)).child(seg),
    ]));
}
