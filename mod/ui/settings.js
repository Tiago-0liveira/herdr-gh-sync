// The in-pane settings view (Herdr's Settings window has no section for mods).
import { Input } from "gpui-base";
import { div, h_flex, v_flex, kicker, button } from "./kit.js";

/** sections from settingsView; o: { urlInput, onSaveUrl, onLogin, saveNote } */
export function settingsPane(s, sections, o) {
  return v_flex().id("settings").flex_1().min_h(0).px(14).pb(14).overflow_y_scrollbar().children(sections.map((sec) => v_flex().pt(14).gap(2)
    .child(h_flex().h(24).items_center().child(kicker(s, sec.title)))
    .when(sec.title === "Hub", (x) => x.child(h_flex().py(4).gap(6).items_center()
      .child(div().w(96).flex_none().text_size(s.ts(12)).text_color(s.r.textMuted).child("Hub URL"))
      .child(div().id("set-url").flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(s.rad(6)).border_1().border_color(s.r.inputBorder).on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); o.urlInput.focus(); }).child(Input.new(o.urlInput).w_full().h_full().text_size(s.ts(12)).when(Boolean(s.mono), (y) => y.font_family(s.mono))))
      .child(button(s, "set-save-url", "Save", o.onSaveUrl, { kind: "primary" }))))
    .when(sec.title === "Hub" && Boolean(o.saveNote), (x) => x.child(div().pl(102).text_size(s.ts(11.5)).text_color(s.r.sec).whitespace_normal().child(o.saveNote)))
    .children(sec.rows.filter(([k]) => !(sec.title === "Hub" && k === "URL")).map(([k, v]) => h_flex().min_h(24).gap(6).items_center().text_size(s.ts(12))
      .child(div().w(96).flex_none().text_color(s.r.textMuted).child(k))
      .child(div().flex_1().min_w(0).truncate().text_color(s.r.text).child(v))))
    .when(sec.title === "Token", (x) => x.child(div().pt(4).child(button(s, "set-login", "Run hgs login", o.onLogin, { icon: "terminal" }))))
    .when(Boolean(sec.note), (x) => x.child(div().pt(4).text_size(s.ts(11.5)).text_color(s.r.sec).child(sec.note)))));
}
