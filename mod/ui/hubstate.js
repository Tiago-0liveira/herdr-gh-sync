// The pane for the shown Space's repo when it shows no board, the 28 px hub strip, and the Issues button's mark
// (pane-design v4 "New repo in a Space", "Hub states in the pane", #artboard-V4NewRepo, #artboard-V4HubStates).
// Draws view.js hubStateView / hubstate.js paneState data; every action goes out through `on`.
import { div, h_flex, v_flex, icon, spinner, dot, button, tone, spaceChip, pointsNote } from "./kit.js";
import { skeleton } from "./states.js";

/** A view-model button → a kit button calling the matching `on` callback. */
function actButton(s, b, on, h = 32) {
  // Callbacks get their own arguments, then cx (main.js's convention).
  const click = (_e, cx) => {
    if (b.act === "turnOn") on.turnOn?.(cx);
    else if (b.act === "notNow") on.notNow?.(cx);
    else if (b.act === "never") on.never?.(cx);
    else if (b.act === "openSettings") on.openSettings?.(b.tab ?? "usage", cx);
    else if (b.act === "retry") on.retry?.(cx);
    else if (b.act === "terminal") on.runTerminal?.(b.argv, cx);
    else if (b.act === "log") on.seeLog?.(cx);
  };
  let el = button(s, b.id, b.text, click, { h, kind: b.kind, disabled: !!b.disabled, icon: b.act === "terminal" ? "square-terminal" : undefined });
  if (b.hint && !s.win98) el = el.child(div().text_size(s.ts(11)).opacity(0.7).child(b.hint));
  return el;
}

/** The facts box: 1 px border, radius 8, padding 4/10; rows min_h 26, a w56 muted 12 label, a 12.5 value. */
function facts(s, list) {
  return v_flex().w_full().px(10).py(4).rounded(s.rad(8)).border_1().border_color(s.r.divider).when(s.win98, (x) => x.bg(s.t.input))
    .children(list.map((f, i) => h_flex().id(`hs-fact-${i}`).w_full().min_h(26).gap(8).items_center()
      .child(div().w(56).flex_none().text_size(s.ts(12)).text_color(s.r.textMuted).child(f.label))
      .child(f.chips
        ? h_flex().flex_1().min_w(0).gap(4).flex_wrap().children(f.chips.map((c) => spaceChip(s, c)))
        : h_flex().flex_1().min_w(0).gap(6).items_center().text_size(s.ts(12.5)).text_color(f.asking ? s.r.textMuted : s.r.text)
          .when(!!f.asking, (x) => x.child(spinner(s, s.r.textMuted, 11)))
          .child(div().min_w(0).truncate().child(f.text)))));
}

/** The New repo prompt: the §8 empty-state block, 28 px side padding, gap 10. */
function prompt(s, vm, on) {
  return v_flex().id("hs-prompt").flex_1().min_h(0).px(28).py(16).gap(10).items_center().justify_center().overflow_y_scrollbar()
    .child(icon(s, vm.icon, 22, s.t.dim))
    .child(div().text_size(s.ts(13)).font_semibold().text_color(s.r.text).text_center().whitespace_normal().child(vm.heading))
    .child(div().text_size(s.ts(12)).line_height("17px").text_color(s.r.textMuted).text_center().whitespace_normal().child(vm.text))
    .child(facts(s, vm.facts))
    .child(pointsNote(s, "hs-note", vm.note, (tab, _e, cx) => on.openSettings?.(tab, cx)))
    .child(h_flex().pt(2).gap(8).children(vm.buttons.map((b) => actButton(s, b, on))))
    .when(Boolean(vm.under), (x) => x.child(actButton(s, vm.under, on, 24)));
}

/** Off, Never, not a repo, another machine and errors with nothing stored: icon 22, heading, text, h32 buttons. */
function centered(s, vm, on) {
  const iconColor = vm.iconTone === "blocked" ? s.r.errorText : s.t.dim;
  return v_flex().id(`hs-${vm.kind}`).flex_1().min_h(0).px(28).gap(8).items_center().justify_center()
    .child(icon(s, vm.icon, 22, iconColor))
    .child(div().text_size(s.ts(13)).font_semibold().text_color(s.r.text).text_center().whitespace_normal().child(vm.heading))
    .when(Boolean(vm.text), (x) => x.child(div().text_size(s.ts(12)).line_height("17px").text_color(s.r.textMuted).text_center().whitespace_normal().child(vm.text)))
    .when(vm.buttons?.length > 0, (x) => x.child(h_flex().pt(4).gap(8).children(vm.buttons.map((b) => actButton(s, b, on)))));
}

/**
 * The body for a state with no board. vm: view.js hubStateView(); on: { turnOn(cx), notNow(cx), never(cx), openSettings(tab, cx),
 * retry(cx), runTerminal(argv, cx), seeLog?(cx) }. Returns null when the board should show (vm.kind null).
 */
export function hubStateBody(s, vm, on = {}) {
  if (!vm?.kind) return null;
  if (vm.kind === "prompt") return prompt(s, vm, on);
  if (vm.kind === "starting") return skeleton(s);
  return centered(s, vm, on);
}

function mark(s, m, tn) {
  if (m === "spinner") return spinner(s, s.r.textMuted, 11);
  if (m === "moon") return icon(s, "moon", 11, tone(s, tn ?? "muted"));
  if (m === "dot") return dot(tone(s, tn), 7);
  return null;
}

/** The 28 px strip under the panel header (11 px): its mark, then the parts in their tones. vm: paneState().strip (null: none). */
export function hubStrip(s, vm) {
  if (!vm) return null;
  const m = mark(s, vm.mark, vm.tone);
  let el = h_flex().id("hub-strip").h(28).flex_none().px(14).gap(6).items_center().border_b(1).border_color(s.r.divider).text_size(s.ts(11)).text_color(s.r.sec)
    .when(Boolean(m), (x) => x.child(m))
    .children(vm.parts.map((p, i) => div().id(`hub-strip-${i}`).flex_none().when(i === vm.parts.length - 1, (x) => x.flex_shrink_1().min_w(0).truncate())
      .text_color(tone(s, p.tone)).child(p.text)));
  if (vm.tooltip) el = el.tooltip(vm.tooltip);
  return el;
}

/** The Board tab's summary (11.5 px) for v4 states: the same words in one line. vm: paneState(). */
export function hubSummary(s, vm) {
  if (!vm?.summary) return null;
  const m = mark(s, vm.strip?.mark, vm.strip?.tone);
  return h_flex().flex_none().gap(5).items_center().text_size(s.ts(11.5)).text_color(s.r.sec)
    .when(Boolean(m), (x) => x.child(m)).child(vm.summary);
}

/** The Issues button's mark after the label: spinner, moon, a 6 px dot, and "+n" (10.5 semibold blocked, no fill).
 *  vm: hubstate.js issuesButtonMark(). Returns null when there is nothing to draw. */
export function issuesButtonMark(s, vm) {
  if (!vm || (!vm.mark && !vm.plus)) return null;
  const t = s.t;
  const m = vm.mark === "spinner" ? spinner(s, t.muted, 11) : vm.mark === "moon" ? icon(s, "moon", 11, t.dim) : vm.mark === "dot" ? dot(t[vm.tone] ?? t.muted, 6) : null;
  return h_flex().flex_none().gap(4).items_center()
    .when(Boolean(m), (x) => x.child(m))
    .when(Boolean(vm.plus), (x) => x.child(div().text_size(10.5).font_semibold().text_color(t.blocked).child(vm.plus)));
}
