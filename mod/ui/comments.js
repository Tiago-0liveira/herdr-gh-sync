// Comments: avatar, login, tags, time, ⋯ on your own; the Overwritten by hub comment gets a working wash.
import { TextView } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { div, svg, h_flex, v_flex, avatar, icon, iconButton, button } from "./kit.js";

function tagEl(s, t) {
  const working = t === "Overwritten by hub";
  return div().flex_none().px(5).h(16).rounded(s.rad(4)).text_size(s.ts(10.5)).font_semibold().flex().items_center()
    .bg(working ? alpha(s.t.working, 16) : s.r.rowHover).text_color(working ? s.r.workingText : s.r.textMuted).child(t);
}

const OWN_GLYPH = new Set(["circle-slash"]);
const CHROME_GLYPH = new Set(["circle-check", "square-pen", "layers"]);

/** A 16 px glyph on the timeline's rule; it masks the rule with the pane background. */
function glyph(s, name) {
  const box = div().size(16).flex_none().rounded(16).bg(s.r.listWell).flex().items_center().justify_center();
  if (OWN_GLYPH.has(name)) return box.child(svg(`mods/herdr-gh-sync/icons/${name}.svg`).size(14).text_color(s.r.sec));
  if (CHROME_GLYPH.has(name)) return box.child(icon(s, name, 14, s.r.sec));
  return box.child(div().size(6).rounded(6).bg(s.r.sec));
}

function eventLine(s, id, ev, o = {}) {
  let el = h_flex().id(id).min_h(28).gap(8).items_center().pl(2).text_size(s.ts(12)).text_color(s.r.textMuted)
    .child(glyph(s, ev.glyph))
    .child(h_flex().flex_1().min_w(0).flex_wrap().gap(4).items_center()
      .child(div().font_medium().text_color(ev.actor === "on GitHub" ? s.r.textMuted : s.r.text).child(ev.actor))
      .child(div().whitespace_normal().child(ev.text))
      .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(ev.time)));
  if (o.onClick) el = el.cursor_pointer().hover((x) => x.text_color(s.r.text)).on_click(o.onClick);
  return el;
}

/**
 * items from lib/timeline.js timelineItems; o: { comment(id) → element, onFold(key, cx) }.
 * A 1 px border rule runs down the left edge at x = 10, under the avatars and glyphs.
 * Each item is its own element (with its own piece of the rule), so the caller can put them straight
 * into the scroll area and scroll_to_item a comment. Returns [{ el, commentId? }].
 */
export function timelineEls(s, items, o) {
  const out = [];
  const onRule = (el) => div().relative().flex_none().child(div().absolute().top(0).bottom(0).left(10).w(1).bg(s.r.divider)).child(el);
  for (const it of items) {
    if (it.kind === "comment") { const c = o.comment(it.id); if (c) out.push({ el: onRule(c), commentId: it.id }); continue; }
    if (it.kind === "fold") { out.push({ el: onRule(eventLine(s, `tl-${it.key}`, { ...it, glyph: "layers", text: `${it.text}${it.open ? "" : " ▸"}` }, { onClick: (e, cx) => o.onFold(it.key, cx) })) }); continue; }
    out.push({ el: onRule(eventLine(s, `tl-${it.key}`, it)) });
  }
  return out;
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
