// The 42 px pane header: title + subtitle and icon buttons, or the issue header.
import { div, h_flex, icon, iconButton, idText, syncBadge, bang, spinner } from "./kit.js";
import { connDot } from "./cycle.js";

const TIPS = { search: "Search ( / )", filter: "Filters ( f )", plus: "New issue ( n )", settings: "Settings ( ⌘, )", back: "Back ( Esc )", openBeside: "Open beside ( ⇧↵ )", more: "More", agents: "My agents" };
const ICON = { search: "search", filter: "filter", plus: "plus", settings: "settings", back: "chevron-left", openBeside: "panel-right", more: "more" };

/** h: { icons, filterCount, cycle, errorCount, connection }; o: { title, subtitle, issue?, saving, cycleTip, agentsCount, onIcon(name, e, cx), onCycle } */
export function header(s, h, o) {
  const icons = h.icons.filter((n) => n !== "sync");
  let bar = h_flex().id("header").h(42).flex_none().pl(14).pr(8).gap(4).items_center().border_b(1).border_color(s.r.divider);
  if (icons.includes("back")) bar = bar.pl(6).child(iconButton(s, "hd-back", "chevron-left", (e, cx) => o.onIcon("back", e, cx), { tooltip: TIPS.back }));
  if (o.issue) {
    bar = bar.child(idText(s, o.issue.idText, s.r.text).text_size(s.ts(13)))
      .when(Boolean(o.issue.crumb), (x) => x.child(div().min_w(0).truncate().text_size(s.ts(12)).text_color(s.r.sec).child(o.issue.crumb)))
      .child(div().flex_1());
    if (o.saving) bar = bar.child(spinner(s, s.r.textMuted, 11)).child(div().text_size(s.ts(11)).text_color(s.r.sec).child("Saving…"));
    if (h.icons.includes("sync")) bar = bar.child(div().id("hd-sync").child(syncBadge(s, o.issue.syncState, o.issue.badge)).tooltip(o.issue.syncTip ?? ""));
  } else {
    bar = bar.child(div().min_w(0).flex_shrink_1().truncate().font_semibold().text_size(s.ts(13)).text_color(s.r.text).child(o.title))
      .when(Boolean(o.subtitle), (x) => x.child(div().flex_none().text_size(s.ts(12)).text_color(s.r.sec).child(o.subtitle)))
      .child(div().flex_1());
    if (h.cycle === "dot") {
      bar = bar.child(h_flex().id("hd-cycle").px(4).h(24).gap(4).items_center().rounded(s.rad(6)).cursor_pointer().hover((x) => x.bg(s.r.rowHover))
        .child(connDot(s, h.connection)).when(h.errorCount > 0, (x) => x.child(bang(s))).tooltip(o.cycleTip ?? "").on_click((e, cx) => o.onCycle?.(e, cx)));
    } else if (h.cycle === "none" && h.connection && h.connection !== "signedOut") bar = bar.child(div().px(4).child(connDot(s, h.connection)));
  }
  for (const name of icons) {
    if (name === "back") continue;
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
    bar = bar.child(iconButton(s, `hd-${name}`, ICON[name], (e, cx) => o.onIcon(name, e, cx), { tooltip: TIPS[name], size: name === "plus" ? 15 : 14, badge: name === "filter" && h.filterCount ? h.filterCount : null }));
  }
  return bar;
}
