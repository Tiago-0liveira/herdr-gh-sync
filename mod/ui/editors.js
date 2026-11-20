// Editors (pane-design.md §9): the inline title, the body textarea, the composer, a comment's edit box,
// the text popup (Worker, Estimate, dates) and the new-issue dialog copy.
import { Input, Textarea, InputState, TextareaState } from "gpui-base";
import { props, setShared, closeOverlay } from "herdr";
import { div, h_flex, v_flex, button, statusDot, icon } from "./kit.js";
import { PICK_KEY } from "./popup.js";

export function titleEditor(s, input, o) {
  return div().id("ed-title").mt(8).mx(-8).h(32).px(8).flex().items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputFocus)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(Input.new(input).w_full().h_full().text_size(s.ts(15)).font_semibold().text_color(s.r.text));
}

export function bodyEditor(s, area, o) {
  let box = v_flex().id("ed-body").gap(8)
    .child(div().px(8).py(6).rounded(s.rad(6)).border_1().border_color(s.r.inputFocus).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Textarea.new(area).w_full().text_size(s.ts(12)).when(Boolean(s.mono), (x) => x.font_family(s.mono))))
    .child(h_flex().gap(8).child(div().flex_1())
      .child(button(s, "ed-body-cancel", "Cancel", o.onCancel, { kind: "plain", tooltip: "Esc" }))
      .child(button(s, "ed-body-save", "Save", o.onSave, { kind: "primary", disabled: !o.canSave, tooltip: "⌘↵" })));
  return box;
}

/** The composer pinned at the bottom: full (auto-grow 1–8), row (a 32 px "Comment…" row until focused) or line. */
export function composer(s, area, o) {
  if (!o.editable) return null;
  if (o.mode === "row" && !o.open) {
    return div().id("composer-row").mx(14).mb(10).h(32).px(10).flex().items_center().rounded(s.rad(8)).border_1().border_color(s.r.inputBorder).text_color(s.r.sec).cursor_text()
      .on_click((e, cx) => o.onOpen(cx)).child("Comment…");
  }
  return v_flex().id("composer").flex_none().mx(14).mt(8).mb(12).pl(10).pr(6).py(6).gap(6).rounded(s.rad(8)).border_1().border_color(o.focused ? s.r.inputFocus : s.r.inputBorder)
    .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); area.focus(); })
    .child(Textarea.new(area).w_full().text_size(s.ts(13)))
    .child(h_flex().gap(8).items_center()
      .when(o.mode === "full", (x) => x.child(div().flex_1().min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.sec).child(`Posts to GitHub at the next cycle as “@${o.me ?? "you"} via hub”`)))
      .when(o.mode !== "full", (x) => x.child(div().flex_1()))
      .child(button(s, "composer-send", "Comment", o.onSend, { kind: "primary", disabled: !o.canSend, tooltip: "⌘↵" })));
}

export function commentEditor(s, area, o) {
  return v_flex().pl(28).gap(6)
    .child(div().px(8).py(6).rounded(s.rad(6)).border_1().border_color(s.r.inputFocus).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Textarea.new(area).w_full().text_size(s.ts(13))))
    .child(h_flex().gap(8).child(div().flex_1()).child(button(s, "cm-edit-cancel", "Cancel", o.onCancel, { kind: "plain" })).child(button(s, "cm-edit-save", "Save", o.onSave, { kind: "primary" })));
}

/** The 409 note's buttons and their value block. */
export function staleBlock(s, theirs) {
  return div().mt(4).px(8).py(6).rounded(s.rad(6)).bg(s.r.rowHover).text_size(s.ts(12)).text_color(s.r.text).whitespace_normal().max_h(120).overflow_hidden().child(String(theirs ?? ""));
}

/** A text popup copy (Worker, Estimate, Start/Target date): an input, Save, and Clear. */
export class TextPopup {
  constructor(handle, p = props() ?? {}) {
    this.p = p; this.seq = 0;
    this.input = InputState.new({ placeholder: p.placeholder ?? "", value: p.value ?? "" });
    if (p.number) this.input.set_step(1);
    this.input.on("submit", () => this.send(this.input.value()));
    this.input.focus();
  }
  send(value) { setShared(PICK_KEY, { nonce: this.p.nonce, owner: this.p.owner, seq: ++this.seq, value }); closeOverlay(this.p.overlay); }
  render(s) {
    return v_flex().id("text-popup").w_full().p(10).gap(8).bg(s.r.popoverBg).text_size(s.ts(12.8))
      .on_key_down((e, cx) => { if ((e.keystroke ?? e.key) === "escape") closeOverlay(this.p.overlay); })
      .child(div().text_size(s.ts(11)).text_color(s.r.sec).child(this.p.title ?? ""))
      .child(div().h(28).px(8).flex().items_center().rounded(s.rad(7)).border_1().border_color(s.r.inputFocus).child(Input.new(this.input).w_full().h_full()))
      .child(h_flex().gap(8)
        .child(button(s, "tp-clear", this.p.clear ?? "Clear", () => this.send(""), { kind: "plain" }))
        .child(div().flex_1())
        .child(button(s, "tp-save", "Save", () => this.send(this.input.value()), { kind: "primary" })));
  }
}

/** A finished reviewer's `hc read` output (props.menu === "output"): read-only, scrollable, monospace. The text arrives
 *  in the props, read by the copy that was clicked; nothing here runs a command. */
export class OutputPopup {
  constructor(handle, p = props() ?? {}) { this.p = p; this.handle = handle; }
  render(s) {
    return v_flex().id("output-popup").track_focus(this.handle).size_full().p(10).gap(8).bg(s.r.popoverBg).text_size(s.ts(12))
      .on_key_down((e, cx) => { if ((e.keystroke ?? e.key) === "escape") closeOverlay(this.p.overlay); })
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).truncate().text_size(s.ts(11.5)).text_color(s.r.sec).child(this.p.title ?? ""))
        .child(button(s, "op-close", "Close", () => closeOverlay(this.p.overlay), { kind: "plain" })))
      .child(div().id("output-body").flex_1().min_h(0).p(8).rounded(s.rad(7)).bg(s.r.rowHover).overflow_y_scrollbar()
        .child(v_flex().text_size(s.ts(11.5)).line_height("17px").text_color(s.r.text)
          .children(String(this.p.text ?? "").split("\n").map((l) => div().whitespace_normal().when(Boolean(s.mono), (x) => x.font_family(s.mono)).child(l || " ")))));
  }
}

/** The new-issue dialog copy (560×560): title, description, Status chips; ⌘↵ creates. */
export class NewIssueDialog {
  constructor(handle, p = props() ?? {}) {
    this.p = p; this.handle = handle;
    this.status = p.status ?? p.statuses?.[0]?.name ?? null;
    this.title = InputState.new({ placeholder: "Title" });
    this.body = TextareaState.new({ placeholder: "Description (markdown)", rows: 10 });
    this.title.on("change", (_e, cx) => cx.notify());
    this.title.focus();
  }
  create() {
    const title = this.title.value().trim();
    if (!title) return;
    setShared(PICK_KEY, { nonce: this.p.nonce, owner: this.p.owner, seq: 1, value: { title, body: this.body.value(), Status: this.status, assignees: this.p.me ? [this.p.me] : [] } });
    closeOverlay(this.p.overlay);
  }
  render(s) {
    const can = Boolean(this.title.value().trim());
    return v_flex().id("new-issue").track_focus(this.handle).size_full().bg(s.r.popoverBg).text_size(s.ts(13))
      .on_key_down((e, cx) => { const k = e.keystroke ?? e.key; if (k === "cmd-enter") { this.create(); cx.stop_propagation(); } else if (k === "escape") closeOverlay(this.p.overlay); })
      .child(h_flex().h(48).px(18).items_center().border_b(1).border_color(s.r.divider).child(div().text_size(s.ts(15)).font_semibold().child("New issue")))
      .child(v_flex().flex_1().min_h(0).px(18).py(16).gap(12)
        .child(div().h(32).px(10).flex().items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputFocus).child(Input.new(this.title).w_full().h_full().text_size(s.ts(15))))
        .child(div().flex_1().min_h(0).px(10).py(8).rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).child(Textarea.new(this.body).size_full()))
        .child(h_flex().flex_wrap().gap(6).children((this.p.statuses ?? []).map((o) => h_flex().id(`ni-st-${o.name}`).h(24).px(8).gap(6).items_center().rounded(s.rad(6)).border_1().cursor_pointer()
          .border_color(o.name === this.status ? s.r.inputFocus : s.r.inputBorder).text_size(s.ts(12))
          .on_click((_e, cx) => { this.status = o.name; cx.notify(); })
          .child(statusDot(s, o.color)).child(o.name))))
        .child(div().text_size(s.ts(11.5)).text_color(s.r.sec).child("It shows as L-<n> until the next cycle gives it a GitHub number.")))
      .child(h_flex().h(56).px(18).gap(8).items_center().border_t(1).border_color(s.r.divider)
        .child(div().flex_1()).child(button(s, "ni-cancel", "Cancel", () => closeOverlay(this.p.overlay), { h: 32 }))
        .child(button(s, "ni-create", "Create", () => this.create(), { kind: "primary", h: 32, disabled: !can, tooltip: "⌘↵" })));
  }
}
