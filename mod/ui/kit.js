// Small shared elements: icons, icon buttons, chips, pills, kickers, buttons, dots, avatars.
// `s` is the style context from style(): theme tokens, roles, win98 switches.
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, layout, theme } from "herdr";
import { alpha, isWin98, roles, statusColor, agentStateColor } from "../lib/tokens.js";
import { wellIn, raised } from "./win98.js";

const OWN = new Set(["filter", "git-pull-request", "link", "ban", "more", "key", "unplug", "corner-down-right", "pause-circle", "issues", "board", "table", "circle-slash", "arrow-up-down", "arrow-up", "arrow-down", "grip", "play",
  "external-link", "git-pull-request-draft", "git-pull-request-closed", "git-merge", "user", "user-check", "user-x", "circle-x", "square-terminal", "eye", "archive",
  "message-circle-question", "shield-alert", "corner-down-left", "reply", "moon", "gauge", "power"]);
export const iconPath = (name) => (OWN.has(name) ? `mods/herdr-gh-sync/icons/${name}.svg` : name === "agent" ? "icons/agent.svg" : `mods/workspace-chrome/${name}.svg`);

/** over: { win98 } forces the win98 look (the check's gallery draws it in any theme). */
export function style(over = {}) {
  const t = theme(), st = settings() ?? {};
  const themeName = typeof st.theme === "string" ? st.theme : layout()?.theme;
  const win98 = over.win98 ?? isWin98({ layoutName: layout()?.theme === "win98" ? "win98" : null, themeName: typeof themeName === "string" ? themeName : null });
  const zoom = Number(st.zoom) || 1;
  return {
    t, r: roles(t, win98), win98, zoom,
    mono: win98 ? null : (st.font_family ?? "JetBrains Mono"),
    rad: (n) => (win98 ? 0 : n),
    ts: (n) => (win98 ? 11 / zoom : n),
    alpha, statusColor: (c) => statusColor(t, c), agentColor: (st2) => agentStateColor(t, st2),
  };
}

export const icon = (s, name, size = 14, color) => svg(iconPath(name)).size(size).flex_none().text_color(color ?? s.r.textMuted);

export function spinner(s, color, size = 12) {
  return svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(color ?? s.r.textMuted).spin(900);
}

/** 24×24 icon button: muted, hover fills. */
export function iconButton(s, id, name, onClick, o = {}) {
  let b = div().id(id).size(24).flex().flex_none().items_center().justify_center().rounded(s.rad(6)).cursor_pointer()
    .text_color(s.r.textMuted).hover((x) => x.bg(s.r.rowHover).text_color(s.r.text))
    .child(svg(iconPath(name)).size(o.size ?? 14))
    .on_click((e, cx) => { cx.stop_propagation(); onClick?.(e, cx); });
  if (o.tooltip) b = b.tooltip(o.tooltip);
  if (o.badge) b = b.relative().child(div().absolute().top(1).right(0).min_w(12).h(12).px(2).rounded(6).bg(s.t.accent).text_color(s.t.accent_foreground).text_size(9).font_bold().flex().items_center().justify_center().child(String(o.badge)));
  return b;
}

/** The ▶ Start with agent button on a hovered or selected Ready row or card. Its click never opens the issue. */
export function startButton(s, id, onClick, px = 20) {
  return div().id(id).size(px).flex().flex_none().items_center().justify_center().rounded(s.rad(5)).cursor_pointer()
    .text_color(s.t.working).hover((x) => x.bg(s.r.rowHover)).tooltip("Start with agent")
    .child(svg(iconPath("play")).size(px <= 16 ? 11 : 12))
    .on_click((e, cx) => { cx.stop_propagation(); onClick?.(e, cx); });
}

export const kicker = (s, text) => div().text_size(s.ts(11.5)).font_medium().text_color(s.r.sec).child(text);
export const dot = (color, size = 8) => div().size(size).flex_none().rounded(size).bg(color);
export const sep = (s) => div().text_color(s.r.sec).child("·");

/** The status dot + label. */
export const statusDot = (s, ghColor, size = 8) => dot(s.statusColor(ghColor), size);

/** Pills and badges: h18 radius 5, 10.5 semibold. */
export const pill = (s, text, bg, fg) => div().flex_none().px(6).h(18).rounded(s.rad(5)).bg(bg).text_size(s.ts(10.5)).font_semibold().text_color(fg).flex().items_center().child(text);

/** The local tag (pane-design v3 "Words and tokens"): h16, px5, radius 4, 10.5 semibold, hover bg, muted text.
 *  It marks what exists only in the hub: the Needs you and Archive headers, local notes. */
export const localTag = (s) => div().flex_none().px(5).h(16).rounded(s.rad(4)).text_size(s.ts(10.5)).font_semibold().flex().items_center()
  .bg(s.win98 ? s.t.input : s.r.rowHover).when(s.win98, (x) => x.border_1().border_color(s.r.divider)).text_color(s.r.textMuted).child("local");

/** A column or section mark: Needs you's blocked dot (hollow at 0), Archive's icon, else the Status dot. */
export function columnMark(s, v) {
  if (v.mark === "needsYou") return v.hollow ? div().size(8).flex_none().rounded(8).border(1.5).border_color(s.t.dim) : dot(s.r.errorText, 8);
  if (v.mark === "archive") return icon(s, "archive", 12, s.r.sec);
  return statusDot(s, v.color);
}

/** The Needs you kind pill ("Question · 4m", "Permission", "Agent gone"): blocked tint while live, quiet when not. */
export function kindPill(s, needs, id) {
  const el = needs.live ? pill(s, needs.pill, alpha(s.t.blocked, 15), s.r.errorText) : pill(s, needs.pill, s.r.rowHover, s.r.textMuted);
  return needs.tip && id ? el.id(id).tooltip(needs.tip) : el;
}

/** The closed glyph before the id on Done and Archive cards and rows. */
export const closedGlyph = (s) => icon(s, "circle-check", 12, s.t.ansi5);

/** The 14×14 "!" pill (the agents mod's compact Needs you). */
export const bang = (s) => div().size(14).flex_none().rounded(s.rad(4)).bg(alpha(s.t.blocked, 16)).text_size(s.ts(10.5)).font_bold().text_color(s.r.errorText).flex().items_center().justify_center().child("!");

/** Label tag: 11 muted, 1 px border, radius 4. */
export const tag = (s, text, h = 16) => div().flex_none().px(5).h(h).rounded(s.rad(4)).border_1().border_color(s.r.divider).text_size(s.ts(11)).text_color(s.r.textMuted).flex().items_center().child(text);

export function idText(s, text, color) {
  let el = div().flex_none().text_size(s.ts(11)).text_color(color ?? s.r.sec).child(text);
  return s.mono ? el.font_family(s.mono) : el;
}

/** Worker chip: h16 px5 radius 4, working tint, a dot in the live agent's color. */
export function workerChip(s, id, part, tooltip) {
  const color = s.agentColor(part.state);
  let el = h_flex().id(id).flex_none().min_w(0).h(16).px(5).gap(4).rounded(s.rad(4)).bg(alpha(s.t.working, 16)).items_center()
    .child(dot(color, 5)).child(div().min_w(0).truncate().text_size(s.ts(11)).text_color(s.r.text).child(part.text));
  return tooltip ? el.tooltip(tooltip) : el;
}

export function progress(s, part, w = 22) {
  return h_flex().flex_none().gap(4).items_center()
    .child(div().w(w).h(3).rounded(2).bg(s.r.inputBorder).child(div().h_full().rounded(2).bg(s.r.textMuted).w(Math.round(w * part.done / Math.max(1, part.total))).transition("width", { duration: 240 })))
    .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(part.text));
}

/** The Needs you ring: an absolute overlay (so the row's own content doesn't fade) with a 1.5 px blocked border, pulsing 1 → 0.25 → 1. */
export function pulse(s, radius = 8) {
  return div().absolute().top(0).left(0).size_full().rounded(s.rad(radius)).border(1.5).border_color(s.t.blocked).loop("opacity", { from: 1, to: 0.25, period: 1200 });
}

const SEG = { on: (s) => s.t.working, blk: (s) => s.t.blocked, dim: (s) => s.t.dim };
/** One segment per step: "on" working, "blk" blocked, "dim" no live agent, "" the track. Gaps 1 px, radius 1. */
export function segments(s, segs, h, o = {}) {
  const w = o.width ? Math.max(1, Math.floor((o.width - (segs.length - 1)) / Math.max(1, segs.length))) : null;
  const row = h_flex().h(h).gap(1).items_center().when(Boolean(o.width), (x) => x.w(o.width).flex_none());
  const cell = (v) => (w ? div().w(w).flex_none() : div().flex_1().min_w(0)).h(h).rounded(s.rad(1)).bg((SEG[v] ?? (() => s.t.input))(s));
  return row.children(segs.map(cell));
}

/** Review chip: h16 px5 radius 4, hover fill with a 1 px border; reviewer then its state in color. */
export function reviewChip(s, chip, onClick, id) {
  const color = chip.state === "reviewing" ? s.t.working : chip.state === "done" ? s.t.ansi2 : chip.state === "failed" ? s.t.blocked : s.r.sec;
  let el = h_flex().id(id ?? `rc-${chip.name}`).flex_none().h(16).px(5).gap(4).items_center().rounded(s.rad(4)).bg(s.t.hover).border_1().border_color(s.t.border).text_size(s.ts(11))
    .child(div().text_color(s.r.text).child(chip.reviewer)).child(div().text_color(color).child(chip.text));
  if (onClick) el = el.cursor_pointer().on_click((e, cx) => { cx.stop_propagation(); onClick(chip, e, cx); });
  return el;
}

export function avatar(s, initials, size = 16) {
  if (!initials) return div().size(size).flex_none().rounded(size).border_1().border_dashed().border_color(s.r.inputBorder);
  return div().size(size).flex_none().rounded(size).bg(s.r.avatarBg).text_color(s.r.avatarFg).text_size(s.ts(size >= 20 ? 8.5 : 8)).font_bold().flex().items_center().justify_center().child(initials);
}

/** A view-model tone name → a colour: roles for muted/sec/text, theme tokens otherwise (win98: ansi1 / ansi3 for blocked / working text). */
export function tone(s, name) {
  if (name === "muted") return s.r.textMuted;
  if (name === "sec") return s.r.sec;
  if (name === "text" || name === "foreground") return s.r.text;
  if (s.win98 && name === "blocked") return s.t.ansi1;
  if (s.win98 && name === "working") return s.t.ansi3;
  return s.t[name] ?? s.r.textMuted;
}

/** A program's icon from Herdr's program table (a one-colour glyph or a picture); Herdr's agent glyph when it has none. */
export function programIcon(s, program, size = 14) {
  if (program?.icon && !program.tint) return image(program.icon).w(size).h(size).flex_none();
  return svg(program?.icon ?? "icons/agent.svg").size(size).flex_none().text_color(s.r.text);
}

/** One agent: its program icon in an 18×18 slot (radius 5) with a 6 px status dot at the bottom right, ringed in the row surface
 *  (spec 2026-11-23 §4): needs you solid blocked on a blocked tint, working solid, idle a hollow ring, finished no dot at 45 %. */
export function agentIcon(s, program, status, size = 14, o = {}) {
  const slot = size + 4, surface = o.surface ?? s.t.background;
  let el = div().relative().size(slot).flex_none().rounded(s.rad(5)).flex().items_center().justify_center()
    .when(status === "blocked", (x) => x.bg(alpha(s.t.blocked, 22)))
    .child(programIcon(s, program, size));
  if (status === "finished") return el.opacity(0.45);
  const ring = div().absolute().right(-2).bottom(-2).size(9).rounded(5).bg(surface).flex().items_center().justify_center();
  const core = status === "idle" ? div().size(6).rounded(3).border(1.5).border_color(s.r.textMuted) : div().size(6).rounded(3).bg(status === "blocked" ? s.t.blocked : s.t.working);
  return el.child(ring.child(core));
}

/** The collapsed agent stack on panel rows and cards: h16, radius 5, hover fill, the lead's icon (12 in a 16 slot), one dot for
 *  the most urgent status, and the count when there is more than one. A click opens the Agents popup (never the issue). */
export function agentStackEl(s, id, stack, o = {}) {
  const urgent = stack.urgent;
  const fill = urgent === "blocked" ? alpha(s.t.blocked, 18) : s.t.hover;
  const ic = stack.icons[0] ?? { program: null, status: urgent };
  let el = h_flex().id(id).flex_none().h(16).pl(1).pr(5).gap(3).items_center().rounded(s.rad(5)).bg(fill).cursor_pointer()
    .hover((x) => x.bg(urgent === "blocked" ? alpha(s.t.blocked, 26) : s.r.rowHover))
    .child(agentIcon(s, ic.program, urgent, 12, { surface: fill }))
    .when(stack.count != null, (x) => x.child((s.mono ? div().font_family(s.mono) : div()).text_size(s.ts(11)).text_color(s.r.text).child(String(stack.count))));
  if (o.tip) el = el.tooltip(o.tip);
  if (o.onClick) el = el.on_click((e, cx) => { cx.stop_propagation(); o.onClick(e, cx); });
  return el;
}

/** The 20×20 open-in-browser button (external-link 12, muted; hover fill and foreground). Its click never opens the row. */
export function openButton(s, id, tip, onClick) {
  return div().id(id).size(20).flex().flex_none().items_center().justify_center().rounded(s.rad(5)).cursor_pointer()
    .text_color(s.r.textMuted).hover((x) => x.bg(s.r.rowHover).text_color(s.r.text)).tooltip(tip)
    .child(svg(iconPath("external-link")).size(12))
    .on_click((e, cx) => { cx.stop_propagation(); onClick?.(e, cx); });
}

/** Buttons: primary (one per view), secondary, plain. h24 in the pane, h32 in dialogs. */
export function button(s, id, text, onClick, o = {}) {
  const h = o.h ?? 24, kind = o.kind ?? "secondary", disabled = !!o.disabled;
  if (s.win98) return raised(s, id, text, disabled ? null : onClick, { h, primary: kind === "primary", disabled });
  let b = div().id(id).h(h).px(o.px ?? 10).flex().flex_none().items_center().justify_center().gap(6).rounded(s.rad(6)).text_size(s.ts(12));
  if (kind === "primary") b = disabled ? b.bg(s.t.raised).text_color(s.t.dim) : b.bg(s.r.primaryBg).text_color(s.r.primaryFg).cursor_pointer();
  else if (kind === "secondary") b = b.bg(s.r.secondaryBg).border_1().border_color(s.r.inputBorder).text_color(disabled ? s.t.dim : s.r.text).when(!disabled, (x) => x.cursor_pointer().hover((y) => y.bg(s.r.rowHover)));
  else b = b.text_color(s.r.textMuted).when(!disabled, (x) => x.cursor_pointer().hover((y) => y.bg(s.r.rowHover).text_color(s.r.text)));
  if (o.icon) b = b.child(svg(iconPath(o.icon)).size(13));
  b = b.child(text);
  if (o.tooltip) b = b.tooltip(o.tooltip);
  return disabled ? b : b.on_click((e, cx) => { cx.stop_propagation(); onClick?.(e, cx); });
}

/** A list area: none normally, the white sunken well in win98. */
export function well(s, el) {
  return s.win98 ? wellIn(s, el) : el;
}

export { div, svg, h_flex, v_flex };

// ------------------------------------------------------------------ v4 parts (pane-design v4 "Words and tokens")

const monoEl = (s, el) => (s.mono ? el.font_family(s.mono) : el);
export { monoEl as mono };

/** `owner/name`: the owner and the slash in sec regular, the name in the row's own weight; one truncate on the whole.
 *  t: view.js repoTitle() or a plain string. */
export function repoName(s, t, size = 13, weight = "medium") {
  const el = div().min_w(0).flex_shrink_1().truncate().text_size(s.ts(size)).text_color(s.r.text);
  if (!t || typeof t === "string") return (weight === "semibold" ? el.font_semibold() : el.font_medium()).child(t ?? "");
  const name = div().flex_none().text_color(s.r.text).child(t.name);
  return h_flex().min_w(0).flex_shrink_1().overflow_hidden().items_baseline().text_size(s.ts(size))
    .child(div().flex_none().text_color(s.r.sec).child(t.owner))
    .child(weight === "semibold" ? name.font_semibold() : weight === "regular" ? name : name.font_medium());
}

/** A Space chip: h16, px5, radius 4, 11, hover bg, muted text (win98: a square white well with a 1 px border). */
export const spaceChip = (s, name) => div().flex_none().h(16).px(5).rounded(s.rad(4)).text_size(s.ts(11)).flex().items_center()
  .bg(s.win98 ? s.t.input : s.t.hover).when(s.win98, (x) => x.border_1().border_color(s.t.border)).text_color(s.r.textMuted).child(name);

/** The state mark in a 12 px box: live dot, asleep moon, starting/waking spinner, stopped square, off ring, error "!". */
export function stateMark(s, state) {
  const box = div().size(12).flex_none().flex().items_center().justify_center();
  switch (state) {
    case "live": return box.child(dot(s.t.ansi2, 6));
    case "asleep": return box.child(icon(s, "moon", 12, s.r.textMuted));
    case "starting": case "waking": return box.child(spinner(s, s.r.textMuted, 11));
    case "paused": return box.child(dot(s.r.workingText, 6));
    case "stopped": return box.child(div().size(7).rounded(s.rad(2)).border(1.5).border_color(s.win98 ? s.r.textMuted : s.t.dim));
    case "error": return box.child(bang(s).size(12));
    default: return box.child(div().size(8).rounded(8).border(1.5).border_color(s.win98 ? s.r.textMuted : s.t.dim));
  }
}

/** §8's 28×16 switch (`input` off, `solid` on, a 12 px knob sliding); win98: a 13 px sunken check box with a black check. */
export function switchEl(s, id, on, onClick, o = {}) {
  const disabled = !!o.disabled;
  let el;
  if (s.win98) {
    el = div().id(id).flex_none().size(13).child(wellIn(s, div().size_full().flex().items_center().justify_center()
      .when(on, (x) => x.child(icon(s, "check", 9, s.t.ring)))));
  } else {
    el = div().id(id).relative().flex_none().w(28).h(16).rounded(s.rad(8)).bg(on ? s.t.solid : s.r.inputBorder)
      .child(div().absolute().top(2).left(on ? 14 : 2).size(12).rounded(s.rad(6)).bg(on ? s.t.solid_foreground : s.t.background).transition("left", { duration: 120 }));
  }
  if (disabled) return el.opacity(0.4);
  return el.cursor_pointer().on_click((e, cx) => { cx.stop_propagation(); onClick?.(e, cx); });
}

/**
 * Mixed text that wraps: one element per word (each carrying its following space as a no-break space, as markdown.js
 * flows), so strong words and links share lines. parts: [{ text, strong?, link?, tone?, mono? }]; onLink(link, e, cx).
 */
export function richText(s, id, parts, onLink, o = {}) {
  let n = 0;
  return h_flex().min_w(0).flex_wrap().text_size(s.ts(o.size ?? 12)).line_height(o.line ?? "17px").text_color(o.color ?? s.r.textMuted)
    .when(o.grow !== false, (x) => x.flex_1())
    .children(parts.flatMap((p) => [...String(p.text).matchAll(/\s*\S+\s*|\s+/g)].map((m) => {
      const t = m[0], core = t.trim();
      const text = core ? (/^\s/.test(t) ? "\u00a0" : "") + core + (/\S\s+$/.test(t) ? "\u00a0" : "") : "\u00a0";
      let w = div().id(`${id}-${n++}`).flex_none().child(text);
      if (p.strong) w = w.font_medium().text_color(s.r.text);
      if (p.tone) w = w.text_color(tone(s, p.tone));
      if (p.mono) w = monoEl(s, w.text_size(s.ts(11)));
      if (p.link) w = w.text_color(s.t.accent).cursor_pointer().hover((x) => x.underline()).on_click((e, cx) => { cx.stop_propagation(); onLink?.(p.link, e, cx); });
      return w;
    })));
}

/** The points note: hover bg, radius 8, padding 9/11, gap 9: gauge 14 muted, then 12 muted text with "GitHub points" in
 *  foreground medium and the link in accent (win98: a white well). parts: view.js note parts; onLink(tab, e, cx). */
export function pointsNote(s, id, parts, onLink) {
  const body = h_flex().id(id).w_full().px(11).py(9).gap(9).items_start().rounded(s.rad(8)).when(!s.win98, (x) => x.bg(s.t.hover))
    .child(div().pt(1).flex_none().child(icon(s, "gauge", 14, s.r.textMuted))).child(richText(s, `${id}-t`, parts, onLink));
  return s.win98 ? wellIn(s, body) : body;
}
