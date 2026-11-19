// Centered empty and error states (pane-design.md §8): icon 22 dim, heading 13 semibold, 12 muted, h32 buttons.
import { div, h_flex, v_flex, icon, button } from "./kit.js";

export function stateBlock(s, { icon: name, iconColor, heading, text, buttons = [] }) {
  return v_flex().id("state").flex_1().min_h(0).px(28).gap(8).items_center().justify_center()
    .child(icon(s, name, 22, iconColor ?? s.t.dim))
    .child(div().text_size(s.ts(13)).font_semibold().text_color(s.r.text).child(heading))
    .when(Boolean(text), (x) => x.child(div().text_size(s.ts(12)).text_color(s.r.textMuted).text_center().whitespace_normal().child(text)))
    .when(buttons.length > 0, (x) => x.child(h_flex().pt(4).gap(8).children(buttons.map((b) => button(s, b.id, b.text, b.onClick, { h: 32, kind: b.kind, icon: b.icon })))));
}

/** Skeleton rows on the first load. */
export function skeleton(s) {
  return v_flex().id("skeleton").flex_1().px(16).pt(12).gap(14).loop("opacity", { from: 0.5, to: 1, period: 1200 })
    .children([0, 1, 2, 3, 4, 5, 6].map((i) => v_flex().gap(6)
      .child(div().h(10).rounded(s.rad(4)).bg(s.r.rowHover).w(i % 2 ? 180 : 240))
      .child(div().h(8).rounded(s.rad(4)).bg(s.r.rowHover).w(i % 3 ? 120 : 90))));
}

export const signedOut = (s, onLogin) => stateBlock(s, { icon: "key", heading: "Not signed in to the hub", text: "Run hgs login with the hub's URL and your token. The pane picks it up within 10 seconds.", buttons: [{ id: "st-login", text: "Run hgs login", kind: "primary", icon: "terminal", onClick: onLogin }] });
export const refused = (s, onLogin) => stateBlock(s, { icon: "key", iconColor: s.r.errorText, heading: "The hub refused this token", text: "It may have been revoked. Sign in again with a new token.", buttons: [{ id: "st-relogin", text: "Run hgs login", kind: "primary", icon: "terminal", onClick: onLogin }] });
export const unreachable = (s, retry) => stateBlock(s, { icon: "unplug", iconColor: s.r.errorText, heading: "Can't reach the hub", text: retry });
export const emptySearch = (s, q, onClearSearch, onClearFilters) => stateBlock(s, { icon: "search", heading: q ? `No issues match “${q}”` : "No issues match these filters", buttons: [
  ...(q ? [{ id: "st-clear-q", text: "Clear search", onClick: onClearSearch }] : []),
  { id: "st-clear-f", text: "Clear filters", onClick: onClearFilters },
] });
