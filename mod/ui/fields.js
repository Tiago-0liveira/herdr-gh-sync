// The issue's properties as GitHub's sidebar (pane-design.md §8 "Issue view sections (v2)",
// #artboard-V2Issue): Assignees, Labels, Type, the Project box, Milestone, Relationships, Development.
// Data comes from lib/issue-page.js `properties`; this only draws it.
import { div, h_flex, v_flex, icon, bang, avatar, statusDot, idText, priority, sizeTag, workerChip, progress, reviewChip, segments, svg, iconPath, tone, agentIcon, openButton, iconButton, tag } from "./kit.js";
import { label } from "./label.js";
import { prCell } from "../lib/pr.js";
import { agentLine } from "../lib/issue-agents.js";
import { localLine } from "../lib/local.js";

const PR_COLOR = { OPEN: "ansi2", MERGED: "ansi5", CLOSED: "ansi1" };
export const prColor = (s, state) => s.t[PR_COLOR[state] ?? "ansi8"];

function mark(s, m) {
  if (m === "pending") return icon(s, "clock", 12, s.t.accent);
  if (m === "conflict") return icon(s, "git-compare", 12, s.r.workingText);
  if (m === "error") return bang(s);
  return null;
}
const withMark = (s, el, m) => { const k = mark(s, m); return k ? el.child(k) : el; };

/** A section: kicker 11.5 medium sec (h18) over its value. Clickable when it edits a field. */
function section(s, id, title, body, o, editKey) {
  let v = v_flex().id(`prop-${id}`).gap(4).mx(-6).px(6).py(2).rounded(s.rad(6))
    .child(h_flex().h(18).items_center().text_size(s.ts(11.5)).font_medium().text_color(s.r.sec).child(title))
    .child(body);
  if (editKey && o.editable) v = v.cursor_pointer().hover((x) => x.bg(s.r.rowHover)).on_click((e, cx) => o.onEdit(editKey, e, cx));
  return v;
}

const none = (s, text) => div().text_size(s.ts(12.5)).text_color(s.r.sec).child(text);

function projectValue(s, r, o) {
  if (r.empty) return div().text_color(s.r.sec).child(r.value);
  switch (r.key) {
    case "Status": return h_flex().gap(6).items_center().child(statusDot(s, o.statusColor)).child(div().text_color(s.r.text).child(r.value));
    case "Priority": return priority(s, r.value);
    case "Size": return sizeTag(s, r.value);
    case "Worker": return h_flex().gap(6).items_center().child(workerChip(s, "prop-wk", { text: r.value, state: o.workerState ?? "claim" }))
      .when(Boolean(r.age), (x) => x.child(div().text_size(s.ts(11.5)).text_color(s.r.sec).child(r.age)));
    default: return div().min_w(0).truncate().text_color(s.r.text).child(r.value);
  }
}

function projectBox(s, p, o) {
  let box = v_flex().gap(2).px(10).py(8).rounded(s.rad(8)).border_1().border_color(s.r.divider)
    .child(h_flex().h(20).items_center().text_size(s.ts(11.5)).text_color(s.r.sec).child(div().min_w(0).truncate().child(p.title)));
  for (const r of p.rows) {
    const clickable = o.editable && r.key !== "Created by";
    let el = h_flex().id(`prop-f-${r.key}`).min_h(26).gap(8).items_center().mx(-4).px(4).rounded(s.rad(6)).text_size(s.ts(12.5))
      .child(div().w(72).flex_none().text_size(s.ts(12)).text_color(s.r.textMuted).child(r.label))
      .child(withMark(s, h_flex().flex_1().min_w(0).gap(6).items_center().child(projectValue(s, r, o)), r.mark));
    if (clickable) el = el.cursor_pointer().hover((x) => x.bg(s.r.rowHover)).on_click((e, cx) => o.onEdit(r.key, e, cx));
    box = box.child(el);
  }
  if (p.more) box = box.child(h_flex().id("prop-all").h(24).gap(4).items_center().text_size(s.ts(12)).text_color(s.r.textMuted).cursor_pointer()
    .hover((x) => x.text_color(s.r.text)).on_click((e, cx) => o.onShowAll(e, cx)).child(icon(s, "plus", 11)).child("Show all fields"));
  return box;
}

/** Read-only Progress and Reviews rows (an agent run). a: { run (runView), set, reviews (chips), reviewMeta } */
function agentBox(s, a, onChip) {
  const row = (id, name, body) => h_flex().id(id).min_h(26).gap(8).items_center().mx(-4).px(4).text_size(s.ts(12.5))
    .child(div().w(72).flex_none().text_size(s.ts(12)).text_color(s.r.textMuted).child(name)).child(h_flex().flex_1().min_w(0).gap(8).items_center().flex_wrap().child(body));
  const kids = [];
  const r = a.run;
  if (r) {
    const stopped = Boolean(r.stopped);
    kids.push(row("prop-progress", "Progress", h_flex().gap(8).items_center().min_w(0)
      .child(segments(s, r.segs, 4, { width: 160 }))
      .child(div().min_w(0).truncate().text_color(stopped ? s.r.sec : s.r.text).child(stopped ? r.stopped : r.text))
      .when(Boolean(a.set) && !stopped, (x) => x.child(div().min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.sec).child(a.set)))));
  }
  if (a.reviews?.length) {
    kids.push(row("prop-reviews", "Reviews", h_flex().gap(6).items_center().flex_wrap().children(a.reviews.map((c) => reviewChip(s, c, onChip, `prop-rc-${c.name}`)))
      .when(Boolean(a.reviewMeta), (x) => x.child(div().text_size(s.ts(11.5)).text_color(s.r.sec).child(a.reviewMeta)))));
  }
  return kids.length ? v_flex().gap(2).children(kids) : null;
}

/** A Relationships row (h24): kind w62 dim, status dot, id, title, progress. */
export function relRow(s, id, it, o) {
  return h_flex().id(id).min_h(24).gap(8).items_center().mx(-6).px(6).rounded(s.rad(6)).text_size(s.ts(12.5)).cursor_pointer()
    .hover((x) => x.bg(s.r.rowHover)).on_click((e, cx) => o.onOpen(it.id, e, cx))
    .child(div().w(62).flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).child(it.kindLabel))
    .when(Boolean(it.dot), (x) => x.child(statusDot(s, it.dot)))
    .child(idText(s, it.idText))
    .child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(it.title))
    .when(Boolean(it.progress), (x) => x.child(progress(s, it.progress, 48)));
}

const mono = (s, el) => (s.mono ? el.font_family(s.mono) : el);
const subLine = (s, text) => div().pl(21).min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(text);

/** A Development PR row: icon, number, title, the state word and the open button; then its review and checks lines. */
export function prRow(s, pr, o = {}) {
  const v = pr.view ? prCell(pr.view, "full") : null;
  const c = v ? tone(s, v.tone) : prColor(s, pr.state);
  const head = h_flex().id(`pr-${pr.number}`).min_h(24).gap(8).items_center().text_size(s.ts(12.5))
    .child(svg(iconPath(v?.icon ?? "git-pull-request")).size(13).flex_none().text_color(c)).child(idText(s, `#${pr.number}`))
    .child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(pr.title))
    .child(div().flex_none().text_size(s.ts(11.5)).font_medium().text_color(c).child(v?.word ?? String(pr.state).toLowerCase()))
    .when(Boolean(pr.url && o.onUrl), (x) => x.child(openButton(s, `pr-gh-${pr.number}`, `Open PR #${pr.number} on github.com`, (e, cx) => o.onUrl(pr.url, cx))));
  const lines = [pr.lines?.review, pr.lines?.checks].filter(Boolean);
  return lines.length ? v_flex().gap(1).child(head).children(lines.map((t) => subLine(s, t))) : head;
}

/** The local branch under Development: branch icon, the branch in mono, "on this Mac", then its counts. */
function localRow(s, local, base) {
  return v_flex().id("dev-local").gap(1)
    .child(h_flex().min_h(24).gap(8).items_center().text_size(s.ts(12.5))
      .child(icon(s, "git-branch", 13, s.r.textMuted))
      .child(mono(s, div().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.text).child(local.branch)))
      .child(div().flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).child("on this Mac")))
    .child(subLine(s, localLine(local, base)));
}

/** One row of the Agents section (min h28): icon with dot, session name, role tag, status words, a button to its terminal. */
function agentRow(s, a, o) {
  return h_flex().id(`ag-row-${a.key}`).min_h(28).gap(8).items_center().text_size(s.ts(12.5))
    .child(agentIcon(s, a.program, a.status, 14))
    .child(mono(s, div().min_w(0).flex_shrink_1().truncate().text_size(s.ts(12)).text_color(s.r.text).child(a.name)))
    .when(a.role != null, (x) => x.child(tag(s, a.role === "lead" ? "Lead" : "Reviewer")))
    .child(div().flex_1())
    .child(div().min_w(0).flex_shrink_1().truncate().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(agentLine(a)))
    .when(Boolean(o.onAgent), (x) => x.child(iconButton(s, `ag-go-${a.key}`, "square-terminal", (e, cx) => o.onAgent(a, "go", cx), { size: 13, tooltip: a.status === "finished" ? "Read its output" : "Go to its terminal" })));
}

/**
 * sections from issueView; o: { sidebar, editable, statusColor, workerState, relations: rows, onEdit(key, e, cx), onOpen(id, e, cx), onShowAll,
 *   onAgent?(row, how, cx), onUrl?(url, cx), localBase? }
 * Narrow: gap 12 with a border_b under the block. Sidebar: the sections stack between 1 px border lines.
 */
export function propertiesBlock(s, sections, o) {
  const kids = [];
  for (const sec of sections) {
    switch (sec.key) {
      case "assignees": kids.push(section(s, "assignees", "Assignees", sec.items.length
        ? withMark(s, v_flex().gap(4), null).children(sec.items.map((a, n) => withMark(s, h_flex().h(22).gap(6).items_center().text_size(s.ts(12.5)).text_color(s.r.text).child(avatar(s, a.initials, 20)).child(a.login), n === 0 ? sec.mark : null)))
        : withMark(s, h_flex().gap(6).items_center().child(none(s, sec.empty)), sec.mark), o, "assignees")); break;
      case "labels": kids.push(section(s, "labels", "Labels", sec.items.length
        ? withMark(s, h_flex().flex_wrap().gap(4).items_center().children(sec.items.map((l) => label(s, l))), sec.mark)
        : withMark(s, h_flex().gap(6).items_center().child(none(s, sec.empty)), sec.mark), o, "labels")); break;
      case "type": kids.push(section(s, "type", "Type", withMark(s, h_flex().gap(6).items_center().text_size(s.ts(12.5)).text_color(s.r.text).child(sec.value), sec.mark), o, "issueType")); break;
      case "project": kids.push(projectBox(s, sec, o)); { const ab = o.agent ? agentBox(s, o.agent, o.onChip) : null; if (ab) kids.push(ab); } break;
      case "milestone": kids.push(section(s, "milestone", "Milestone", withMark(s, h_flex().gap(6).items_center().text_size(s.ts(12.5)).text_color(s.r.text).child(sec.value), sec.mark), o, "milestone")); break;
      case "relationships": kids.push(section(s, "rel", "Relationships", v_flex().children((o.relations ?? []).map((it) => relRow(s, `rel-${it.kind}-${it.id}`, it, o))), o, null)); break;
      case "agents": kids.push(section(s, "agents", `Agents ${sec.rows.length}`, v_flex().children(sec.rows.map((a) => agentRow(s, a, o))), o, null)); break;
      case "development": kids.push(section(s, "dev", "Development", v_flex().gap(4).children(sec.prs.map((pr) => prRow(s, pr, o)))
        .when(Boolean(sec.local), (x) => x.child(localRow(s, sec.local, o.localBase))), o, null)); break;
      default: break;
    }
  }
  if (o.sidebar) {
    const out = [];
    kids.forEach((k, n) => { if (n) out.push(div().h(1).my(8).flex_none().bg(s.r.divider)); out.push(k); });
    return v_flex().children(out);
  }
  return v_flex().gap(12).pt(2).pb(14).border_b(1).border_color(s.r.divider).children(kids);
}
