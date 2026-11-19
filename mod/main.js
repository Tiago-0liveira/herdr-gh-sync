// herdr-gh-sync pane: the hub's board, live. Screen routing and the connection live here;
// every decision is in ./lib (tested with bun), every drawing in ./ui.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, settings } from "herdr";
import { VERSION } from "./lib/version.js";

export default class Pane extends View {
  init(_props, cx) {
    this.size = { width: 0, height: 0 };
    this.handle = cx.focus_handle();
  }

  render(cx) {
    const t = theme();
    return v_flex().id("root").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => { this.size = size; console.log(`herdr-gh-sync size ${JSON.stringify(size)} zoom ${settings().zoom}`); cx.notify(); })
      .track_focus(this.handle)
      .child(h_flex().h(42).flex_none().pl(14).pr(8).gap(4).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().truncate().child("herdr-gh-sync"))
        .child(div().text_size(12).text_color(t.dim).child(`· ${Math.round(this.size.width)}×${Math.round(this.size.height)} · v${VERSION}`)));
  }
}
