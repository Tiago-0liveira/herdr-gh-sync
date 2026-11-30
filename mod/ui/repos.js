// The first-run "Choose repos to sync" dialog (pane-design v4 "First run: Choose repos", #artboard-V4ChooseRepos).
// It draws view.js reposDialogView one to one; every choice goes out through `on` (no exec, run or notify here).
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, spinner, button, kicker, repoName, spaceChip, switchEl, pointsNote, richText, mono, well } from "./kit.js";
import { wellIn, raised } from "./win98.js";

/** The win98 title bar: navy, bold 11, no subtitle (the kit's window). */
const titleBar = (s, text) => h_flex().h(18).flex_none().px(3).items_center().bg(s.t.accent).text_color(s.t.accent_foreground).text_size(11 / s.zoom).font_bold().child(text);

/** A Project button in a row: h20, px7, radius 5, 1 px input, 11.5 medium, its digit in mono 11 sec; picked: solid bg + check 10. */
function projectButton(s, id, b, onClick) {
  if (s.win98) return raised(s, id, `${b.key} ${b.title}${b.picked ? " ✓" : ""}`, onClick, { h: 20 });
  return h_flex().id(id).h(20).px(7).gap(5).flex_none().items_center().rounded(s.rad(5)).border_1().cursor_pointer()
    .border_color(b.picked ? s.t.solid : s.r.inputBorder).bg(b.picked ? s.t.solid : s.r.secondaryBg)
    .text_size(s.ts(11.5)).font_medium().text_color(b.picked ? s.t.solid_foreground : s.r.text)
    .when(!b.picked, (x) => x.hover((y) => y.bg(s.r.rowHover)))
    .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
    .child(mono(s, div().text_size(s.ts(11)).text_color(b.picked ? s.t.solid_foreground : s.r.sec).child(b.key)))
    .child(b.title)
    .when(b.picked, (x) => x.child(icon(s, "check", 10, s.t.solid_foreground)));
}

/** Line 2: the Project (min_h 20, 12 muted, board 12). */
function projectLine(s, r, on) {
  const p = r.project, line = h_flex().min_h(20).gap(6).items_center().text_size(s.ts(12)).text_color(s.r.textMuted);
  if (p.kind === "asking") return line.child(spinner(s, s.r.textMuted, 11)).child(p.text);
  if (p.kind === "denied") return line.text_color(s.r.errorText).child(icon(s, "key", 12, s.r.errorText)).child(div().min_w(0).truncate().child(p.text));
  line.child(icon(s, "board", 12, s.r.textMuted));
  if (p.kind === "one") {
    return line.child(richText(s, `rd-p-${r.repo}`, [{ text: p.pre }, { text: p.name, strong: true }, { text: ` ${p.number}`, mono: true, tone: "sec" }], null, { line: "20px" }));
  }
  if (p.kind === "pick") {
    return line.flex_wrap().child(div().flex_none().child(p.pre))
      .children(p.buttons.map((b) => projectButton(s, `rd-pp-${r.repo}-${b.id}`, b, (_e, cx) => on.pickProject(r.repo, b.id, cx))))
      .child(div().flex_none().child(p.post));
  }
  return line.child(div().min_w(0).truncate().child(p.text));
}

/** A repo row: padding 9/12, gap 12, two lines: the switch; name + Space chips over the Project; the estimate column w88. */
function row(s, r, i, on) {
  const e = r.estimate;
  return h_flex().id(`rd-row-${i}`).w_full().min_h(61).px(12).py(9).gap(12).items_center()
    .when(i > 0, (x) => x.border_t_1().border_color(s.r.divider))
    .when(r.cursor, (x) => x.bg(s.win98 ? alpha(s.t.accent, 14) : s.t.hover))
    .child(switchEl(s, `rd-sw-${i}`, r.on, (_e, cx) => on.toggle(r.repo, cx), { disabled: r.disabled }))
    .child(v_flex().flex_1().min_w(0)
      .child(h_flex().h(20).gap(6).items_center().min_w(0).child(repoName(s, r, 13, "medium")).children(r.chips.map((c) => spaceChip(s, c))))
      .child(projectLine(s, r, on)))
    .child(v_flex().w(88).flex_none().items_end()
      .child(mono(s, div().text_size(s.ts(12)).text_color(e.muted ? s.r.textMuted : s.r.text).child(e.text)))
      .when(Boolean(e.sub), (x) => x.child(div().text_size(s.ts(10.5)).text_color(s.r.sec).child(e.sub))));
}

/** The missing-project-scope banner (§3 blocked banner) with "Add the scope". */
function scopeBanner(s, b, on) {
  const body = h_flex().w_full().px(10).py(7).gap(9).items_center().rounded(s.rad(8))
    .when(!s.win98, (x) => x.bg(alpha(s.t.blocked, 10)).border_1().border_color(alpha(s.t.blocked, 35)))
    .child(icon(s, "key", 14, s.r.errorText))
    .child(v_flex().flex_1().min_w(0).text_size(s.ts(12))
      .child(div().text_color(s.r.text).child(b.line1))
      .child(div().whitespace_normal().text_color(s.r.textMuted).child(b.line2)))
    .child(button(s, "rd-scope", b.button.text, (_e, cx) => on.runTerminal?.(b.button.argv, cx), { h: 24, icon: b.button.icon }));
  return s.win98 ? wellIn(s, body) : body;
}

/** The total line (12 muted; the figure mono 15 semibold) and its bar h6 against 5,000: low end accent, high end 45 %. */
function total(s, t) {
  const pct = (f) => `${Math.round(f * 1000) / 10}%`;
  const hi = s.win98 ? s.t.border : alpha(s.t.accent, 45);
  const track = div().relative().w_full().h(6).rounded(s.rad(3)).bg(s.win98 ? s.t.input : s.r.inputBorder).overflow_hidden()
    .child(div().absolute().top(0).left(0).h_full().rounded(s.rad(3)).bg(hi).w(pct(t.highFrac)).transition("width", { duration: 240, easing: "ease-out" }))
    .child(div().absolute().top(0).left(0).h_full().rounded(s.rad(3)).bg(s.t.accent).w(pct(t.lowFrac)).transition("width", { duration: 240, easing: "ease-out" }));
  return v_flex().w_full().gap(6)
    .child(h_flex().w_full().gap(6).items_baseline().text_size(s.ts(12)).text_color(s.r.textMuted)
      .child(div().flex_none().child(`${t.label} ·`))
      .child(mono(s, div().flex_none().text_size(s.ts(15)).font_semibold().text_color(s.r.text).child(t.figure)))
      .child(div().flex_none().child(t.unit))
      .child(div().flex_1())
      .child(div().flex_none().child(t.pct)))
    .child(s.win98 ? wellIn(s, track) : track);
}

/**
 * The dialog. vm: reposDialogView(); on: { toggle(repo, cx), pickProject(repo, id, cx), skip(cx), turnOn(cx), openSettings?(tab, cx),
 * runTerminal?(argv, cx), rescan?(cx) };
 * o: { handle (focus handle), onKey(e, cx) } — main.js maps keys with view.js reposDialogKey.
 */
export function reposDialog(s, vm, on, o = {}) {
  const head = s.win98 ? titleBar(s, vm.title)
    : v_flex().h(48).flex_none().px(18).justify_center().border_b(1).border_color(s.r.divider)
      .child(div().text_size(s.ts(15)).font_semibold().line_height("21px").text_color(s.r.text).child(vm.title))
      .child(div().text_size(s.ts(12)).text_color(s.r.sec).child(vm.subtitle));
  const rows = v_flex().w_full().children(vm.rows.map((r, i) => row(s, r, i, on)));
  const listBox = v_flex().id("rd-list").w_full().when(vm.listScrolls, (x) => x.h(5 * 61 + 2).overflow_y_scrollbar()).child(rows);
  const list = s.win98 ? wellIn(s, listBox) : listBox.rounded(s.rad(8)).border_1().border_color(s.r.divider).bg(s.t.background).overflow_hidden();
  const body = v_flex().id("rd-body").flex_1().min_h(0).px(18).py(16).gap(12).overflow_y_scrollbar()
    .child(div().text_size(s.ts(12.5)).line_height("18px").text_color(s.r.textMuted).whitespace_normal().child(vm.lead))
    .when(Boolean(vm.scopeBanner), (x) => x.child(scopeBanner(s, vm.scopeBanner, on)))
    .child(list)
    .when(Boolean(vm.cantSync), (x) => x.child(v_flex().w_full().gap(0)
      .child(div().pb(4).child(kicker(s, vm.cantSync.kicker)))
      .children(vm.cantSync.lines.map((l, i) => h_flex().id(`rd-cant-${i}`).min_h(22).gap(6).items_center().text_size(s.ts(12)).text_color(s.r.textMuted)
        .child(spaceChip(s, l.chip)).child(div().min_w(0).truncate().child(l.text))))))
    .child(pointsNote(s, "rd-note", vm.note, (tab, _e, cx) => (on.openSettings ?? on.openUsage)?.(tab, cx)))
    .child(total(s, vm.total));
  const foot = h_flex().h(56).flex_none().px(18).gap(8).items_center().border_t(1).border_color(s.r.divider)
    .child(v_flex().flex_1().min_w(0).text_size(s.ts(11.5)).line_height("15px").text_color(s.r.sec)
      .children(vm.hint.filter(Boolean).map((t) => div().truncate().child(t))))
    .when(!!vm.retry && !!on.rescan, (x) => x.child(button(s, "rd-rescan", "Try again", (_e, cx) => on.rescan(cx), { h: 32, kind: "plain" })))
    .children(vm.buttons.map((b) => button(s, b.id, b.text, (_e, cx) => (b.act === "turnOn" ? on.turnOn(cx) : on.skip(cx)), { h: 32, kind: b.kind, px: 14, disabled: !!b.disabled })));
  let root = v_flex().id("repos-dialog").size_full().bg(s.win98 ? s.t.surface : s.r.popoverBg).text_color(s.r.text)
    .child(head).child(body).child(foot);
  if (o.handle) root = root.track_focus(o.handle);
  if (o.onKey) root = root.on_key_down((e, cx) => o.onKey(e, cx));
  return root;
}


