// The 42 px pane header: title + subtitle and icon buttons, or the issue header.
import { div, h_flex, icon, iconButton, idText, button, repoName } from "./kit.js";
import { connDot } from "./cycle.js";

const TIPS = { search: "Search ( / )", filter: "Filters ( f )", settings: "Settings ( ⌘, )", back: "Back ( Esc )", openBeside: "Open beside ( ⇧↵ )", more: "More", agents: "My agents" };
const ICON = { search: "search", filter: "filter", settings: "settings", back: "chevron-left", openBeside: "panel-right", more: "more" };

/** "Open on GitHub" (pane-design v3 "Issue view, read-only"): secondary h24, external-link 12, key g. */
const openOnGitHub = (s, id, onClick) => button(s, id, "Open on GitHub", onClick, { h: 24, icon: "external-link", tooltip: "Open on GitHub ( g )" });

/** The Board tab's row 1 (h48): project, count, [view switch], spacer, cycle summary, My agents, Project on GitHub, gear.
 *  hv: boardHeaderView() (v4: title may be view.js repoTitle(), count "<Project> · 14 open", cycle the paneState summary,
 *  github "Project on GitHub" | "Issues on GitHub" from boardTitleView); o: { switcher?, agentsCount, onAgents, onProject?, onSettings } */
export function boardHeader(s, hv, o) {
  return h_flex().id("bt-head").h(48).flex_none().pl(16).pr(12).gap(10).items_center()
    .when(Boolean(hv.title), (x) => x.child(typeof hv.title === "string"
      ? div().min_w(0).flex_shrink_1().truncate().text_size(s.ts(15)).font_semibold().line_height("21px").text_color(s.r.text).child(hv.title)
      : repoName(s, hv.title, 15, "semibold").line_height("21px")))
    .when(Boolean(hv.count), (x) => x.child(div().flex_none().text_size(s.ts(12)).text_color(s.r.sec).child(hv.count)))
    .when(Boolean(o.switcher), (x) => x.child(o.switcher))
    .child(div().flex_1())
    .when(Boolean(hv.cycle), (x) => x.child(div().flex_none().text_size(s.ts(11.5)).text_color(s.r.sec).child(hv.cycle)))
    .child(h_flex().id("bt-agents").h(28).px(8).gap(4).flex_none().items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12)).text_color(s.r.textMuted)
      .hover((x) => x.bg(s.r.rowHover).text_color(s.r.text)).on_click((e, cx) => o.onAgents(e, cx))
      .child(`My agents ${o.agentsCount ?? 0}`).child(icon(s, "chevron-down", 11, s.r.sec)))
    .when(Boolean(o.onProject), (x) => x.child(button(s, "bt-project", hv.github ?? "Project on GitHub", (e, cx) => o.onProject(e, cx), { h: 28, icon: "external-link", tooltip: hv.github === "Issues on GitHub" ? "Open your issues on github.com" : "Open the Project on github.com" })))
    .child(iconButton(s, "bt-settings", "settings", (e, cx) => o.onSettings(e, cx), { tooltip: TIPS.settings }));
}

/** "‹ Board · #21 Title": the Board tab's header while an issue replaces the main view (below 1100). */
export function boardBackHeader(s, text, o) {
  return h_flex().id("bt-back").h(40).flex_none().pl(8).pr(12).gap(6).items_center().border_b(1).border_color(s.r.divider)
    .child(h_flex().id("bt-back-btn").h(26).px(6).gap(4).flex_none().items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12.5)).text_color(s.r.textMuted)
      .hover((x) => x.bg(s.r.rowHover).text_color(s.r.text)).on_click((e, cx) => o.onBack(e, cx)).tooltip(TIPS.back)
      .child(icon(s, "chevron-left", 14, null)).child("Board"))
    .child(div().text_color(s.r.sec).child("·"))
    .child(div().min_w(0).flex_1().truncate().text_size(s.ts(12.5)).text_color(s.r.text).child(text))
    .when(Boolean(o.right), (x) => x.child(o.right));
}

/** The detail pane's h40 header: id, spacer, Open on GitHub, Open in panel, ⋯, ×. d: issueHeader(); */
export function detailHeader(s, d, o) {
  return h_flex().id("dp-head").h(40).flex_none().pl(14).pr(8).gap(6).items_center().border_b(1).border_color(s.r.divider)
    .child(idText(s, d.idText, s.r.text).text_size(s.ts(13)))
    .child(div().flex_1())
    .when(Boolean(d.url && o.onGithub), (x) => x.child(openOnGitHub(s, "dp-gh", (e, cx) => o.onGithub(e, cx))))
    .child(button(s, "dp-panel", "Open in panel", (e, cx) => o.onPanel(e, cx), { kind: "plain", icon: "panel-right", tooltip: "Show it in the Issues panel" }))
    .child(iconButton(s, "dp-more", "more", (e, cx) => o.onMore(e, cx), { tooltip: TIPS.more }))
    .child(iconButton(s, "dp-close", "x", (e, cx) => o.onClose(e, cx), { tooltip: "Close ( Esc )" }));
}

/** h: { icons, filterCount, cycle, connection }; o: { title (a string or view.js repoTitle()), subtitle, issue?, cycleTip, agentsCount, onIcon(name, e, cx), onCycle } */
export function header(s, h, o) {
  const icons = h.icons;
  let bar = h_flex().id("header").h(42).flex_none().pl(14).pr(8).gap(4).items_center().border_b(1).border_color(s.r.divider);
  if (icons.includes("back")) bar = bar.pl(6).child(iconButton(s, "hd-back", "chevron-left", (e, cx) => o.onIcon("back", e, cx), { tooltip: TIPS.back }));
  if (o.issue) {
    bar = bar.child(idText(s, o.issue.idText, s.r.text).text_size(s.ts(13)))
      .when(Boolean(o.issue.crumb), (x) => x.child(div().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.sec).child(o.issue.crumb)))
      .child(div().flex_1());
  } else {
    // v4: o.title is view.js panelTitle().title: the repo (owner in sec, name 13 semibold) or "Issues".
    bar = bar.child(o.title && typeof o.title === "object" ? repoName(s, o.title, 13, "semibold")
      : div().min_w(0).flex_shrink_1().truncate().font_semibold().text_size(s.ts(13)).text_color(s.r.text).child(o.title))
      .when(Boolean(o.subtitle), (x) => x.child(div().flex_none().text_size(s.ts(12)).text_color(s.r.sec).child(o.subtitle)))
      .child(div().flex_1());
    if (h.cycle === "dot") {
      bar = bar.child(h_flex().id("hd-cycle").px(4).h(24).gap(4).items_center().rounded(s.rad(6)).cursor_pointer().hover((x) => x.bg(s.r.rowHover))
        .child(connDot(s, h.connection)).tooltip(o.cycleTip ?? "").on_click((e, cx) => o.onCycle?.(e, cx)));
    } else if (h.cycle === "none" && h.connection && h.connection !== "signedOut") bar = bar.child(div().px(4).child(connDot(s, h.connection)));
  }
  for (const name of icons) {
    if (name === "back") continue;
    if (name === "github") {
      if (o.issue?.url) bar = bar.child(div().mr(2).child(openOnGitHub(s, "hd-gh", (e, cx) => o.onIcon("github", e, cx))));
      continue;
    }
    if (name === "boardTab") {
      bar = bar.child(h_flex().id("hd-board").h(24).px(6).gap(4).flex_none().items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12)).text_color(s.r.textMuted)
        .hover((x) => x.bg(s.r.rowHover).text_color(s.r.text)).on_click((e, cx) => o.onIcon("boardTab", e, cx))
        .child(icon(s, "board", 14, null)).child("Board").tooltip("Open the Board tab ( B )"));
      continue;
    }
    if (name === "agents") {
      bar = bar.child(h_flex().id("hd-agents").h(24).px(6).gap(4).items_center().rounded(s.rad(6)).cursor_pointer().text_size(s.ts(12)).text_color(s.r.textMuted)
        .hover((x) => x.bg(s.r.rowHover).text_color(s.r.text)).on_click((e, cx) => o.onIcon("agents", e, cx))
        .child(`My agents ${o.agentsCount ?? 0}`).child(iconButton(s, "hd-agents-chev", "chevron-down", (e, cx) => o.onIcon("agents", e, cx), { size: 11 })));
      continue;
    }
    bar = bar.child(iconButton(s, `hd-${name}`, ICON[name], (e, cx) => o.onIcon(name, e, cx), { tooltip: TIPS[name], size: 14, badge: name === "filter" && h.filterCount ? h.filterCount : null }));
  }
  return bar;
}
