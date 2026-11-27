// The issue view, read-only (pane-design.md "Read-only hub (v3)" → "Issue view, read-only"; layout §8 v2 and v2.1):
// a head (title, meta line), a scroll area ([properties], body, sub-issues, timeline). At the board breakpoint
// the properties move to a 280 px sidebar. Nothing here edits: the hub only reads GitHub.
import { div, h_flex, v_flex, icon, kicker, statusDot, idText, workerChip, button, well } from "./kit.js";
import { propertiesBlock } from "./fields.js";
import { timelineEls } from "./comments.js";
import { markdown } from "./markdown.js";

/** The h2 kicker: h30, text at the bottom (pb6), an action on the right. */
const sectionKicker = (s, text, right, extra) => h_flex().h(30).flex_none().items_end().pb(6).gap(6).child(kicker(s, text)).when(Boolean(extra), (x) => x.child(extra)).child(div().flex_1()).when(Boolean(right), (x) => x.child(right));

/** A sub-issue line. One the hub holds opens in the pane; one outside the scope is its number, in muted mono with
 *  external-link 11, and opens on github.com (it.url). */
function issueLine(s, id, it, o) {
  if (it.ref) {
    const el = h_flex().id(id).h(28).flex_none().mx(-6).px(6).gap(6).items_center().rounded(s.rad(6)).text_size(s.ts(12.5))
      .child(idText(s, it.ref, s.r.textMuted)).child(icon(s, "external-link", 11, s.r.sec));
    return it.url && o.onUrl ? el.cursor_pointer().hover((x) => x.bg(s.r.rowHover)).on_click((e, cx) => o.onUrl(it.url, cx)) : el;
  }
  return h_flex().id(id).h(28).flex_none().mx(-6).px(6).gap(8).items_center().rounded(s.rad(6)).cursor_pointer().hover((x) => x.bg(s.r.rowHover)).text_size(s.ts(12.5))
    .on_click((e, cx) => o.onOpen(it.id, e, cx))
    .when(Boolean(it.dot), (x) => x.child(statusDot(s, it.dot)))
    .child(idText(s, it.idText))
    .child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(it.title))
    .when(Boolean(it.worker), (x) => x.child(workerChip(s, `${id}-wk`, it.worker)));
}

/**
 * d: { iv, meta, issue, subs, relations, timeline, comment(id), md, statusColor, parentLine, start, askEl? (ui/ask.js), noteEl? (the Local note box) }
 * o: handlers. Returns { el, commentIndex } so main can scroll to a comment.
 */
export function issueBody(s, d, o) {
  const { iv } = d;
  const wide = iv.layout === "sidebar";
  const px = wide ? 20 : 14;
  // Head: title + meta line, over both columns when wide.
  const title = div().id("iv-title").pt(wide ? 16 : 12).pb(4).text_size(s.ts(15)).font_semibold().line_height("21px").whitespace_normal().text_color(s.r.text)
    .child(d.issue.fields.title ?? "");
  const meta = h_flex().flex_wrap().pt(2).pb(wide ? 8 : 12).gap(6).items_center().text_size(s.ts(12)).text_color(s.r.textMuted)
    // The status pill: no caret and no click (Status changes on GitHub).
    .when(Boolean(d.meta.status), (x) => x.child(h_flex().id("iv-status").h(22).px(6).gap(5).items_center().rounded(s.rad(6)).bg(s.r.rowHover).text_color(s.r.text)
      .child(statusDot(s, d.statusColor)).child(d.meta.status)))
    .child(div().child(d.meta.opened))
    .when(Boolean(d.parentLine), (x) => x.child(div().child("· sub-issue of")).child(idText(s, d.parentLine.idText)).child(div().min_w(0).truncate().child(d.parentLine.title)));
  const startBtn = d.start ? h_flex().pb(wide ? 8 : 10).child(button(s, "iv-start", d.start.starting ?? "Start with agent", o.onStart, { kind: "primary", icon: "play", h: 26, px: 10, disabled: Boolean(d.start.starting) })) : null;
  const head = v_flex().flex_none().px(px).child(title).child(meta).when(Boolean(startBtn), (x) => x.child(startBtn)).when(wide, (x) => x.border_b(1).border_color(s.r.divider));

  const props = () => {
    if (!wide && iv.fieldsCollapsed && !d.fieldsOpen) return div().id("iv-fields-fold").h(28).flex().items_center().text_size(s.ts(12)).text_color(s.r.textMuted).cursor_pointer().on_click((e, cx) => o.onFieldsOpen(e, cx)).child("Fields ▸");
    return propertiesBlock(s, iv.sections, { sidebar: wide, statusColor: d.statusColor, agent: d.agent, agentTip: d.agentTip, relations: d.relations, onOpen: o.onOpen, onChip: o.onChip, onAgent: o.onAgent, onUrl: o.onUrl, localBase: d.localBase });
  };

  // Scroll area, in iv.order.scroll order.
  const kids = [];
  const commentIndex = new Map();
  for (const part of iv.order.scroll) {
    // The ask block: the only place to answer from the pane, at the top (pane-design v3 "The ask block").
    if (part === "notices") { if (d.askEl) kids.push(v_flex().pt(wide ? 12 : 0).child(d.askEl)); }
    else if (part === "properties") kids.push(props());
    else if (part === "description") {
      const body = d.issue.fields.body ? markdown(s, `iv-body-${d.issue.id}`, d.issue.fields.body, d.md) : div().text_size(s.ts(12)).text_color(s.r.sec).child("No description");
      // As on GitHub, the body has no kicker; it is read-only (no Edit button).
      kids.push(v_flex().pt(wide ? 12 : 14).gap(4).child(body));
    } else if (part === "subIssues" && d.subs.items.length) {
      // done/total over the sub-issues the hub holds (model.progress); an out-of-scope one is listed as #n.
      const total = d.subs.total;
      const bar = div().w(60).h(3).rounded(2).bg(s.r.inputBorder).child(div().h_full().rounded(2).bg(s.r.textMuted).w(total ? Math.round(60 * d.subs.done / total) : 0).transition("width", { duration: 240 }));
      kids.push(sectionKicker(s, `Sub-issues ${d.subs.done}/${total}`, null, bar));
      for (const it of d.subs.items) kids.push(issueLine(s, `sub-${it.id ?? it.ref}`, it, o));
    } else if (part === "timeline") {
      kids.push(sectionKicker(s, `Timeline ${d.comments.length}`));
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
  // h_full: inside an h_flex row (items_center) a column would shrink to its content and the scroll area to zero.
  const main = v_flex().flex_1().min_w(wide ? 360 : 0).min_h(0).when(wide, (x) => x.h_full())
    .child(s.win98 ? div().flex_1().min_h(0).m(4).child(well(s, scroll.size_full())) : scroll)
    .when(iv.order.pinned.includes("note") && Boolean(d.noteEl), (x) => x.child(div().flex_none().px(px).child(d.noteEl)));
  if (!wide) return { el: v_flex().flex_1().min_h(0).child(head).child(main), commentIndex };
  const side = v_flex().id("iv-side").w(280).flex_none().h_full().border_l(1).border_color(s.r.divider).px(14).py(8).overflow_y_scrollbar()
    .child(props());
  return { el: v_flex().flex_1().min_h(0).child(head).child(h_flex().flex_1().min_h(0).items_start().child(main).child(side)), commentIndex };
}
