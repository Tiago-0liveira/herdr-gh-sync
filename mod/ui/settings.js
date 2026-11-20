// The in-pane settings view, v2 (pane-design.md §8 "Settings view (v2)"): it draws settingsModel's data.
import { Input, Textarea } from "gpui-base";
import { div, h_flex, v_flex, kicker, button, icon, dot } from "./kit.js";

const toneColor = (s, tone) => (tone === "ok" ? s.t.ansi2 : tone === "working" ? s.r.workingText : tone === "blocked" ? s.r.errorText : s.r.sec);
const mono = (s, el) => (s.mono ? el.font_family(s.mono) : el);

const card = (s, id) => v_flex().id(id).flex_none().px(14).py(12).gap(10).rounded(s.rad(10)).border_1().border_color(s.r.divider);

/** h20 status pill: optional dot + text in the tone color on its 16 % tint. */
function tonePill(s, text, tone, withDot) {
  const c = toneColor(s, tone);
  return h_flex().flex_none().h(20).px(8).gap(5).items_center().rounded(s.rad(10)).bg(s.alpha(c, 16)).text_size(s.ts(11)).font_semibold().text_color(c)
    .when(withDot, (x) => x.child(dot(c, 6))).child(text);
}

/** Cells split by 1 px lines: label 11 sec over value 13 mono. */
function stats(s, cells) {
  return h_flex().w_full().pt(10).border_t_1().border_color(s.r.divider).children(cells.map((c, i) => v_flex().flex_1().min_w(0).h_full().gap(2)
    .when(i > 0, (x) => x.pl(10).border_l_1().border_color(s.r.divider))
    .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(c.k))
    .child(mono(s, div().truncate().text_size(s.ts(13)).font_medium().text_color(s.r.text).child(c.v)))));
}

/** 6 px bar: `input` track, `accent` fill gliding in width; an optional tick (0..1). */
function bar(s, fraction, o = {}) {
  const pct = `${Math.round(Math.min(1, Math.max(0, fraction)) * 1000) / 10}%`;
  return div().relative().w_full().h(6).rounded(s.rad(3)).bg(s.r.inputBorder)
    .child(div().h_full().rounded(s.rad(3)).bg(s.t.accent).w(pct).transition("width", { duration: o.duration ?? 1000, easing: "linear" }))
    .when(o.tick != null, (x) => x.child(div().absolute().top(-3).left(`${o.tick * 100}%`).w(1).h(12).bg(s.r.workingText)));
}

function hero(s, h, o) {
  const c = toneColor(s, h.tone);
  return card(s, "set-hub").bg(s.t.raised)
    .child(h_flex().w_full().gap(12).items_center()
      .child(div().size(36).flex_none().rounded(s.rad(9)).bg(s.alpha(c, 16)).flex().items_center().justify_center().child(icon(s, "server", 18, c)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(s.ts(14)).font_semibold().child(h.title))
        .child(mono(s, div().truncate().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(h.url))))
      .child(tonePill(s, h.pill, h.tone, true)))
    .when(o.editingUrl, (x) => x.child(h_flex().w_full().gap(6).items_center()
      .child(div().id("set-url").flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).bg(s.r.paneBg)
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); o.urlInput.focus(); })
        .child(mono(s, Input.new(o.urlInput).w_full().h_full().text_size(s.ts(12)))))
      .child(button(s, "set-save-url", "Save", o.onSaveUrl, { kind: "primary" }))))
    .when(Boolean(o.saveNote), (x) => x.child(div().text_size(s.ts(11.5)).text_color(s.r.sec).whitespace_normal().child(o.saveNote)))
    .child(stats(s, h.stats))
    .child(h_flex().w_full().gap(8).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.sec).child(h.footer ?? ""))
      .child(button(s, "set-change-url", o.editingUrl ? "Cancel" : "Change URL", o.onEditUrl, { kind: "plain", icon: "square-pen", px: 8 })));
}

function syncCard(s, y) {
  return card(s, "set-sync")
    .child(h_flex().w_full().gap(8).items_center().child(div().flex_1().child(kicker(s, "Sync"))).child(tonePill(s, y.pill.text, y.pill.tone, false)))
    .child(h_flex().w_full().gap(10).items_end()
      .when(y.countdown != null, (x) => x.child(mono(s, div().flex_none().text_size(s.ts(26)).font_semibold().line_height("30px").child(y.countdown))))
      .child(div().min_w(0).truncate().pb(4).text_size(s.ts(12)).text_color(s.r.textMuted).child(y.until)))
    .child(bar(s, y.bar))
    .child(stats(s, y.stats));
}

function budgetCard(s, b) {
  const sp = b.spark;
  return card(s, "set-budget")
    .child(h_flex().w_full().gap(8).items_center()
      .child(div().flex_1().child(kicker(s, "GitHub points this hour")))
      .child(mono(s, h_flex().flex_none().gap(4).text_size(s.ts(12)).child(div().text_color(s.r.text).child(b.text)).child(div().text_color(s.r.sec).child(b.limitText)))))
    .child(bar(s, b.fraction, { tick: b.tick, duration: 240 }))
    .child(h_flex().w_full().gap(8).text_size(s.ts(11))
      .child(div().flex_1().min_w(0).truncate().text_color(s.r.sec).child(b.left))
      .child(div().flex_none().text_color(s.r.workingText).child(b.pauseNote)))
    .when(Boolean(sp), (x) => x.child(h_flex().w_full().gap(10).items_end()
      .child(h_flex().flex_none().h(26).gap(3).items_end().children(sp.bars.map((bb) => div().w(9).h(bb.h).rounded(s.rad(2))
        .bg(bb.now ? s.t.accent : s.r.textMuted).opacity(bb.now ? 1 : 0.55))))
      .child(v_flex().min_w(0).text_size(s.ts(11)).line_height("15px").text_color(s.r.sec).child(sp.caption).child(div().truncate().child(sp.detail)))));
}

function tokenCard(s, t, o) {
  return card(s, "set-token")
    .child(h_flex().w_full().gap(12).items_center()
      .child(div().size(32).flex_none().rounded(16).bg(s.t.hover).text_color(s.r.textMuted).text_size(s.ts(11)).font_bold().flex().items_center().justify_center().child(t.initials))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center().child(div().text_size(s.ts(13)).font_semibold().child(t.login))
          .when(Boolean(t.role), (x) => x.child(div().flex_none().h(18).px(6).rounded(s.rad(5)).bg(s.alpha(s.t.accent, 16)).text_color(s.t.accent).text_size(s.ts(10.5)).font_semibold().flex().items_center().child(t.role))))
        .child(div().truncate().text_size(s.ts(11.5)).text_color(s.r.sec).child(t.line)))
      .child(button(s, "set-login", "hgs login", o.onLogin, { icon: "terminal", px: 8 })));
}

/** 28×16 switch: `input` off / `solid` on, a 12 px knob sliding with left. */
function toggle(s, id, on, onClick) {
  return div().id(id).relative().flex_none().w(28).h(16).rounded(s.rad(8)).bg(on ? s.t.solid : s.r.inputBorder).cursor_pointer()
    .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
    .child(div().absolute().top(2).left(on ? 14 : 2).size(12).rounded(s.rad(6)).bg(on ? s.t.solid_foreground : s.t.background).transition("left", { duration: 120 }));
}

function segmented(s, options, onPick) {
  return h_flex().flex_none().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).overflow_hidden().children(options.map((op) => div().id(`set-seg-${op.value}`)
    .h(22).px(8).flex().items_center().text_size(s.ts(11.5)).cursor_pointer()
    .when(op.on, (x) => x.bg(s.t.hover).text_color(s.r.text).font_medium())
    .when(!op.on, (x) => x.text_color(s.r.textMuted).hover((y) => y.text_color(s.r.text)))
    .on_click((_e, cx) => { cx.stop_propagation(); onPick(op.value, cx); })
    .child(op.text)));
}

const optionRow = (s, label, control) => h_flex().w_full().min_h(28).gap(8).items_center().text_size(s.ts(12)).child(label).child(control);

function paneCard(s, p, o) {
  return card(s, "set-pane").gap(2)
    .child(div().pb(4).child(kicker(s, "This pane")))
    .children(p.switches.map((sw) => optionRow(s, div().flex_1().min_w(0).child(sw.text), toggle(s, `set-${sw.key}`, sw.on, (_e, cx) => o.onPref(sw.key, !sw.on, cx)))))
    .child(optionRow(s, div().flex_1().min_w(0).child(p.badge.text), segmented(s, p.badge.options, (v, cx) => o.onPref("badge", v, cx))))
    .child(optionRow(s, h_flex().flex_1().min_w(0).gap(6).child(div().flex_none().child("Saved filters")).child(div().min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.sec).child(p.filters)),
      button(s, "set-reset-filters", "Reset", o.onResetFilters, { kind: "plain", px: 8, disabled: p.filters === "none" })));
}

/** A bordered multi-line editor with "Reset to default" under it. */
function promptEditor(s, id, label, area, isDefault, onReset) {
  return v_flex().w_full().gap(4)
    .child(h_flex().w_full().gap(8).items_center().child(div().flex_1().text_size(s.ts(12)).child(label))
      .child(button(s, `${id}-reset`, "Reset to default", onReset, { kind: "plain", px: 8, disabled: isDefault })))
    .child(div().id(id).w_full().px(8).py(6).rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).bg(s.r.paneBg)
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); area.focus(); })
      .child(mono(s, Textarea.new(area).w_full().text_size(s.ts(11.5)))));
}

/** The "Start with agent" card: agent picker (installed agents), claim name, start and review prompts. */
function startCard(s, st, o) {
  return card(s, "set-start")
    .child(kicker(s, "Start with agent"))
    .child(optionRow(s, div().flex_1().min_w(0).child("Agent"),
      st.agents.length ? segmented(s, st.agents.map((a) => ({ value: a.key, text: a.name, on: a.on })), (v, cx) => o.onPickAgent(v, cx))
        : div().text_size(s.ts(11.5)).text_color(s.r.sec).child("no installed agents found")))
    .child(optionRow(s, div().flex_none().child("Claim name"), div().id("set-start-name").flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).bg(s.r.paneBg)
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); o.startInputs.name.focus(); })
      .child(mono(s, Input.new(o.startInputs.name).w_full().h_full().text_size(s.ts(12))))))
    .child(promptEditor(s, "set-start-prompt", "Start prompt", o.startInputs.prompt, st.promptIsDefault, (_e, cx) => o.onResetStart("prompt", cx)))
    .child(promptEditor(s, "set-review-prompt", "Review prompt", o.startInputs.review, st.reviewIsDefault, (_e, cx) => o.onResetStart("reviewPrompt", cx)))
    .child(h_flex().w_full().gap(8).items_center()
      .child(div().flex_1().min_w(0).text_size(s.ts(11.5)).text_color(s.r.sec).whitespace_normal().child(o.startNote ?? ""))
      .child(button(s, "set-start-save", "Save", o.onSaveStart, { kind: "primary" })));
}

/** m from settingsModel; o: { urlInput, editingUrl, saveNote, onEditUrl, onSaveUrl, onLogin, onPref(key, value, cx), onResetFilters } */
export function settingsPane(s, m, o) {
  return v_flex().id("settings").flex_1().min_h(0).p(12).gap(10).overflow_y_scrollbar()
    .child(hero(s, m.hero, o))
    .when(Boolean(m.sync), (x) => x.child(syncCard(s, m.sync)))
    .when(Boolean(m.budget), (x) => x.child(budgetCard(s, m.budget)))
    .when(Boolean(m.token), (x) => x.child(tokenCard(s, m.token, o)))
    .when(!m.token, (x) => x.child(h_flex().px(4).child(button(s, "set-login", "Run hgs login", o.onLogin, { icon: "terminal" }))))
    .child(paneCard(s, m.pane, o))
    .child(startCard(s, m.start, o))
    .child(h_flex().flex_none().flex_wrap().px(4).py(2).gap(4).text_size(s.ts(11)).line_height("16px").text_color(s.r.sec)
      .child("Config").child(mono(s, div().text_size(s.ts(10.5)).child(m.footer.config))).child("·").child(m.footer.versions));
}
