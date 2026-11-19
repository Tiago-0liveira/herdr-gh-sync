// GitHub markdown drawn with GPUI elements (pane-design.md §8a, #artboard-V2Issue). TextView.markdown
// takes no theme colors, so lib/markdown.js parses and this draws: inline text flows as one element per
// word in a wrapping row, which is how bold, code, links, mentions and #refs share a line.
import { alpha } from "../lib/tokens.js";
import { parseMarkdown } from "../lib/markdown.js";
import { div, svg, h_flex, v_flex, icon } from "./kit.js";

const NBSP = " ";
const BULLETS = ["•", "◦", "▪"];
const HEAD = {
  1: { size: 18, line: "26px", mt: 16, mb: 8, rule: 6 }, 2: { size: 15.5, line: "22px", mt: 14, mb: 8, rule: 5 },
  3: { size: 13.5, line: "20px", mt: 12, mb: 6 }, 4: { size: 13, line: "20px", mt: 10, mb: 4 },
  5: { size: 13, line: "20px", mt: 10, mb: 4 }, 6: { size: 13, line: "20px", mt: 10, mb: 4, muted: true },
};

const cache = new Map();
function parsed(text) {
  let b = cache.get(text);
  if (!b) { b = parseMarkdown(text); cache.set(text, b); if (cache.size > 64) cache.delete(cache.keys().next().value); }
  return b;
}

/** Inline nodes → word elements. st: { strong, em, del, link } carried down. */
function flow(s, c, nodes, st = {}) {
  const out = [];
  const word = (text, extra) => {
    let w = div().flex_none().child(text);
    if (st.strong) w = w.font_semibold();
    if (st.em) w = w.italic();
    if (st.del) w = w.line_through().text_color(s.r.textMuted);
    if (st.link) w = w.id(c.id()).text_color(s.t.accent).cursor_pointer().hover((x) => x.underline()).on_click((_e, cx) => { cx.stop_propagation(); c.md?.onLink?.(st.link, cx); });
    return extra ? extra(w) : w;
  };
  for (const n of nodes) {
    switch (n.type) {
      case "text": {
        // Each word carries its following space, so styled runs and punctuation stay glued together.
        for (const m of n.text.matchAll(/\s*\S+\s*|\s+/g)) {
          const t = m[0];
          const lead = /^\s/.test(t) ? NBSP : "", tail = /\S\s+$/.test(t) ? NBSP : "";
          const core = t.trim();
          out.push(word(core ? lead + core + tail : NBSP));
        }
        break;
      }
      case "br": out.push(div().w_full().h(0)); break;
      case "strong": out.push(...flow(s, c, n.children, { ...st, strong: true })); break;
      case "em": out.push(...flow(s, c, n.children, { ...st, em: true })); break;
      case "del": out.push(...flow(s, c, n.children, { ...st, del: true })); break;
      case "link": out.push(...flow(s, c, n.children, { ...st, link: n.url })); break;
      case "image": out.push(...flow(s, c, [{ type: "text", text: n.alt || n.url }], { ...st, link: n.url })); break;
      case "code": {
        let el = div().flex_none().px(4).rounded(s.rad(4)).bg(s.r.rowHover).text_size(s.ts(12)).child(n.text);
        if (s.mono) el = el.font_family(s.mono);
        out.push(el);
        break;
      }
      case "mention": {
        const me = c.md?.me && String(c.md.me).toLowerCase() === n.login.toLowerCase();
        out.push(div().flex_none().font_semibold().text_color(s.r.text).when(me, (x) => x.px(2).rounded(s.rad(4)).bg(alpha(s.t.accent, 14))).child(`@${n.login}`));
        break;
      }
      case "ref": {
        const local = !n.repo || n.repo === c.md?.repo;
        const title = local ? c.md?.refTitle?.(n.number) : null;
        let el = div().id(c.id()).flex_none().text_color(s.t.accent).cursor_pointer().hover((x) => x.underline())
          .on_click((_e, cx) => { cx.stop_propagation(); if (local) c.md?.onRef?.(n.number, cx); else c.md?.onLink?.(`https://github.com/${n.repo}/issues/${n.number}`, cx); })
          .child(local ? `#${n.number}` : `${n.repo}#${n.number}`);
        if (title) el = el.tooltip(title);
        out.push(el);
        break;
      }
      default: break;
    }
  }
  return out;
}

const textRow = (s, c, nodes) => h_flex().w_full().flex_wrap().min_w(0).children(flow(s, c, nodes));

function codeBlock(s, c, b) {
  const lines = b.text.split("\n").map((l) => {
    let d = div().whitespace_nowrap().child(l || NBSP);
    return s.mono ? d.font_family(s.mono) : d;
  });
  return div().id(c.id()).relative().w_full().rounded(s.rad(8)).bg(s.t.raised).border_1().border_color(s.r.divider).overflow_x_scrollbar()
    .child(v_flex().flex_none().px(12).py(10).text_size(s.ts(12)).line_height("18px").text_color(s.r.text).children(lines))
    .when(Boolean(b.lang), (x) => x.child(div().absolute().top(6).right(8).text_size(s.ts(10.5)).text_color(s.t.dim).when(Boolean(s.mono), (y) => y.font_family(s.mono)).child(b.lang)));
}

const cellW = (cells) => Math.max(48, Math.min(200, Math.ceil(cells.reduce((n, x) => Math.max(n, x), 0) * 7) + 16));
const cellText = (nodes) => nodes.map((n) => n.text ?? n.login ?? (n.number != null ? `#${n.number}` : n.children ? cellText(n.children) : "")).join("");

function table(s, c, b) {
  const cols = b.rows[0].length;
  const widths = Array.from({ length: cols }, (_, k) => cellW(b.rows.map((r) => cellText(r[k]).length)));
  const rows = b.rows.map((r, ri) => h_flex().items_stretch().children(r.map((cell, k) => {
    const head = ri === 0;
    return div().w(widths[k]).flex_none().px(8).py(5).border_r(1).border_b(1).border_color(s.r.divider).when(head, (x) => x.bg(s.r.rowHover).font_semibold().text_size(s.ts(12)))
      .child(h_flex().flex_wrap().when(b.align[k] === "center", (x) => x.justify_center()).when(b.align[k] === "right", (x) => x.justify_end()).children(flow(s, c, cell)));
  })));
  return div().id(c.id()).w_full().overflow_x_scrollbar()
    .child(v_flex().flex_none().border_t(1).border_l(1).border_color(s.r.divider).text_size(s.ts(12.5)).line_height("18px").children(rows));
}

function imageChip(s, c, b) {
  const name = b.alt || b.url.split("/").pop() || b.url;
  return h_flex().child(h_flex().id(c.id()).flex_none().max_w(320).h(28).px(9).gap(6).items_center().rounded(s.rad(6)).border_1().border_dashed().border_color(s.r.inputBorder)
    .cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); c.md?.onLink?.(b.url, cx); })
    .child(svg("mods/herdr-gh-sync/icons/image.svg").size(13).flex_none().text_color(s.t.accent))
    .child(div().min_w(0).truncate().text_size(s.ts(12.5)).text_color(s.t.accent).child(name)));
}

function listEl(s, c, b, depth) {
  return v_flex().gap(4).children(b.items.map((it, n) => {
    let marker;
    if (it.type === "task") {
      const box = div().size(14).mt(3).flex_none().rounded(s.rad(4)).flex().items_center().justify_center().cursor_default();
      marker = div().w(20).flex_none().child(it.checked
        ? box.bg(s.t.accent).child(svg("mods/workspace-chrome/check.svg").size(10).text_color(s.t.accent_foreground))
        : box.border(1.5).border_color(s.r.inputBorder));
    } else if (b.ordered) marker = div().w(20).flex_none().pr(4).child(div().w(16).text_right().text_color(s.r.textMuted).child(`${(b.start ?? 1) + n}.`));
    else marker = div().w(20).flex_none().pl(4).text_color(s.r.textMuted).child(BULLETS[Math.min(depth, 2)]);
    return h_flex().items_start().w_full().child(marker).child(v_flex().flex_1().min_w(0).gap(4).children(blockEls(s, c, it.children, depth + 1, true)));
  }));
}

function details(s, c, b, depth) {
  const key = c.id();
  const open = !!c.md?.isOpen?.(key);
  return v_flex()
    .child(h_flex().id(key).h(24).gap(6).items_center().cursor_pointer().font_medium().on_click((_e, cx) => { cx.stop_propagation(); c.md?.toggle?.(key, cx); })
      .child(icon(s, open ? "chevron-down" : "chevron-right", 11, s.r.sec)).child(b.summary))
    .when(open, (x) => x.child(v_flex().pl(16).pt(4).children(blockEls(s, c, b.children, depth, false))));
}

/** tight: list item content, where paragraphs take no gap. */
function blockEls(s, c, blocks, depth = 0, tight = false) {
  return blocks.map((b, n) => {
    const first = n === 0, last = n === blocks.length - 1;
    const gap = tight || last ? 0 : 10;
    switch (b.type) {
      case "heading": {
        const h = HEAD[b.level];
        let el = div().w_full().mt(first ? 0 : h.mt).mb(last ? 0 : h.mb).text_size(s.ts(h.size)).line_height(h.line).font_semibold()
          .when(Boolean(h.muted), (x) => x.text_color(s.r.textMuted)).child(textRow(s, c, b.children));
        if (h.rule) el = el.pb(h.rule).border_b(1).border_color(s.r.divider);
        return el;
      }
      case "paragraph": return div().w_full().mb(gap).child(textRow(s, c, b.children));
      case "code": return div().w_full().mb(gap).child(codeBlock(s, c, b));
      case "quote": return v_flex().w_full().mb(gap).pl(12).border_l(3).border_color(s.r.inputBorder).text_color(s.r.textMuted).children(blockEls(s, c, b.children, depth, false));
      case "list": return div().w_full().mb(gap).child(listEl(s, c, b, depth));
      case "hr": return div().w_full().h(1).my(14).flex_none().bg(s.r.divider);
      case "table": return div().w_full().mb(gap).child(table(s, c, b));
      case "image": return div().w_full().mb(gap).child(imageChip(s, c, b));
      case "details": return div().w_full().mb(gap).child(details(s, c, b, depth));
      default: return div();
    }
  });
}

/**
 * The markdown body. md: { me, repo, refTitle(n), onRef(n, cx), onLink(url, cx), isOpen(key), toggle(key, cx) }.
 * Body text 13, line "20px", foreground.
 */
export function markdown(s, id, text, md) {
  let n = 0;
  const c = { md, id: () => `${id}-${n++}` };
  return v_flex().w_full().min_w(0).text_size(s.ts(13)).line_height("20px").text_color(s.r.text).children(blockEls(s, c, parsed(String(text ?? ""))));
}
