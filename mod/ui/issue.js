// The issue view (pane-design.md §8 "Issue view sections"): title, meta, notices, fields, description,
// sub-issues, links, linked PRs (read-only), comments, and the composer pinned at the bottom.
import { TextView } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, kicker, statusDot, idText, syncGlyph, workerChip, button, bang, syncBadge, well } from "./kit.js";
import { fieldsBlock } from "./fields.js";
import { commentEl } from "./comments.js";

const PR_COLOR = { OPEN: "ansi2", MERGED: "ansi5", CLOSED: "ansi1" };

function notice(s, n, o) {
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

const sectionKicker = (s, text, right) => h_flex().h(30).items_end().pb(6).gap(8).child(kicker(s, text)).child(div().flex_1()).when(Boolean(right), (x) => x.child(right));

function issueLine(s, id, it, o) {
  return h_flex().id(id).h(28).mx(-6).px(6).gap(8).items_center().rounded(s.rad(6)).cursor_pointer().hover((x) => x.bg(s.r.rowHover)).text_size(s.ts(12.5))
    .on_click((e, cx) => o.onOpen(it.id, e, cx))
    .when(Boolean(it.kindLabel), (x) => x.child(div().w(68).flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(it.kindLabel)))
    .when(Boolean(it.dot), (x) => x.child(statusDot(s, it.dot)))
    .child(idText(s, it.idText))
    .child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(it.title))
    .when(Boolean(it.worker), (x) => x.child(workerChip(s, `${id}-wk`, it.worker)))
    .child(syncGlyph(s, `${id}-sg`, it.sync));
}

/**
 * d: { iv, meta, issue, notices, subs, links, prs, comments, washComment, titleEditor, bodyEditor, composer, commentEditors, confirmDelete }
 * o: handlers. Returns { el, commentIndex } so main can scroll to a comment.
 */
export function issueBody(s, d, o) {
  const { iv } = d;
  const wide = iv.layout === "sidebar";
  const kids = [];
  const title = d.titleEditor ?? div().id("iv-title").pt(wide ? 16 : 12).text_size(s.ts(15)).font_semibold().line_height("21px").whitespace_normal().text_color(s.r.text)
    .when(iv.editable, (x) => x.cursor_pointer().on_click((e, cx) => o.onEditTitle(e, cx))).child(d.issue.fields.title ?? "");
  kids.push(title);
  kids.push(h_flex().flex_wrap().pt(6).gap(8).items_center().text_size(s.ts(12)).text_color(s.r.sec)
    .when(Boolean(d.meta.status), (x) => x.child(h_flex().id("iv-status").h(22).px(8).gap(6).items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).text_color(s.r.text)
      .when(iv.editable, (y) => y.cursor_pointer().hover((z) => z.bg(s.r.rowHover)).on_click((e, cx) => o.onField("Status", e, cx)))
      .child(statusDot(s, d.statusColor)).child(d.meta.status).child(icon(s, "chevron-down", 11, s.r.sec))))
    .child(div().child(d.meta.opened)).child(div().child("·")).child(div().child(d.meta.sync))
    .when(Boolean(d.meta.crumb), (x) => x.child(div().child("·")).child(div().min_w(0).truncate().child(d.meta.crumb))));
  if (d.notices.length) kids.push(v_flex().pt(10).gap(8).children(d.notices.map((n) => notice(s, n, o))));
  if (!wide) {
    if (iv.fieldsCollapsed && !d.fieldsOpen) kids.push(div().id("iv-fields-fold").pt(8).h(28).flex().items_center().text_size(s.ts(12)).text_color(s.r.textMuted).cursor_pointer().on_click((e, cx) => o.onFieldsOpen(e, cx)).child("Fields ▸"));
    else {
      kids.push(div().pt(10).child(fieldsBlock(s, iv.fields, { layout: iv.layout, stacked: d.bp === "narrow", editable: iv.editable, onEdit: o.onField })));
      if (iv.moreFields) kids.push(div().id("iv-more").h(28).flex().items_center().text_size(s.ts(12)).text_color(s.r.textMuted).cursor_pointer().hover((x) => x.text_color(s.r.text)).on_click((e, cx) => o.onMoreFields(e, cx)).child(`${iv.moreFields} more fields`));
    }
  }
  kids.push(sectionKicker(s, "Description", iv.editable && !d.bodyEditor ? button(s, "iv-edit-body", "Edit", o.onEditBody, { kind: "plain", icon: "square-pen", h: 20, px: 6 }) : null));
  kids.push(d.bodyEditor ?? (d.issue.fields.body ? div().text_size(s.ts(13)).child(TextView.markdown(`iv-body-${d.issue.id}`, d.issue.fields.body)) : div().text_size(s.ts(12)).text_color(s.r.sec).child("No description")));
  if (d.subs.items.length) {
    kids.push(sectionKicker(s, `Sub-issues ${d.subs.done}/${d.subs.items.length}`, div().w(60).h(3).rounded(2).bg(s.r.inputBorder).child(div().h_full().rounded(2).bg(s.r.textMuted).w(Math.round(60 * d.subs.done / d.subs.items.length)).transition("width", { duration: 240 }))));
    for (const it of d.subs.items) kids.push(issueLine(s, `sub-${it.id}`, it, o));
  }
  if (d.links.length) {
    kids.push(sectionKicker(s, "Links"));
    for (const it of d.links) kids.push(issueLine(s, `link-${it.kind}-${it.id}`, it, o));
  }
  if (d.prs.length) {
    kids.push(sectionKicker(s, "Linked PRs"));
    for (const pr of d.prs) {
      const c = s.t[PR_COLOR[pr.state] ?? "ansi8"];
      kids.push(h_flex().id(`pr-${pr.number}`).h(28).gap(8).items_center().text_size(s.ts(12.5))
        .child(icon(s, "git-pull-request", 14, c)).child(idText(s, `#${pr.number}`)).child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(pr.title))
        .child(div().text_size(s.ts(11)).text_color(c).child(pr.state.toLowerCase())));
    }
  }
  kids.push(sectionKicker(s, `Comments ${d.comments.length}`));
  const commentIndex = new Map();
  for (const cv of d.comments) {
    commentIndex.set(cv.id, kids.length);
    kids.push(commentEl(s, cv, { washed: d.washComment === cv.id, confirming: d.confirmDelete === cv.id, editor: d.commentEditors?.get(cv.id), onMenu: iv.editable ? o.onCommentMenu : null, onDelete: (e, cx) => o.onDeleteComment(cv, cx), onCancelDelete: (e, cx) => o.onCancelDelete(cx) }));
  }
  kids.push(div().h(12));
  // Wide: the title and its meta line head both columns, as on GitHub; the columns below fill the height.
  const head = wide ? v_flex().flex_none().px(20).pb(12).border_b(1).border_color(s.r.divider).children(kids.splice(0, 2)) : null;
  let scroll = v_flex().id("iv-scroll").flex_1().min_h(0).px(wide ? 20 : 14).overflow_y_scrollbar().children(kids);
  if (o.scroll) scroll = scroll.track_scroll(o.scroll);
  // h_full: inside an h_flex row (items_center) a column would shrink to its content and the scroll area to zero.
  let main = v_flex().flex_1().min_w(wide ? 360 : 0).min_h(0).when(wide, (x) => x.h_full()).child(s.win98 ? div().flex_1().min_h(0).m(4).child(well(s, scroll.size_full())) : scroll).when(Boolean(d.composer), (x) => x.child(d.composer));
  if (!wide) return { el: main, commentIndex };
  const side = v_flex().id("iv-side").w(280).flex_none().h_full().border_l(1).border_color(s.r.divider).px(14).py(8).overflow_y_scrollbar()
    .child(fieldsBlock(s, iv.fields, { layout: "sidebar", editable: iv.editable, onEdit: o.onField }))
    .child(sectionKicker(s, "Sync"))
    .child(v_flex().gap(4).text_size(s.ts(12))
      .child(h_flex().gap(8).child(div().w(84).text_color(s.r.textMuted).child("State")).child(syncBadge(s, d.issue.sync.state, d.badge)))
      .child(h_flex().gap(8).child(div().w(84).text_color(s.r.textMuted).child("Last matched")).child(div().text_color(s.r.text).child(d.meta.sync)))
      .child(h_flex().gap(8).child(div().w(84).text_color(s.r.textMuted).child("Reaches GitHub")).child(div().text_color(s.r.text).child(d.reaches ?? "—"))));
  return { el: v_flex().flex_1().min_h(0).child(head).child(h_flex().flex_1().min_h(0).child(main).child(side)), commentIndex };
}
