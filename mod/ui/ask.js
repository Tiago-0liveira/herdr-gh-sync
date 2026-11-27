// The ask block (pane-design v3 "The ask block"): the notice at the top of the issue view, and the only place to
// answer from the pane. av from lib/asks.js askView; nothing here runs hc or calls the hub (the handlers do).
import { Input } from "gpui-base";
import { alpha } from "../lib/tokens.js";
import { div, h_flex, v_flex, icon, iconButton, button, spinner, kindPill } from "./kit.js";

const mono = (s, el) => (s.mono ? el.font_family(s.mono) : el);
const HEAD_ICON = { question: "message-circle-question", permission: "shield-alert", gone: "unplug" };

/** One option button: its number (1–6) in mono, then the words; solid with the spinner while it is being sent. */
function optionButton(s, n, text, { disabled, picked, onClick }) {
  let b = h_flex().id(`ask-opt-${n}`).min_h(24).px(8).py(3).gap(6).items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder)
    .text_size(s.ts(12)).font_medium().line_height("16px").whitespace_normal();
  if (picked) b = b.bg(s.r.primaryBg).text_color(s.r.primaryFg).child(spinner(s, s.r.primaryFg, 11));
  else b = b.bg(disabled ? null : s.t.background).text_color(disabled ? s.t.dim : s.r.text).child(mono(s, div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(String(n))));
  b = b.child(div().min_w(0).child(text));
  return disabled || picked ? b : b.cursor_pointer().hover((x) => x.bg(s.r.rowHover)).on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); });
}

/**
 * av: askView; o: { input (InputState), focused, state: { sending, phase ("dismissing" | "typing"), choice, hint, error } | null,
 *   typedText (the text a failed save kept), wide, onOption(n, cx), onSend(cx), onJump(cx), onPeek(cx), onDone(cx), onFocus(cx) }
 */
export function askBlock(s, av, o) {
  const st = o.state ?? {};
  const sending = !!st.sending, gone = av.kind === "gone";
  const tint = gone ? null : s.t.blocked;
  const empty = !String(o.input?.value?.() ?? "").trim();
  let hint = st.hint ?? av.hint, hintError = !!st.error || av.hintError;
  if (sending) hint = st.phase === "dismissing" ? `Dismissing the prompt in ${av.session}…` : st.choice ? `Typing “${st.choice}” into ${av.session}…` : `Typing into ${av.session}…`;
  const head = h_flex().min_h(16).gap(5).items_center()
    .child(icon(s, HEAD_ICON[av.kind] ?? "message-circle-question", 12, gone ? s.r.textMuted : s.r.errorText))
    .child(av.kind === "question" ? h_flex().gap(4).items_center().text_size(s.ts(11.5)).font_medium().text_color(s.r.text)
      .child(mono(s, div().child(av.session))).child(div().child("asks"))
      : div().text_size(s.ts(11.5)).font_medium().text_color(gone ? s.r.textMuted : s.r.text).child(av.head))
    .child(div().flex_1())
    .when(Boolean(av.age), (x) => x.child(div().text_size(s.ts(11)).text_color(s.r.sec).child(av.age)));
  const text = div().whitespace_normal().text_size(s.ts(12.5)).line_height("18px").text_color(av.kind === "question" ? s.r.text : s.r.textMuted).child(av.text);
  // Options: disabled on another machine, Agent gone, hub down and after a typed-but-unsaved reply; picked while sent.
  const optList = av.options.length ? av.options : gone || !av.canReply ? (av.questions.at(-1)?.options ?? []) : [];
  const options = optList.length ? v_flex().gap(4)
    .when(av.dismissFirst, (x) => x.child(div().text_size(s.ts(11)).text_color(s.r.sec).child("Dismiss prompt & send:")))
    .child(h_flex().flex_wrap().gap(6).children(optList.map((t, k) => optionButton(s, k + 1, t, {
      disabled: !av.canReply || sending, picked: sending && st.choice === t, onClick: (e, cx) => o.onOption(k + 1, cx) })))) : null;
  // The reply box: one line (one paragraph), with the send icon unless the prompt is dismissed first.
  const sendOn = !empty && !sending;
  const box = av.canReply || o.typedText ? h_flex().id("ask-reply").flex_1().min_w(0).min_h(28).pl(9).pr(3).py(3).gap(6).items_center().rounded(s.rad(6)).border_1()
    .border_color(o.focused ? s.r.inputFocus : s.r.inputBorder).bg(s.t.background)
    .when(av.canReply && !sending, (x) => x.cursor_text().on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); o.onFocus?.(cx); }))
    .child(av.canReply ? div().flex_1().min_w(0).child(Input.new(o.input).h_full().text_size(s.ts(12.5)))
      : div().flex_1().min_w(0).truncate().text_size(s.ts(12.5)).text_color(s.t.dim).child(o.typedText))
    .when(av.canReply && !av.dismissFirst, (x) => x.child(div().id("ask-send").size(20).flex_none().flex().items_center().justify_center().rounded(s.rad(5))
      .when(sendOn, (y) => y.bg(s.r.primaryBg).cursor_pointer().on_click((e, cx) => { cx.stop_propagation(); o.onSend(cx); }))
      .child(sending ? spinner(s, s.r.textMuted, 12) : icon(s, "corner-down-left", 12, sendOn ? s.r.primaryFg : s.t.dim)))) : null;
  const hintEl = hint ? h_flex().gap(5).items_start().text_size(s.ts(11)).line_height("15px").text_color(hintError ? s.r.errorText : s.r.sec)
    .child(sending && st.phase === "dismissing" ? spinner(s, s.r.textMuted, 11) : icon(s, av.dismissFirst ? "shield-alert" : "square-terminal", 11, hintError ? s.r.errorText : s.r.sec))
    .child(div().flex_1().min_w(0).whitespace_normal().child(hint)) : null;
  // One solid button at a time: Done after Go to terminal (or Mark done), Dismiss prompt & send with text, else Go to terminal.
  const doneSolid = av.doneFirst || av.typed;
  const dismissSolid = av.dismissFirst && !empty && !sending;
  const jumpSolid = !doneSolid && !dismissSolid && av.canJump;
  const actions = [];
  if (av.dismissFirst) actions.push(button(s, "ask-dismiss", "Dismiss prompt & send", (e, cx) => o.onSend(cx), { kind: dismissSolid ? "primary" : "secondary", icon: "corner-down-left", disabled: empty || sending }));
  if (av.canJump) actions.push(button(s, "ask-jump", "Go to terminal", (e, cx) => o.onJump(cx), { kind: jumpSolid ? "primary" : "secondary", icon: "square-terminal", disabled: sending, tooltip: "t" }));
  if (av.canPeek && (av.dismissFirst || av.kind === "permission")) actions.push(iconButton(s, "ask-peek", "eye", (e, cx) => o.onPeek(cx), { size: 13, tooltip: "Peek (p)" }));
  actions.push(div().flex_1());
  if (av.done) actions.push(button(s, "ask-done", av.done, (e, cx) => o.onDone(cx), { kind: doneSolid ? "primary" : gone || !av.canJump ? "secondary" : "plain", icon: gone ? "x" : "check", disabled: sending || av.doneOff, tooltip: "d" }));
  const actionsRow = h_flex().min_h(24).gap(6).flex_wrap().items_center().children(actions);
  let el = v_flex().id("ask-block").flex_none().mb(12).p(10).gap(6).rounded(s.rad(8)).border_1()
    .border_color(tint ? alpha(tint, 35) : s.r.divider).bg(tint ? alpha(tint, 10) : s.r.rowHover)
    .child(head).when(Boolean(av.earlier), (x) => x.child(div().text_size(s.ts(11.5)).text_color(s.t.accent).child(av.earlier)))
    .child(text).when(Boolean(options), (x) => x.child(options));
  // Wide (≥ 760): the box and the buttons share one row, the hint under it.
  if (o.wide && box) return el.child(h_flex().gap(6).items_center().child(box).children(actions)).when(Boolean(hintEl), (x) => x.child(hintEl));
  if (box) el = el.child(h_flex().child(box));
  return el.when(Boolean(hintEl), (x) => x.child(hintEl)).child(actionsRow);
}

/** The pill a card shows, reused where a compact ask is drawn. */
export const askPill = (s, ask, id) => kindPill(s, { live: ask.live, pill: ask.pill, tip: ask.kind === "permission" ? "Waiting for permission" : null }, id);
