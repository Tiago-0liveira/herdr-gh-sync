// Settings › GitHub usage (pane-design v4, #artboard-V4Usage): the hour card, the Repos card with "Sleep after", and
// Hubs today. It draws usage.js usageView() one to one; switches and the segmented control go out through `on`.
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, kicker, tone, mono, repoName, stateMark, switchEl, button, pill } from "./kit.js";
import { wellIn } from "./win98.js";

const pct = (f) => `${Math.round(Math.min(1, Math.max(0, f)) * 1000) / 10}%`;
const glide = (el) => el.transition("width", { duration: 240, easing: "ease-out" });
export const usageCard = (s, id) => v_flex().id(id).flex_none().w_full().px(14).py(12).gap(10).rounded(s.rad(10)).border_1().border_color(s.r.divider);

/** Usage colours (design "Words and tokens"): hubs accent, everything else muted 55 %, the track input, pause/too fast working.
 *  win98: navy fill on a white well, everything else in border grey, the tick and too-fast part in ansi3. */
function colors(s) {
  return s.win98
    ? { hubs: s.t.accent, else: s.t.border, track: s.t.input, warn: s.t.ansi3, marker: s.t.foreground }
    : { hubs: s.t.accent, else: alpha(s.t.muted, 55), track: s.r.inputBorder, warn: s.t.working, marker: s.t.foreground };
}

/** A bar h8 radius 4 on the track, 0 to 5,000: parts [{ frac, color }] side by side; o.tick (pause line), o.marker (keep),
 *  o.over: the fill past the marker in working (too fast). */
function bar(s, parts, o = {}) {
  const c = colors(s);
  let x = 0;
  const fills = parts.map((p, i) => { const el = glide(div().id(`${o.id}-f${i}`).absolute().top(0).h_full().left(pct(x)).w(pct(p.frac)).bg(p.color)); x += p.frac; return el; });
  let track = div().id(o.id).relative().w_full().h(8).rounded(s.rad(4)).bg(c.track).children(fills);
  if (o.over && x > o.marker) track = track.child(glide(div().absolute().top(0).h_full().left(pct(o.marker)).w(pct(x - o.marker)).bg(c.warn)));
  track = track.overflow_hidden();
  const wrap = div().relative().w_full().child(s.win98 ? wellIn(s, track) : track);
  return wrap
    .when(o.tick != null, (w) => w.child(div().absolute().top(-3).left(pct(o.tick)).w(1).h(14).bg(c.warn)))
    .when(o.marker != null, (w) => w.child(div().absolute().top(-4).left(pct(o.marker)).ml(-1).w(2).h(16).bg(c.marker)));
}

const swatch = (s, color) => div().size(8).flex_none().rounded(s.rad(2)).bg(color);

/** Card 1: GitHub points this hour (the whole account). h: usageView().hour */
export function hourCard(s, h) {
  const c = colors(s);
  const head = h_flex().w_full().gap(8).items_center()
    .child(div().flex_1().child(kicker(s, "GitHub points this hour")))
    .when(Boolean(h.pill), (x) => x.child(pill(s, h.pill, alpha(s.t.working, 16), s.r.workingText)))
    .when(Boolean(h.login), (x) => x.child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(h.login)));
  let card = usageCard(s, "us-hour").child(head);
  if (h.noReading) {
    return card.child(h_flex().w_full().gap(8).items_start()
      .child(div().pt(2).child(icon(s, "moon", 12, s.r.textMuted)))
      .child(v_flex().flex_1().min_w(0).gap(4).text_size(s.ts(12)).line_height("17px").text_color(s.r.textMuted)
        .children(h.lines.map((l) => div().whitespace_normal().child(l)))));
  }
  const legendColor = { hubs: c.hubs, else: c.else, left: c.track };
  card = card
    .child(h_flex().w_full().gap(10).items_center()
      .child(mono(s, div().flex_none().text_size(s.ts(26)).font_semibold().line_height("30px").text_color(tone(s, h.figureTone)).child(h.figure)))
      .child(v_flex().min_w(0).text_size(s.ts(12)).line_height("16px").text_color(s.r.textMuted).children(h.figureLines.map((l) => div().truncate().child(l)))))
    .child(bar(s, [{ frac: h.bar.hubs, color: c.hubs }, { frac: h.bar.else, color: c.else }], { id: "us-hour-bar", tick: h.bar.tick }))
    .child(h_flex().w_full().flex_wrap().gap(10).text_size(s.ts(11)).text_color(s.r.textMuted).children(h.legend.map((l) => h_flex().id(`us-lg-${l.kind}`).flex_none().gap(4).items_center()
      .child(swatch(s, legendColor[l.kind])).child(l.label).child(mono(s, div().text_size(s.ts(11)).font_medium().text_color(s.r.text).child(l.value))))));
  if (h.showPace) {
    const keepLine = h_flex().relative().w_full().h(16).text_size(s.ts(11)).text_color(s.r.textMuted);
    const keepText = h_flex().flex_none().gap(0).items_center().child(h.keepText.pre)
      .child(mono(s, div().font_medium().text_color(s.r.text).child(h.keepText.num))).child(h.keepText.post);
    card = card
      .child(div().w_full().h(1).bg(s.r.divider))
      .child(h_flex().w_full().gap(6).items_center()
        .child(div().flex_1().text_size(s.ts(12)).font_medium().text_color(s.r.text).child("Pace"))
        .child(mono(s, div().flex_none().text_size(s.ts(13)).font_medium().text_color(tone(s, h.paceTone)).child(h.paceText)))
        .child(div().flex_none().text_size(s.ts(12)).text_color(s.r.textMuted).child("points an hour now")))
      .child(bar(s, [{ frac: h.paceBar.hubs, color: c.hubs }, { frac: h.paceBar.else, color: c.else }], { id: "us-pace-bar", marker: h.keepFrac, over: h.tooFast }))
      .child(h.keepAtEnd ? keepLine.justify_end().child(keepText) : keepLine.child(div().absolute().top(0).left(pct(h.keepFrac)).child(keepText)));
  }
  return card
    .child(h_flex().w_full().gap(8).items_start()
      .child(div().pt(2).child(icon(s, h.sentence.icon, 12, tone(s, h.sentence.iconTone))))
      .child(div().flex_1().min_w(0).whitespace_normal().text_size(s.ts(12)).line_height("17px").text_color(tone(s, h.sentence.tone)).child(h.sentence.text)))
    .when(Boolean(h.footnote), (x) => x.child(div().w_full().whitespace_normal().text_size(s.ts(11)).line_height("16px").text_color(s.r.textMuted).child(h.footnote)));
}

/** The local tag's shape, saying "this Space". */
const thisSpace = (s) => div().flex_none().px(5).h(16).rounded(s.rad(4)).text_size(s.ts(10.5)).font_semibold().flex().items_center()
  .bg(s.win98 ? s.t.input : s.r.rowHover).when(s.win98, (x) => x.border_1().border_color(s.r.divider)).text_color(s.r.textMuted).child("this Space");

const W = [56, 44, 44];
const cellEl = (s, text, i, o = {}) => mono(s, div().w(W[i]).flex_none().text_right().text_size(s.ts(11.5)).when(!!o.bold, (x) => x.font_semibold())
  .text_color(text === "0" || text === "–" ? s.t.dim : s.r.text).child(text));

/** 10 min · 20 min · 30 min · 1 h · Never (h22, px6, 11.5). */
function segmented(s, options, onPick) {
  return h_flex().flex_none().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).overflow_hidden().children(options.map((op) => div().id(`us-sleep-${op.value}`)
    .h(22).px(6).flex().items_center().text_size(s.ts(11.5)).cursor_pointer()
    .when(op.on, (x) => x.bg(s.t.hover).text_color(s.r.text).font_medium())
    .when(!op.on, (x) => x.text_color(s.r.textMuted).hover((y) => y.text_color(s.r.text)))
    .on_click((_e, cx) => { cx.stop_propagation(); onPick(op.value, cx); })
    .child(op.text)));
}

/** Card 2: Repos, the totals, Sleep after and the "Not listed" line. u: usageView(); on: { toggleRepo(repo, on, cx), sleepAfter(min, cx), runTerminal(argv, cx) } */
export function reposCard(s, u, on = {}) {
  const r = u.repos, c = colors(s);
  const row = (x, i) => v_flex().id(`us-row-${i}`).w_full().py(8).gap(2).border_t_1().border_color(s.r.divider)
    .child(h_flex().h(20).gap(8).items_center()
      .child(stateMark(s, x.mark)).child(repoName(s, splitRepo(x.repo), 13, "medium"))
      .when(x.shown, (y) => y.child(thisSpace(s)))
      .child(div().flex_1())
      .child(switchEl(s, `us-sw-${i}`, x.on, (_e, cx) => on.toggleRepo?.(x.repo, !x.on, cx))))
    .child(h_flex().min_h(16).pl(20).gap(6).items_center().flex_wrap().text_size(s.ts(11.5))
      .children(x.line2.map((p, j) => div().id(`us-row-${i}-${j}`).min_w(0).whitespace_normal().text_color(tone(s, p.tone)).child(p.text))))
    .when(x.addScope, (y) => y.child(h_flex().pl(20).pt(2).child(button(s, `us-scope-${i}`, "Add the scope", (_e, cx) => on.runTerminal?.(["gh", "auth", "refresh", "-s", "project"], cx), { h: 24, icon: "square-terminal" }))))
    .child(h_flex().h(16).pl(20).gap(0).items_center()
      .child(div().flex_1().min_w(0).pr(8).child(div().relative().w_full().h(4).rounded(s.rad(2)).bg(c.track).overflow_hidden()
        .child(glide(div().h_full().rounded(s.rad(2)).bg(c.hubs).w(pct(x.share))))))
      .children(x.cells.map((t, k) => cellEl(s, t, k))));
  return usageCard(s, "us-repos").gap(0)
    .child(h_flex().w_full().pb(6).gap(8).items_center().child(div().flex_1().child(kicker(s, "Repos"))).child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(r.kicker)))
    .child(h_flex().w_full().h(18).items_center().text_size(s.ts(10.5)).text_color(s.r.sec)
      .child(div().flex_1().child("points")).children(r.columns.map((t, k) => div().w(W[k]).flex_none().text_right().child(t))))
    .children(r.rows.map(row))
    .child(h_flex().w_full().h(28).items_center().border_t_1().border_color(s.r.divider)
      .child(div().flex_1().text_size(s.ts(11.5)).font_semibold().text_color(s.r.text).child("All hubs"))
      .child(cellEl(s, r.totals[0], 0, { bold: true })).child(cellEl(s, r.totals[1], 1, { bold: true })).child(div().w(W[2]).flex_none()))
    .child(v_flex().w_full().pt(8).gap(6).border_t_1().border_color(s.r.divider)
      .child(h_flex().w_full().h(28).gap(8).items_center()
        .child(div().flex_1().text_size(s.ts(12)).text_color(s.r.text).child(u.sleep.label))
        .child(segmented(s, u.sleep.options, (v, cx) => on.sleepAfter?.(v, cx))))
      .children(u.sleep.lines.map((l) => div().w_full().whitespace_normal().text_size(s.ts(11)).line_height("16px").text_color(s.r.textMuted).child(l)))
      .when(Boolean(u.notListed), (x) => x.child(div().w_full().whitespace_normal().text_size(s.ts(11)).line_height("16px").text_color(s.r.sec).child(u.notListed))));
}

const splitRepo = (repo) => { const i = String(repo).indexOf("/"); return i < 0 ? { owner: "", name: repo } : { owner: repo.slice(0, i + 1), name: repo.slice(i + 1) }; };

/** Card 3: Hubs today (hubs only). t: usageView().today */
export function todayCard(s, t) {
  const c = colors(s);
  const barEl = (b, i) => {
    const el = div().id(`us-day-${i}`).flex_1().min_w(0).h(b.h).rounded(s.rad(2)).transition("height", { duration: 240, easing: "ease-out" });
    if (b.kind === "future") return el.border_1().border_color(c.track);
    return el.bg(b.kind === "now" ? c.hubs : b.kind === "past" ? c.else : c.track);
  };
  return usageCard(s, "us-today")
    .child(h_flex().w_full().gap(8).items_center().child(div().flex_1().child(kicker(s, "Hubs today"))).child(div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child("since 00:00")))
    .child(h_flex().w_full().gap(10).items_center()
      .child(mono(s, div().flex_none().text_size(s.ts(26)).font_semibold().line_height("30px").text_color(s.r.text).child(t.figure)))
      .child(v_flex().min_w(0).text_size(s.ts(12)).line_height("16px").text_color(s.r.textMuted).children(t.lines.map((l) => div().truncate().child(l)))))
    .child(h_flex().id("us-day").w_full().h(44).gap(3).items_end().children(t.bars.map(barEl)))
    .child(mono(s, h_flex().w_full().justify_between().text_size(s.ts(10.5)).text_color(s.r.sec).children(t.axis.map((a) => div().child(a)))))
    .child(div().w_full().whitespace_normal().text_size(s.ts(11)).line_height("16px").text_color(s.r.textMuted).child(t.caption));
}

/** The whole GitHub usage tab. u: usageView(); on as reposCard's. */
export function usageTab(s, u, on = {}) {
  return v_flex().w_full().gap(10).child(hourCard(s, u.hour)).child(reposCard(s, u, on)).child(todayCard(s, u.today));
}
