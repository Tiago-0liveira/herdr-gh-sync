import { expect, test } from "bun:test";
import { parseMarkdown, plainText } from "../../mod/lib/markdown.js";

const one = (md) => parseMarkdown(md)[0];
const inl = (md) => one(md).children;

// ------------------------------------------------------------------ blocks (design §8a)

test("headings h1–h6, with closing hashes trimmed; '#5' without a space is a paragraph", () => {
  expect(parseMarkdown("# One\n## Two ##\n###### Six")).toEqual([
    { type: "heading", level: 1, children: [{ type: "text", text: "One" }] },
    { type: "heading", level: 2, children: [{ type: "text", text: "Two" }] },
    { type: "heading", level: 6, children: [{ type: "text", text: "Six" }] },
  ]);
  expect(one("#5 is done").type).toBe("paragraph");
});

test("setext headings", () => {
  expect(parseMarkdown("Title\n===\nSub\n---").map((b) => [b.type, b.level])).toEqual([["heading", 1], ["heading", 2]]);
});

test("paragraphs split on blank lines; a single newline is a line break", () => {
  const b = parseMarkdown("a\nb\n\nc");
  expect(b).toHaveLength(2);
  expect(b[0].children).toEqual([{ type: "text", text: "a" }, { type: "br" }, { type: "text", text: "b" }]);
});

test("a fence keeps # and - lines as code, with its language", () => {
  expect(parseMarkdown("```ts\n# not a heading\n- not a list\n```\nafter")).toEqual([
    { type: "code", lang: "ts", text: "# not a heading\n- not a list" },
    { type: "paragraph", children: [{ type: "text", text: "after" }] },
  ]);
  expect(one("~~~\nx\n~~~").type).toBe("code");
  expect(one("```\nunclosed\n# still code").text).toBe("unclosed\n# still code");
});

test("block quotes, nested", () => {
  const q = one("> outer\n> > inner");
  expect(q.type).toBe("quote");
  expect(q.children[0]).toEqual({ type: "paragraph", children: [{ type: "text", text: "outer" }] });
  expect(q.children[1].type).toBe("quote");
});

test("nested lists: bullets, numbers with their start, and a list inside an item", () => {
  const l = one("- a\n  - b\n    - c\n- d");
  expect(l).toMatchObject({ type: "list", ordered: false });
  expect(l.items).toHaveLength(2);
  const inner = l.items[0].children[1];
  expect(inner).toMatchObject({ type: "list", ordered: false });
  expect(inner.items[0].children[1]).toMatchObject({ type: "list" });
  expect(plainText(inner.items[0].children[1].items[0].children)).toBe("c");
  const o = one("3. three\n4. four");
  expect(o).toMatchObject({ type: "list", ordered: true, start: 3 });
  expect(o.items).toHaveLength(2);
});

test("task list items", () => {
  const l = one("- [x] done\n- [ ] todo\n- plain");
  expect(l.items.map((i) => [i.type, i.checked])).toEqual([["task", true], ["task", false], ["item", null]]);
  expect(plainText(l.items[0].children)).toBe("done");
});

test("horizontal rules", () => {
  expect(parseMarkdown("a\n\n---\n\n***").map((b) => b.type)).toEqual(["paragraph", "hr", "hr"]);
});

test("tables with alignment and header", () => {
  const t = one("| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n| x \\| y | | z |");
  expect(t.type).toBe("table");
  expect(t.align).toEqual(["left", "center", "right"]);
  expect(t.rows).toHaveLength(3);
  expect(plainText(t.rows[0][1])).toBe("b");
  expect(plainText(t.rows[2][0])).toBe("x | y");
});

test("an image alone is an image block; HTML comments are hidden; other HTML shows as text", () => {
  expect(one("![shot of it](https://x/y.png)")).toEqual({ type: "image", alt: "shot of it", url: "https://x/y.png" });
  expect(parseMarkdown("<!-- hub:c12 -->\nhi")).toEqual([{ type: "paragraph", children: [{ type: "text", text: "hi" }] }]);
  expect(parseMarkdown("<!--\nmulti\n-->")).toEqual([]);
  expect(plainText(inl("a <b>b</b>"))).toBe("a <b>b</b>");
});

test("details folds with its summary", () => {
  const d = one("<details>\n<summary>More</summary>\n\nhidden **text**\n</details>");
  expect(d).toMatchObject({ type: "details", summary: "More" });
  expect(d.children[0].type).toBe("paragraph");
});

// ------------------------------------------------------------------ inline

test("bold, italic, strike and inline code", () => {
  expect(inl("**b** *i* _j_ ~~s~~ `c`")).toEqual([
    { type: "strong", children: [{ type: "text", text: "b" }] }, { type: "text", text: " " },
    { type: "em", children: [{ type: "text", text: "i" }] }, { type: "text", text: " " },
    { type: "em", children: [{ type: "text", text: "j" }] }, { type: "text", text: " " },
    { type: "del", children: [{ type: "text", text: "s" }] }, { type: "text", text: " " },
    { type: "code", text: "c" },
  ]);
});

test("code inside bold", () => {
  expect(inl("**bold with `code`**")).toEqual([{ type: "strong", children: [{ type: "text", text: "bold with " }, { type: "code", text: "code" }] }]);
});

test("snake_case and a lone * stay text", () => {
  expect(inl("snake_case_name and 2 * 3")).toEqual([{ type: "text", text: "snake_case_name and 2 * 3" }]);
});

test("links, autolinks and bare URLs (trailing punctuation left out)", () => {
  expect(inl("[docs](https://a.b/c)")).toEqual([{ type: "link", url: "https://a.b/c", children: [{ type: "text", text: "docs" }] }]);
  expect(inl("see https://example.com/x.")).toEqual([{ type: "text", text: "see " }, { type: "link", url: "https://example.com/x", children: [{ type: "text", text: "https://example.com/x" }] }, { type: "text", text: "." }]);
  expect(inl("<https://a.b>")[0]).toMatchObject({ type: "link", url: "https://a.b" });
});

test("mentions and refs at word boundaries, never inside a word or code", () => {
  expect(inl("@alex fixed #12")).toEqual([{ type: "mention", login: "alex" }, { type: "text", text: " fixed " }, { type: "ref", number: 12, repo: null }]);
  expect(inl("a#12 and mail@x.com")).toEqual([{ type: "text", text: "a#12 and mail@x.com" }]);
  expect(inl("`#12`")).toEqual([{ type: "code", text: "#12" }]);
  expect(inl("(#3)")).toEqual([{ type: "text", text: "(" }, { type: "ref", number: 3, repo: null }, { type: "text", text: ")" }]);
});

test("owner/repo#n and issue URLs become refs", () => {
  expect(inl("o/r#7")).toEqual([{ type: "ref", number: 7, repo: "o/r" }]);
  expect(inl("https://github.com/o/r/issues/9")).toEqual([{ type: "ref", number: 9, repo: "o/r" }]);
});

test("backslash escapes", () => {
  expect(inl("\\*not em\\* \\#1")).toEqual([{ type: "text", text: "*not em* #1" }]);
});

// ------------------------------------------------------------------ robustness (Review Focus 2)

test("a CRLF body parses like an LF one (#9)", () => {
  expect(parseMarkdown("# T\r\n\r\n- a\r\n- b\r\n```\r\nx\r\n```")).toEqual(parseMarkdown("# T\n\n- a\n- b\n```\nx\n```"));
});

test("a 2,000-line body parses in under 50 ms", () => {
  const chunk = ["## Section", "Some **bold** text with `code`, a link https://x.y/z and #12.", "- item one", "  - nested *em*", "1. first", "", "```js", "const a = 1; // # - *", "```", "> quote", "| a | b |", "|---|---|", "| 1 | 2 |", "", "- [ ] task", "---", "Paragraph line", "continues here @alex", "", ""];
  const body = Array.from({ length: 100 }, () => chunk.join("\n")).join("\n");
  expect(body.split("\n").length).toBeGreaterThanOrEqual(2000);
  parseMarkdown(body); // warm up
  const t0 = performance.now();
  const blocks = parseMarkdown(body);
  expect(performance.now() - t0).toBeLessThan(50);
  expect(blocks.filter((b) => b.type === "code")).toHaveLength(100);
});
