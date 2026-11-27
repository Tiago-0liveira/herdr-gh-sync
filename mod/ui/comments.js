// Comments, read-only: avatar, login, tags (the local tag on a hub-only note), time, the body; local questions and
// answers drawn as such (pane-design v3 "Issue view, read-only" → Timeline).
import { Textarea } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { div, svg, h_flex, v_flex, avatar, icon, localTag, button } from "./kit.js";
import { markdown } from "./markdown.js";

/** A tag after the name: only "local" (kit.js localTag). */
const tagEl = (s, t) => (t === "local" ? localTag(s) : div().flex_none().text_size(s.ts(10.5)).text_color(s.r.textMuted).child(t));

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

/** A question's options as quiet chips (pane-design v3 "Timeline"). */
const optionChip = (s, text) => div().flex_none().h(18).px(6).rounded(s.rad(5)).border_1().border_color(s.r.divider).flex().items_center().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(text);

/** cv from commentView; o: { md, washed }. A local question is a tinted block with its pill and options; an answer
 *  leads with corner-down-right; GitHub comments and local notes are the plain row (notes with the local tag). */
export function commentEl(s, cv, o) {
  const head = h_flex().h(20).gap(8).items_center()
    .when(cv.answer, (x) => x.child(icon(s, "corner-down-right", 12, s.r.sec)))
    .child(avatar(s, cv.initials, 20))
    .child(div().text_size(s.ts(12)).font_medium().text_color(s.r.text).child(cv.author))
    .children(cv.tags.map((t) => tagEl(s, t)))
    .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(cv.time))
    .when(cv.question, (x) => x.child(div().flex_1()).child(cv.open
      ? div().flex_none().px(6).h(18).rounded(s.rad(5)).bg(alpha(s.t.blocked, 15)).text_size(s.ts(10.5)).font_semibold().text_color(s.r.errorText).flex().items_center().child(cv.pill)
      : div().flex_none().px(6).h(18).rounded(s.rad(5)).bg(s.r.rowHover).text_size(s.ts(10.5)).font_semibold().text_color(s.r.textMuted).flex().items_center().child(cv.pill)));
  let el = v_flex().id(`comment-${cv.id}`).relative().py(8).px(cv.question ? 10 : 6).mx(-6).gap(4).rounded(s.rad(8))
    .when(cv.question, (x) => x.my(4).bg(cv.open ? alpha(s.t.blocked, 10) : s.r.rowHover))
    .child(head);
  el = el.child(cv.deleted ? div().pl(28).italic().text_size(s.ts(12.5)).text_color(s.r.sec).child(cv.body) : div().pl(28).child(markdown(s, `cm-body-${cv.id}`, cv.body, o.md)));
  if (cv.question && cv.options?.length) el = el.child(h_flex().pl(28).gap(4).flex_wrap().children(cv.options.map((t) => optionChip(s, t))));
  if (o.washed) el = el.child(div().absolute().top(0).left(0).size_full().rounded(s.rad(8)).bg(alpha(s.t.accent, 14)).loop("opacity", { from: 0.25, to: 1, period: 1400 }));
  return el;
}

/**
 * The Local note box, pinned under the timeline (pane-design v3 "Composer"): it writes a local note, never a GitHub
 * comment. o: { input (TextareaState), focused, empty, flagged (the view's primary is then the reply), saving, note?
 * (an error line), onAdd(cx), onFocus(cx) }.
 */
export function noteBox(s, o) {
  const off = o.empty || o.saving;
  return v_flex().id("note-box").flex_none().py(8).gap(6).border_t(1).border_color(s.r.divider)
    .child(div().id("note-input").w_full().px(8).py(6).rounded(s.rad(6)).border_1().border_color(o.focused ? s.r.inputFocus : s.r.inputBorder).bg(s.t.background)
      .cursor_text().on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); o.onFocus?.(cx); })
      .child(Textarea.new(o.input).w_full().text_size(s.ts(12.5))))
    .child(h_flex().min_h(24).gap(6).items_center().text_size(s.ts(11.5)).text_color(o.note ? s.r.errorText : s.r.sec)
      .child(localTag(s)).child(div().flex_1().min_w(0).truncate().child(o.note ?? "Stays in the hub. Never posted to GitHub."))
      .child(button(s, "note-add", o.saving ? "Adding…" : "Add note", (e, cx) => o.onAdd(cx), { kind: o.flagged || off ? "secondary" : "primary", disabled: off, tooltip: "⌘↵" })));
}
