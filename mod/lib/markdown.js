// GitHub-flavored markdown → a block tree (pane-design.md §8a). TextView.markdown takes no theme
// colors, so mod/ui/markdown.js draws this tree with GPUI elements. Pure, no Node APIs.
//
// Blocks: heading{level, children} · paragraph{children} · code{lang, text} · quote{children}
//   · list{ordered, start, items: (item | task{checked}){children}} · hr · table{align, rows} · image{alt, url}
//   · details{summary, children}
// Inline: text{text} · strong · em · del {children} · code{text} · link{url, children} · image{alt, url}
//   · mention{login} · ref{number, repo} · br

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const SETEXT1 = /^ {0,3}=+[ \t]*$/, SETEXT2 = /^ {0,3}-+[ \t]*$/;
const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const DETAILS = /^\s*<details(\s[^>]*)?>/i;
const IMAGE_ONLY = /^\s*!\[([^\]]*)\]\(\s*<?([^\s>)]+)>?(?:\s+"[^"]*")?\s*\)\s*$/;

const indentOf = (l) => { let n = 0; for (const c of l) { if (c === " ") n++; else if (c === "\t") n += 4 - (n % 4); else break; } return n; };
const dropIndent = (l, k) => { let n = 0, i = 0; while (i < l.length && n < k && (l[i] === " " || l[i] === "\t")) { n += l[i] === "\t" ? 4 - (n % 4) : 1; i++; } return l.slice(i); };

/** HTML comments are hidden (hub markers live in them); fenced code keeps them. */
function stripComments(lines) {
  const out = [];
  let fence = null, inComment = false;
  for (const line of lines) {
    if (!inComment) {
      const f = FENCE.exec(line);
      if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null; out.push(line); continue; }
      if (f && !(f[1][0] === "`" && f[2].includes("`"))) { fence = f[1]; out.push(line); continue; }
    }
    let rest = line, kept = "", touched = false;
    while (rest) {
      if (inComment) {
        const e = rest.indexOf("-->");
        touched = true;
        if (e < 0) { rest = ""; break; }
        rest = rest.slice(e + 3); inComment = false;
      } else {
        const s = rest.indexOf("<!--");
        if (s < 0) { kept += rest; break; }
        kept += rest.slice(0, s); rest = rest.slice(s + 4); inComment = true; touched = true;
      }
    }
    if (touched && !kept.trim()) continue;
    out.push(kept);
  }
  return out;
}

const isTableStart = (lines, i) => i + 1 < lines.length && lines[i].includes("|") && lines[i + 1].includes("|") && DELIM.test(lines[i + 1]);

function startsBlock(lines, i) {
  const l = lines[i];
  return FENCE.test(l) || ATX.test(l) || HR.test(l) || QUOTE.test(l) || LIST.test(l) || DETAILS.test(l) || isTableStart(lines, i);
}

function splitRow(line) {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => c.trim());
}

const alignOf = (c) => (/^:-+:$/.test(c) ? "center" : /^-+:$/.test(c) ? "right" : /^:-+$/.test(c) ? "left" : null);

function parseList(lines, i, out) {
  const first = LIST.exec(lines[i]);
  const ordered = /\d/.test(first[2]);
  const kindOf = (m) => (/\d/.test(m[2]) ? `n${m[2].slice(-1)}` : m[2]);
  const kind = kindOf(first), base = first[1].length;
  const list = { type: "list", ordered, start: ordered ? parseInt(first[2], 10) : null, items: [] };
  while (i < lines.length) {
    // A blank line between two items keeps one list.
    if (!lines[i].trim()) {
      let j = i; while (j < lines.length && !lines[j].trim()) j++;
      const m = j < lines.length && LIST.exec(lines[j]);
      if (m && kindOf(m) === kind && m[1].length <= base + 1) { i = j; continue; }
      break;
    }
    const m = LIST.exec(lines[i]);
    if (!m || kindOf(m) !== kind || m[1].length > base + 1 || HR.test(lines[i])) break;
    const gap = m[3] ? (m[3].length > 4 ? 1 : m[3].length) : 1;
    const contentIndent = m[1].length + m[2].length + gap;
    const item = [m[4] ?? ""];
    i++;
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) {
        let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && indentOf(lines[j]) >= contentIndent) { for (let k = i; k < j; k++) item.push(""); i = j; continue; }
        break;
      }
      if (indentOf(l) >= contentIndent) { item.push(dropIndent(l, contentIndent)); i++; continue; }
      if (startsBlock(lines, i)) break;
      item.push(l.trim()); i++; // lazy continuation of the item's paragraph
    }
    const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(item[0]);
    if (task) item[0] = item[0].slice(task[0].length);
    list.items.push(task ? { type: "task", checked: task[1] !== " ", children: blocks(item) } : { type: "item", checked: null, children: blocks(item) });
  }
  out.push(list);
  return i;
}

function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m = FENCE.exec(line);
    if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      const fence = m[1], body = [];
      i++;
      while (i < lines.length) {
        const f = FENCE.exec(lines[i]);
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) { i++; break; }
        body.push(lines[i]); i++;
      }
      out.push({ type: "code", lang: m[2].trim().split(/\s+/)[0] || null, text: body.join("\n") });
      continue;
    }
    if ((m = ATX.exec(line))) { out.push({ type: "heading", level: m[1].length, children: inline((m[2] ?? "").trim()) }); i++; continue; }
    if (HR.test(line)) { out.push({ type: "hr" }); i++; continue; }
    if (QUOTE.test(line)) {
      const inner = [];
      while (i < lines.length && QUOTE.test(lines[i])) { inner.push(lines[i].replace(QUOTE, "")); i++; }
      out.push({ type: "quote", children: blocks(inner) });
      continue;
    }
    if (LIST.test(line)) { i = parseList(lines, i, out); continue; }
    if (DETAILS.test(line)) {
      const got = [];
      let depth = 0;
      while (i < lines.length) {
        const l = lines[i]; got.push(l); i++;
        depth += (l.match(/<details(\s[^>]*)?>/gi) ?? []).length - (l.match(/<\/details>/gi) ?? []).length;
        if (depth <= 0) break;
      }
      let text = got.join("\n").replace(/^\s*<details(\s[^>]*)?>/i, "").replace(/<\/details>\s*$/i, "");
      const sm = /<summary>([\s\S]*?)<\/summary>/i.exec(text);
      if (sm) text = text.slice(0, sm.index) + text.slice(sm.index + sm[0].length);
      out.push({ type: "details", summary: sm ? sm[1].trim() : "Details", children: blocks(text.split("\n")) });
      continue;
    }
    if (isTableStart(lines, i)) {
      const head = splitRow(line), align = splitRow(lines[i + 1]).map(alignOf);
      const n = head.length;
      const fit = (cells) => Array.from({ length: n }, (_, k) => inline(cells[k] ?? ""));
      const rows = [fit(head)];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) { rows.push(fit(splitRow(lines[i]))); i++; }
      out.push({ type: "table", align: align.slice(0, n).concat(Array(Math.max(0, n - align.length)).fill(null)), rows });
      continue;
    }
    // A paragraph: until a blank line or another block; a setext underline makes it a heading.
    const para = [line.trim()];
    i++;
    let heading = 0;
    while (i < lines.length && lines[i].trim()) {
      if (SETEXT1.test(lines[i])) { heading = 1; i++; break; }
      if (SETEXT2.test(lines[i])) { heading = 2; i++; break; }
      if (startsBlock(lines, i)) break;
      para.push(lines[i].trim()); i++;
    }
    if (heading) { out.push({ type: "heading", level: heading, children: inline(para.join(" ")) }); continue; }
    const img = para.length === 1 && IMAGE_ONLY.exec(para[0]);
    if (img) { out.push({ type: "image", alt: img[1], url: img[2] }); continue; }
    out.push({ type: "paragraph", children: inline(para.join("\n")) });
  }
  return out;
}

// ------------------------------------------------------------------ inline

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const WORDISH = /[\w\-/.@#&]/;
const URL_RE = /(?:https?:\/\/|www\.)[^\s<]+/y;
const MENTION = /@([a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38})(?![\w-])/iy;
const REF = /#(\d+)(?![\w])/y;
const REPO_REF = /([\w.-]+\/[\w.-]+)#(\d+)(?![\w])/y;
const ISSUE_URL = /^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/?(?:#\S*)?$/;
const AUTOLINK = /<(https?:\/\/[^\s>]+)>/y;
const BR = /<br\s*\/?>/iy;

const sticky = (re, s, i) => { re.lastIndex = i; return re.exec(s); };

/** End of the backtick run starting at i, and where its matching run closes (or -1). */
function codeSpan(s, i) {
  let k = 0; while (s[i + k] === "`") k++;
  const ticks = "`".repeat(k);
  let j = s.indexOf(ticks, i + k);
  while (j >= 0 && (s[j + k] === "`")) { let e = j; while (s[e] === "`") e++; j = s.indexOf(ticks, e); }
  return { k, close: j };
}

/** Index of the closing delimiter `d` for an opener at i (skipping code spans and escapes), or -1. */
function findClose(s, from, d, single) {
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") { j++; continue; }
    if (c === "`") { const sp = codeSpan(s, j); if (sp.close >= 0) { j = sp.close + sp.k - 1; continue; } j += sp.k - 1; continue; }
    if (s.startsWith(d, j) && !/\s/.test(s[j - 1] ?? " ")) {
      if (single && s[j + 1] === d) { j++; continue; } // a ** inside *em*
      if (d[0] === "_" && /\w/.test(s[j + d.length] ?? "")) continue;
      return j;
    }
  }
  return -1;
}

function delimAt(s, i) {
  const c = s[i];
  if (c === "~") {
    if (s[i + 1] !== "~" || /\s/.test(s[i + 2] ?? " ")) return null;
    const j = findClose(s, i + 2, "~~", false);
    return j > i + 2 ? { node: { type: "del", children: inline(s.slice(i + 2, j)) }, end: j + 2 } : null;
  }
  if (c === "_" && /\w/.test(s[i - 1] ?? "")) return null;
  const k = s[i + 1] === c ? 2 : 1, d = c.repeat(k);
  if (/\s/.test(s[i + k] ?? " ")) return null;
  const j = findClose(s, i + k, d, k === 1);
  if (j <= i + k - 1 || j === i + k) return null;
  return { node: { type: k === 2 ? "strong" : "em", children: inline(s.slice(i + k, j)) }, end: j + k };
}

/** [text](url) at i (s[i] === "["): { text, url, end } or null. */
function linkAt(s, i) {
  let depth = 0, j = i;
  for (; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") { j++; continue; }
    if (c === "`") { const sp = codeSpan(s, j); if (sp.close >= 0) j = sp.close + sp.k - 1; else j += sp.k - 1; continue; }
    if (c === "[") depth++;
    else if (c === "]" && --depth === 0) break;
  }
  if (j >= s.length || s[j + 1] !== "(") return null;
  let p = 0, e = j + 1;
  for (; e < s.length; e++) { if (s[e] === "(") p++; else if (s[e] === ")" && --p === 0) break; }
  if (e >= s.length) return null;
  const m = /^\s*<?([^\s>]*)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/.exec(s.slice(j + 2, e));
  if (!m) return null;
  return { text: s.slice(i + 1, j), url: m[1], end: e + 1 };
}

/** Bare URLs drop trailing punctuation, and a ")" they don't open. */
function trimUrl(u) {
  let t = u.replace(/[.,:;!?'"*_~]+$/, "");
  while (t.endsWith(")") && (t.match(/\(/g) ?? []).length < (t.match(/\)/g) ?? []).length) t = t.slice(0, -1).replace(/[.,:;!?'"*_~]+$/, "");
  return t;
}

export function inline(src) {
  const out = [];
  let buf = "";
  const push = (node) => { if (buf) out.push({ type: "text", text: buf }); buf = ""; out.push(node); };
  const s = src;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\" && PUNCT.test(s[i + 1] ?? "")) { buf += s[i + 1]; i += 2; continue; }
    if (c === "\n") { push({ type: "br" }); i++; continue; }
    if (c === "`") {
      const sp = codeSpan(s, i);
      if (sp.close < 0) { buf += "`".repeat(sp.k); i += sp.k; continue; }
      let t = s.slice(i + sp.k, sp.close).replace(/\n/g, " ");
      if (t.length > 1 && t.startsWith(" ") && t.endsWith(" ") && t.trim()) t = t.slice(1, -1);
      push({ type: "code", text: t }); i = sp.close + sp.k; continue;
    }
    if (c === "*" || c === "_" || c === "~") {
      const r = delimAt(s, i);
      if (r) { push(r.node); i = r.end; continue; }
      let k = 0; while (s[i + k] === c) k++;
      buf += c.repeat(k); i += k; continue;
    }
    if (c === "!" && s[i + 1] === "[") {
      const r = linkAt(s, i + 1);
      if (r) { push({ type: "image", alt: plainText(inline(r.text)), url: r.url }); i = r.end; continue; }
    }
    if (c === "[") {
      const r = linkAt(s, i);
      if (r) { push({ type: "link", url: r.url, children: inline(r.text) }); i = r.end; continue; }
    }
    if (c === "<") {
      let m = sticky(AUTOLINK, s, i);
      if (m) { push({ type: "link", url: m[1], children: [{ type: "text", text: m[1] }] }); i += m[0].length; continue; }
      if ((m = sticky(BR, s, i))) { push({ type: "br" }); i += m[0].length; continue; }
    }
    const atStart = i === 0 || !WORDISH.test(s[i - 1]) || /\s/.test(s[i - 1]);
    if (atStart) {
      let m;
      if ((c === "h" || c === "w") && (m = sticky(URL_RE, s, i))) {
        const url = trimUrl(m[0]);
        const gh = ISSUE_URL.exec(url);
        push(gh ? { type: "ref", number: Number(gh[2]), repo: gh[1] } : { type: "link", url: url.startsWith("www.") ? `https://${url}` : url, children: [{ type: "text", text: url }] });
        i += url.length; continue;
      }
      if (c === "@" && (m = sticky(MENTION, s, i))) { push({ type: "mention", login: m[1] }); i += m[0].length; continue; }
      if (c === "#" && (m = sticky(REF, s, i))) { push({ type: "ref", number: Number(m[1]), repo: null }); i += m[0].length; continue; }
      if (/\w/.test(c) && (m = sticky(REPO_REF, s, i))) { push({ type: "ref", number: Number(m[2]), repo: m[1] }); i += m[0].length; continue; }
    }
    buf += c; i++;
  }
  if (buf) out.push({ type: "text", text: buf });
  return out;
}

/** The text of inline nodes or blocks, for tests, tooltips and image alts. */
export function plainText(nodes) {
  return (nodes ?? []).map((n) => {
    switch (n.type) {
      case "text": case "code": return n.text;
      case "br": return "\n";
      case "mention": return `@${n.login}`;
      case "ref": return `${n.repo ?? ""}#${n.number}`;
      case "image": return n.alt;
      default: return n.children ? plainText(n.children) : "";
    }
  }).join("");
}

export function parseMarkdown(text) {
  const lines = stripComments(String(text ?? "").replace(/\r\n?/g, "\n").split("\n"));
  return blocks(lines);
}
