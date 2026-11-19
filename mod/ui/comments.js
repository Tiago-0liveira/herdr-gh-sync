// Comments: avatar, login, tags, time, ⋯ on your own; the Overwritten by hub comment gets a working wash.
import { TextView } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, avatar, icon, iconButton, button } from "./kit.js";

function tagEl(s, t) {
  const working = t === "Overwritten by hub";
  return div().flex_none().px(5).h(16).rounded(s.rad(4)).text_size(s.ts(10.5)).font_semibold().flex().items_center()
    .bg(working ? alpha(s.t.working, 16) : s.r.rowHover).text_color(working ? s.r.workingText : s.r.textMuted).child(t);
}

/** cv from commentView; o: { washed, confirming, editor, onMenu(cv, e, cx), onDelete, onCancelDelete } */
export function commentEl(s, cv, o) {
  let el = v_flex().id(`comment-${cv.id}`).relative().py(8).px(6).mx(-6).gap(4).rounded(s.rad(8))
    .when(cv.overwritten, (x) => x.bg(alpha(s.t.working, 7)))
    .child(h_flex().h(20).gap(8).items_center()
      .child(cv.overwritten ? div().size(20).flex_none().rounded(20).bg(s.r.avatarBg).flex().items_center().justify_center().child(icon(s, "server", 12)) : avatar(s, cv.initials, 20))
      .child(div().text_size(s.ts(12)).font_medium().text_color(s.r.text).child(cv.author))
      .children(cv.tags.map((t) => tagEl(s, t)))
      .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(cv.time))
      .child(div().flex_1())
      .when(cv.own && !cv.deleted && Boolean(o.onMenu), (x) => x.child(iconButton(s, `cm-more-${cv.id}`, "more", (e, cx) => o.onMenu(cv, e, cx), { tooltip: "Comment actions" }))));
  if (o.editor) el = el.child(o.editor);
  else el = el.child(cv.deleted ? div().pl(28).italic().text_size(s.ts(12.5)).text_color(s.r.sec).child(cv.body) : div().pl(28).text_size(s.ts(13)).child(TextView.markdown(`cm-body-${cv.id}`, cv.body)));
  if (o.confirming) el = el.child(h_flex().pl(28).gap(8).items_center().text_size(s.ts(12))
    .child(div().text_color(s.r.text).child("Delete this comment?"))
    .child(button(s, `cm-del-${cv.id}`, "Delete", o.onDelete, { kind: "primary" }))
    .child(button(s, `cm-del-no-${cv.id}`, "Cancel", o.onCancelDelete, { kind: "plain" })));
  if (o.washed) el = el.child(div().absolute().top(0).left(0).size_full().rounded(s.rad(8)).bg(alpha(s.t.accent, 14)).loop("opacity", { from: 0.25, to: 1, period: 1400 }));
  return el;
}
