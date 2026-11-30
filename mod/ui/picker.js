// The Project picker (pane-design v4 "Project picker", #artboard-V4ProjectPicker): the card above the panel's list,
// the same card as a strip in the Board tab, and Settings › This repo's "Change" popup. A pick goes out through on.pick.
import { alpha } from "../lib/tokens.js";
import { projectPickerView } from "../lib/view.js";
import { div, h_flex, v_flex, icon, spinner, button, statusDot, mono } from "./kit.js";
import { wellIn } from "./win98.js";

/** vm is projectPickerView()'s; raw picker inputs ({ repo, projects, … }) are turned into it here. */
const asVm = (vm) => (vm?.buttons ? vm : projectPickerView(vm ?? {}));

/** A Project button: min_h 44, padding 7/10, radius 6, 1 px input, background; its digit (the spinner while saving);
 *  the name 13 medium, "#4" mono 11 sec, "8 of your 9 issues" at the right; its Status options as dots, wrapping. */
function projectButton(s, b, on, o = {}) {
  const sel = b.selected;
  return h_flex().id(`pk-${b.id}`).min_h(44).px(10).py(7).gap(9).items_start().rounded(s.rad(6)).border_1().cursor_pointer()
    .when(Boolean(o.w), (x) => x.w(o.w).flex_none()).when(!o.w, (x) => x.w_full())
    .border_color(sel ? s.t.accent : s.r.inputBorder).bg(b.saving ? s.t.solid : s.win98 ? s.t.input : s.t.background)
    .hover((x) => x.border_color(s.t.accent))
    .on_click((_e, cx) => { cx.stop_propagation(); on.pick?.(b.value, cx); })
    .child(div().w(10).pt(2).flex_none().child(b.saving ? spinner(s, s.t.solid_foreground, 11) : mono(s, div().text_size(s.ts(11)).text_color(s.r.sec).child(b.key ?? ""))))
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(h_flex().w_full().gap(6).items_center()
        .child(div().min_w(0).flex_shrink_1().truncate().text_size(s.ts(13)).font_medium().text_color(b.saving ? s.t.solid_foreground : s.r.text).child(b.title))
        .child(mono(s, div().flex_none().text_size(s.ts(11)).text_color(s.r.sec).child(b.number)))
        .child(div().flex_1())
        .child(div().flex_none().text_size(s.ts(11)).text_color(b.saving ? s.t.solid_foreground : s.r.textMuted).child(b.count)))
      .child(h_flex().w_full().flex_wrap().gap(8).children(b.options.map((op, i) => h_flex().id(`pk-${b.id}-o${i}`).flex_none().gap(4).items_center()
        .text_size(s.ts(11)).text_color(s.r.textMuted).child(statusDot(s, op.color, 6)).child(op.name)))));
}

const head = (s, vm) => h_flex().gap(6).items_center()
  .child(icon(s, "board", 13, s.t.accent))
  .child(div().min_w(0).truncate().text_size(s.ts(12)).font_semibold().text_color(s.win98 ? s.t.accent : s.r.text).child(vm.head));
const lead = (s, vm) => div().text_size(s.ts(12)).line_height("17px").text_color(s.r.textMuted).whitespace_normal().child(vm.text);
const noneButton = (s, vm, on) => button(s, "pk-none", vm.none.text, (_e, cx) => on.pick?.("none", cx), { kind: "plain", h: 24 });

/** The card's frame: alpha(accent, 10 %) bg and alpha(accent, 35 %) border (a question, not a problem); win98 a white well. */
function frame(s, el) {
  if (s.win98) return wellIn(s, el.border_1().border_color(s.t.border));
  return el.rounded(s.rad(8)).bg(alpha(s.t.accent, 10)).border_1().border_color(alpha(s.t.accent, 35));
}

/** The card above the panel's list (margin 8 8 0, padding 10, gap 8). vm: projectPickerView() (or its inputs); on: { pick(project | "none", cx) }. */
export function projectPickerCard(s, vm, on = {}) {
  vm = asVm(vm);
  const list = v_flex().id("pk-list").w_full().gap(6).when(vm.scroll, (x) => x.h(4 * 50).overflow_y_scrollbar())
    .children(vm.buttons.map((b) => projectButton(s, b, on)));
  return div().id("pk-card").flex_none().mx(8).mt(8).child(frame(s, v_flex().w_full().p(10).gap(8)
    .child(head(s, vm)).child(lead(s, vm)).child(list)
    .child(h_flex().when(vm.none.selected, (x) => x.rounded(s.rad(6)).border_1().border_color(s.t.accent)).child(noneButton(s, vm, on)))));
}

/** The Board tab's strip between the header and the columns (margin 0 12 10): head, text and "Use no Project" in a w268
 *  block at the left, the Project buttons side by side after it. */
export function projectPickerStrip(s, vm, on = {}) {
  vm = asVm(vm);
  return div().id("pk-strip").flex_none().mx(12).mb(10).child(frame(s, h_flex().w_full().p(10).gap(12).items_start()
    .child(v_flex().w(268).flex_none().gap(6).child(head(s, vm)).child(lead(s, vm)).child(h_flex().child(noneButton(s, vm, on))))
    .child(h_flex().id("pk-strip-list").flex_1().min_w(0).gap(8).items_start().overflow_x_scrollbar()
      .children(vm.buttons.map((b) => projectButton(s, b, on, { w: 240 }))))));
}

/** Settings › This repo › Project › "Change": the popup body, 300 wide. vm: projectChangeView(); on: { pick(project | "none", cx) }. */
export function projectChangePopup(s, vm, on = {}) {
  const row = (id, r) => h_flex().id(id).min_h(44).px(8).gap(9).items_center().rounded(s.rad(7)).cursor_pointer()
    .hover((x) => x.bg(s.r.rowHover)).on_click((_e, cx) => { cx.stop_propagation(); on.pick?.(r.value, cx); })
    .child(div().w(14).flex_none().when(r.on, (x) => x.child(icon(s, "check", 14, s.r.text))))
    .child(v_flex().flex_1().min_w(0)
      .child(div().truncate().text_size(s.ts(13)).font_medium().text_color(s.r.text).child(r.title))
      .child(div().truncate().text_size(s.ts(11.5)).text_color(s.r.textMuted).child(r.sub)));
  return v_flex().id("pk-change").w_full().p(5).bg(s.r.popoverBg)
    .child(h_flex().h(30).px(8).items_center().text_size(s.ts(12)).font_semibold().text_color(s.r.text).child(vm.title))
    .children(vm.rows.map((r) => row(`pk-c-${r.id}`, r)))
    .child(div().h(1).my(4).bg(s.r.divider))
    .child(row("pk-c-none", vm.none));
}
