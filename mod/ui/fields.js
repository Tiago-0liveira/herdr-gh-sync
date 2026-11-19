// Issue field rows: label w78 (84 in the sidebar) + value; marks for pending, conflict, failed push.
import { div, h_flex, v_flex, icon, bang } from "./kit.js";

function mark(s, m) {
  if (m === "pending") return icon(s, "clock", 12, s.t.accent);
  if (m === "conflict") return icon(s, "git-compare", 12, s.r.workingText);
  if (m === "error") return bang(s);
  return null;
}

/** f: { key, label, value, mark, readOnly }; o: { stacked, labelW, editable, onEdit(key, e, cx) } */
export function fieldRow(s, f, o) {
  const m = mark(s, f.mark);
  const value = h_flex().flex_1().min_w(0).gap(6).items_center()
    .child(div().min_w(0).truncate().text_color(f.value ? s.r.text : s.r.sec).child(f.value ?? "None"))
    .when(Boolean(m), (x) => x.child(m));
  const clickable = o.editable && !f.readOnly;
  let row = (o.stacked ? v_flex().py(4).gap(2) : h_flex().min_h(28).gap(8).items_center())
    .id(`field-${f.key}`).mx(-6).px(6).rounded(s.rad(6)).text_size(s.ts(12))
    .child(div().when(!o.stacked, (x) => x.w(o.labelW ?? 78).flex_none()).text_color(s.r.textMuted).child(f.label))
    .child(value);
  if (clickable) row = row.cursor_pointer().hover((x) => x.bg(s.r.rowHover)).on_click((e, cx) => o.onEdit(f.key, e, cx));
  return row;
}

/** layout single | twoUp | sidebar */
export function fieldsBlock(s, fields, o) {
  if (o.layout === "twoUp") {
    const pairs = [];
    for (let i = 0; i < fields.length; i += 2) pairs.push(fields.slice(i, i + 2));
    return v_flex().gap(0).children(pairs.map((p, i) => h_flex().id(`fpair-${i}`).gap(16).children(p.map((f) => div().flex_1().min_w(0).child(fieldRow(s, f, o))))));
  }
  return v_flex().gap(0).children(fields.map((f) => fieldRow(s, f, { ...o, labelW: o.layout === "sidebar" ? 84 : 78 })));
}
