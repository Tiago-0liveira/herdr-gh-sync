// Issue and comment markdown. Task 10 replaces this with GPUI elements per pane-design.md §8a.
import { TextView } from "gpui-base";
import { div } from "./kit.js";

export function markdown(s, id, text, _md) {
  return div().text_size(s.ts(13)).child(TextView.markdown(id, text));
}
