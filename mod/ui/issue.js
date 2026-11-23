// The issue view as on GitHub (pane-design.md §8 v2 and v2.1; #artboard-Issue "Wide issue", #artboard-V2Issue):
// a head (title, meta line), a scroll area (notices, [properties], body, sub-issues, timeline) and the
// composer pinned under it. At the board breakpoint the properties and Sync move to a 280 px sidebar.
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, kicker, statusDot, idText, syncGlyph, workerChip, button, bang, syncBadge, well } from "./kit.js";
import { propertiesBlock } from "./fields.js";
import { timelineEls } from "./comments.js";
import { markdown } from "./markdown.js";

function notice(s, n) {
  const blocked = n.kind === "error";
  const color = blocked ? s.t.blocked : s.t.working;
  const fg = blocked ? s.r.errorText : s.r.workingText;
  let body = v_flex().flex_1().min_w(0).gap(2).text_size(s.ts(12))
    .child(div().font_semibold().text_color(s.r.text).whitespace_normal().child(n.heading));
  for (const line of n.lines ?? []) body = body.child(div().text_color(s.r.textMuted).whitespace_normal().child(line));
  if (n.theirs != null && n.theirs !== "") body = body.child(div().mt(4).px(8).py(6).rounded(s.rad(6)).bg(s.r.rowHover).text_color(s.r.text).whitespace_normal().max_h(120).overflow_hidden().child(String(n.theirs)));
  if (n.link) body = body.child(div().id(`nl-${n.kind}-${n.field}`).text_color(s.t.accent).cursor_pointer().hover((x) => x.text_color(s.r.text)).on_click((e, cx) => n.link.onClick(e, cx)).child(n.link.text));
  if (n.actions) body = body.child(h_flex().pt(4).gap(8).children(n.actions.map((a) => button(s, a.id, a.text, a.onClick, { kind: a.kind }))));
  const el = h_flex().id(`notice-${n.kind}-${n.field ?? ""}`).p(10).gap(9).items_start().rounded(s.rad(8)).bg(s.win98 ? s.t.input : alpha(color, 10)).when(!s.win98, (x) => x.border_1().border_color(alpha(color, 35)))
    .child(n.kind === "error" ? bang(s) : icon(s, "git-compare", 14, fg))
    .child(body);
  return well(s, el);
}

/** The h2 kicker: h30, text at the bottom (pb6), an action on the right. */
const sectionKicker = (s, text, right, extra) => h_flex().h(30).flex_none().items_end().pb(6).gap(6).child(kicker(s, text)).when(Boolean(extra), (x) => x.child(extra)).child(div().flex_1()).when(Boolean(right), (x) => x.child(right));

function issueLine(s, id, it, o) {
  return h_flex().id(id).h(28).flex_none().mx(-6).px(6).gap(8).items_center().rounded(s.rad(6)).cursor_pointer().hover((x) => x.bg(s.r.rowHover)).text_size(s.ts(12.5))
    .on_click((e, cx) => o.onOpen(it.id, e, cx))
    .when(Boolean(it.dot), (x) => x.child(statusDot(s, it.dot)))
    .child(idText(s, it.idText))
    .child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(it.title))
    .when(Boolean(it.worker), (x) => x.child(workerChip(s, `${id}-wk`, it.worker)))
    .child(syncGlyph(s, `${id}-sg`, it.sync));
}

/** The Sync block at the bottom of the sidebar: State (+ pending fields), Matched, Reaches GH. */
function syncBlock(s, d) {
  const r = (k, v) => h_flex().min_h(28).gap(8).items_center().text_size(s.ts(12)).child(div().w(84).flex_none().text_color(s.r.textMuted).child(k)).child(h_flex().flex_1().min_w(0).gap(6).items_center().child(v));
  const dim = (t) => div().min_w(0).truncate().text_color(s.r.sec).child(t);
  return v_flex()
    .child(div().h(1).my(8).flex_none().bg(s.r.divider))
    .child(h_flex().h(26).items_end().pb(6).child(kicker(s, "Sync")))
    .child(r("State", h_flex().gap(6).items_center().child(syncBadge(s, d.issue.sync.state, d.badge)).when(Boolean(d.sync?.fields), (x) => x.child(dim(d.sync.fields)))))
    .child(r("Matched", h_flex().gap(4).items_center().child(div().text_color(s.r.text).child(d.sync?.matched ?? "—")).when(Boolean(d.sync?.matchedAgo), (x) => x.child(dim(`· ${d.sync.matchedAgo}`)))))
    .child(r("Reaches GH", div().text_color(s.r.text).child(d.reaches ?? "—")));
}

/**
 * d: { iv, meta, issue, notices, subs, relations, timeline, comment(id), sync, reaches, titleEditor, bodyEditor, composer, md }
 * o: handlers. Returns { el, commentIndex } so main can scroll to a comment.
 */
export function issueBody(s, d, o) {
  const { iv } = d;
  const wide = iv.layout === "sidebar";
  const px = wide ? 20 : 14;
  // Head: title + meta line, over both columns when wide.
  const title = d.titleEditor ?? div().id("iv-title").pt(wide ? 16 : 12).pb(4).text_size(s.ts(15)).font_semibold().line_height("21px").whitespace_normal().text_color(s.r.text)
    .when(iv.editable, (x) => x.cursor_pointer().on_click((e, cx) => o.onEditTitle(e, cx))).child(d.issue.fields.title ?? "");
  const meta = h_flex().flex_wrap().pt(2).pb(wide ? 8 : 12).gap(6).items_center().text_size(s.ts(12)).text_color(s.r.textMuted)
    .when(Boolean(d.meta.status), (x) => x.child(h_flex().id("iv-status").h(22).px(6).gap(5).items_center().rounded(s.rad(6)).bg(s.r.rowHover).text_color(s.r.text)
      .when(iv.editable, (y) => y.cursor_pointer().on_click((e, cx) => o.onField("Status", e, cx)))
      .child(statusDot(s, d.statusColor)).child(d.meta.status).child(icon(s, "chevron-down", 10, s.r.sec))))
    .child(div().child(d.meta.opened)).child(div().child(`· ${d.meta.sync}`))
    .when(Boolean(d.parentLine), (x) => x.child(div().child("· sub-issue of")).child(idText(s, d.parentLine.idText)).child(div().min_w(0).truncate().child(d.parentLine.title)));
  const startBtn = d.start ? h_flex().pb(wide ? 8 : 10).child(button(s, "iv-start", d.start.starting ?? "Start with agent", o.onStart, { kind: "primary", icon: "play", h: 26, px: 10, disabled: Boolean(d.start.starting) })) : null;
  const head = v_flex().flex_none().px(px).child(title).child(meta).when(Boolean(startBtn), (x) => x.child(startBtn)).when(wide, (x) => x.border_b(1).border_color(s.r.divider));

  const props = () => {
    if (!wide && iv.fieldsCollapsed && !d.fieldsOpen) return div().id("iv-fields-fold").h(28).flex().items_center().text_size(s.ts(12)).text_color(s.r.textMuted).cursor_pointer().on_click((e, cx) => o.onFieldsOpen(e, cx)).child("Fields ▸");
    return propertiesBlock(s, iv.sections, { sidebar: wide, editable: iv.editable, statusColor: d.statusColor, workerState: d.workerState, agent: d.agent, relations: d.relations, onEdit: o.onField, onOpen: o.onOpen, onShowAll: o.onMoreFields, onChip: o.onChip, onAgent: o.onAgent, onUrl: o.onUrl, localBase: d.localBase });
  };

  // Scroll area, in iv.order.scroll order.
  const kids = [];
  const commentIndex = new Map();
  for (const part of iv.order.scroll) {
    if (part === "notices" && d.notices.length) kids.push(v_flex().pt(wide ? 12 : 0).pb(8).gap(8).children(d.notices.map((n) => notice(s, n))));
    else if (part === "properties") kids.push(props());
    else if (part === "description") {
      const edit = iv.editable && !d.bodyEditor ? button(s, "iv-edit-body", "Edit", o.onEditBody, { kind: "plain", icon: "square-pen", h: 20, px: 6 }) : null;
      const body = d.issue.fields.body ? markdown(s, `iv-body-${d.issue.id}`, d.issue.fields.body, d.md) : div().text_size(s.ts(12)).text_color(s.r.sec).child("No description");
      // As on GitHub, the body has no kicker; the Edit control sits top right of it.
      kids.push(v_flex().pt(wide ? 12 : 14).gap(4).child(h_flex().h(20).child(div().flex_1()).when(Boolean(edit), (x) => x.child(edit))).child(d.bodyEditor ?? body));
    } else if (part === "subIssues" && d.subs.items.length) {
      const bar = div().w(60).h(3).rounded(2).bg(s.r.inputBorder).child(div().h_full().rounded(2).bg(s.r.textMuted).w(Math.round(60 * d.subs.done / d.subs.items.length)).transition("width", { duration: 240 }));
      kids.push(sectionKicker(s, `Sub-issues ${d.subs.done}/${d.subs.items.length}`, null, bar));
      for (const it of d.subs.items) kids.push(issueLine(s, `sub-${it.id}`, it, o));
    } else if (part === "timeline") {
      kids.push(sectionKicker(s, d.comments.length ? `Activity · ${d.comments.length} comment${d.comments.length === 1 ? "" : "s"}` : "Activity"));
      // Each timeline item is a direct child of the scroll area, so scroll_to_item finds a comment.
      for (const t of timelineEls(s, d.timeline, { comment: d.comment, onFold: o.onFold })) {
        if (t.commentId != null) commentIndex.set(t.commentId, kids.length);
        kids.push(t.el);
      }
    }
  }
  kids.push(div().h(12).flex_none());
  let scroll = v_flex().id("iv-scroll").flex_1().min_h(0).px(px).overflow_y_scrollbar().children(kids);
  if (o.scroll) scroll = scroll.track_scroll(o.scroll);
  const composer = d.composer ? (wide ? div().flex_none().px(6).pb(2).child(d.composer) : d.composer) : null;
  // h_full: inside an h_flex row (items_center) a column would shrink to its content and the scroll area to zero.
  const main = v_flex().flex_1().min_w(wide ? 360 : 0).min_h(0).when(wide, (x) => x.h_full())
    .child(s.win98 ? div().flex_1().min_h(0).m(4).child(well(s, scroll.size_full())) : scroll)
    .when(Boolean(composer), (x) => x.child(composer));
  if (!wide) return { el: v_flex().flex_1().min_h(0).child(head).child(main), commentIndex };
  const side = v_flex().id("iv-side").w(280).flex_none().h_full().border_l(1).border_color(s.r.divider).px(14).py(8).overflow_y_scrollbar()
    .child(props()).child(syncBlock(s, d));
  return { el: v_flex().flex_1().min_h(0).child(head).child(h_flex().flex_1().min_h(0).items_start().child(main).child(side)), commentIndex };
}
