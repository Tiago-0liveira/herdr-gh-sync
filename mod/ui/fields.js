// The issue's properties, read-only (pane-design.md "Read-only hub (v3)" → "Issue view, read-only"): the From GitHub
// box (Status, Assignees, Labels, relationships), the Local box (agent, progress, reviews, branch), then the v2.6
// Agents box. Data comes from lib/issue-page.js `properties`; this only draws it.
import { div, h_flex, v_flex, icon, avatar, statusDot, idText, progress, reviewChip, segments, agentIcon, iconButton, tag, workerChip, localTag } from "./kit.js";
import { label } from "./label.js";
import { agentLine } from "../lib/issue-agents.js";
import { localLine } from "../lib/local.js";

/** A section: kicker 11.5 medium sec (h18) over its value. Nothing here is clickable to edit. */
function section(s, id, title, body) {
  return v_flex().id(`prop-${id}`).gap(4).mx(-6).px(6).py(2).rounded(s.rad(6))
    .child(h_flex().h(18).items_center().text_size(s.ts(11.5)).font_medium().text_color(s.r.sec).child(title))
    .child(body);
}

const none = (s, text) => div().text_size(s.ts(12.5)).text_color(s.r.sec).child(text);

/** A box (the §8 Project box pattern): 1 px border, radius 8, padding 8/10, a header h20 (11.5 medium sec) with its
 *  right side, then rows of min_h 26 with a w72 muted label. */
function box(s, id, title, right, rows) {
  return v_flex().id(`prop-${id}`).gap(2).px(10).py(8).rounded(s.rad(8)).border_1().border_color(s.r.divider)
    .child(h_flex().h(20).gap(6).items_center().text_size(s.ts(11.5)).font_medium().text_color(s.r.sec).child(div().min_w(0).truncate().child(title)).child(div().flex_1()).children(right))
    .children(rows);
}
const boxRow = (s, id, name, body) => h_flex().id(id).min_h(26).gap(8).items_center().mx(-4).px(4).text_size(s.ts(12.5))
  .child(div().w(72).flex_none().text_size(s.ts(12)).text_color(s.r.textMuted).child(name)).child(h_flex().flex_1().min_w(0).gap(6).items_center().flex_wrap().child(body));

/** From GitHub: Status (dot, name, since), Assignees, Labels, then a rule and the read-only relationships. */
function githubBox(s, sec, o) {
  const rows = sec.rows.map((r) => {
    if (r.key === "Status") return boxRow(s, "prop-f-Status", r.label, r.value == null ? none(s, "None")
      : h_flex().gap(6).items_center().child(statusDot(s, o.statusColor)).child(div().text_color(s.r.text).child(r.value))
        .when(Boolean(r.since), (x) => x.child(div().text_size(s.ts(11.5)).text_color(s.r.sec).child(r.since))));
    if (r.key === "Assignees") return boxRow(s, "prop-f-Assignees", r.label, r.items.length
      ? v_flex().gap(4).children(r.items.map((a) => h_flex().h(22).gap(6).items_center().text_color(s.r.text).child(avatar(s, a.initials, 20)).child(a.login))) : div().text_color(s.t.dim).child(r.empty));
    return boxRow(s, `prop-f-${r.key}`, r.label, r.items.length
      ? h_flex().flex_wrap().gap(4).items_center().children(r.items.map((l) => label(s, l))) : div().text_color(s.t.dim).child(r.empty));
  });
  if (sec.relationships && (o.relations ?? []).length) {
    rows.push(div().h(1).my(4).flex_none().bg(s.r.divider));
    rows.push(v_flex().children(o.relations.map((it) => relRow(s, `rel-${it.kind}-${it.id ?? it.ref}`, it, o))));
  }
  return box(s, "github", sec.title, sec.note ? [div().flex_none().text_size(s.ts(11)).font_normal().text_color(s.r.sec).child(sec.note)] : [], rows);
}

/** Local (never sent to GitHub): the claim's agent, Progress and Reviews, the branch and its changes. */
function localBox(s, sec, o) {
  const rows = [];
  if (sec.agent) rows.push(boxRow(s, "prop-agent", "Agent", h_flex().gap(6).items_center().min_w(0)
    .child(workerChip(s, "prop-agent-chip", { text: sec.agent.text, state: sec.agent.state }, o.agentTip ?? null))
    .child(div().text_size(s.ts(11.5)).text_color(s.r.sec).child(sec.agent.since))));
  const ab = sec.run && o.agent ? agentBox(s, o.agent, o.onChip) : null;
  if (ab) rows.push(ab);
  if (sec.local) rows.push(boxRow(s, "prop-branch", "Branch", localRow(s, sec.local, o.localBase)));
  return box(s, "local", sec.title, [localTag(s), div().flex_none().text_size(s.ts(11)).font_normal().text_color(s.r.sec).child(sec.note)], rows);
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

/** A Relationships row (h24): kind w62 dim, status dot, id, title, progress. A linked issue outside the scope is its
 *  number only, in muted mono with external-link 11, and opens on github.com (it.url). */
export function relRow(s, id, it, o) {
  if (it.ref) {
    const el = h_flex().id(id).min_h(24).gap(8).items_center().mx(-6).px(6).rounded(s.rad(6)).text_size(s.ts(12.5))
      .child(div().w(62).flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).child(it.kindLabel))
      .child(idText(s, it.ref, s.r.textMuted)).child(icon(s, "external-link", 11, s.r.sec));
    return it.url && o.onUrl ? el.cursor_pointer().hover((x) => x.bg(s.r.rowHover)).on_click((e, cx) => o.onUrl(it.url, cx)) : el;
  }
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
 * sections from issueView; o: { sidebar, statusColor, agent?, relations: rows, onOpen(id, e, cx), onChip?, onAgent?(row, how, cx), onUrl?(url, cx), localBase? }
 * Narrow: gap 12 with a border_b under the block. Sidebar: the sections stack between 1 px border lines.
 */
export function propertiesBlock(s, sections, o) {
  const kids = [];
  for (const sec of sections) {
    switch (sec.key) {
      case "github": kids.push(githubBox(s, sec, o)); break;
      case "local": kids.push(localBox(s, sec, o)); break;
      case "agents": kids.push(section(s, "agents", `Agents ${sec.rows.length}`, v_flex().children(sec.rows.map((a) => agentRow(s, a, o))))); break;
      default: break;
    }
  }
  if (o.sidebar) return v_flex().gap(10).children(kids);
  return v_flex().gap(10).pt(2).pb(14).border_b(1).border_color(s.r.divider).children(kids);
}
