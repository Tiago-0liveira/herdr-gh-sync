import { expect, test } from "bun:test";
import { breakpoint, columns, fitRow, heightMode, unzoom, NEVER_DROP, DROP_ORDER, screenBreakpoint } from "../../mod/lib/layout.js";

test.each([[200, "narrow"], [299, "narrow"], [300, "default"], [340, "default"], [459, "default"], [460, "wide"], [759, "wide"], [760, "board"], [1680, "board"]])("breakpoint(%i) = %s", (w, b) => expect(breakpoint(w)).toBe(b));
test.each([[900, "full"], [420, "full"], [419, "short"], [260, "short"], [259, "tiny"]])("heightMode(%i) = %s", (h, m) => expect(heightMode(h)).toBe(m));

const G = 8, P = 8;
const filled = (A, c) => c.widths.reduce((n, w) => n + w, 0) + (c.widths.length - 1) * G + 2 * P + 2 * c.lead;
test.each([[990, 4], [1386, 5], [1500, 5], [1148, 5], [2400, 5], [1201, 3]])("columns fill %i px exactly with %i columns (no empty space)", (A, n) => {
  const c = columns(A, n);
  expect(c.scroll).toBe(false);
  expect(c.widths).toHaveLength(n);
  expect(filled(A, c)).toBe(A);
  for (const w of c.widths) expect(w).toBeGreaterThanOrEqual(220);
});
test("the last column takes the rounding remainder; the others share the floor", () => {
  const c = columns(1201, 3);
  expect(c.widths).toEqual([389, 389, 391]);
  expect(c.lead).toBe(0);
});
test("a very wide area caps columns at 480 and centers the leftover rather than leaving it on the right", () => {
  const c = columns(2400, 3);
  expect(c.widths).toEqual([480, 480, 480]);
  expect(c.lead).toBe((2400 - 16 - 16 - 1440) / 2);
});
test("scroll is true exactly when a column would fall below 220; then every column is 220", () => {
  const need = (n) => n * 220 + (n - 1) * G + 2 * P;
  expect(columns(need(5), 5).scroll).toBe(false);
  expect(columns(need(5) - 1, 5)).toEqual({ widths: [220, 220, 220, 220, 220], width: 220, scroll: true, lead: 0 });
  expect(columns(990, 5).scroll).toBe(true);
});
test("the board copy at the author's 1386 device px / zoom 1.4 = 990 logical px scrolls 5 columns and has no detail pane", () => {
  const w = unzoom(1386, 1.4, false);
  expect(Math.round(w)).toBe(990);
  expect(columns(w, 5).scroll).toBe(true);
  expect(columns(w, 4).scroll).toBe(false);
});

test("folded columns take 96 px each and their gaps; the unfolded ones share the rest", () => {
  const c = columns(1500, 5, { folded: 2 }); // 7 columns, 2 of them folded
  const inner = 1500 - 16 - 8 * 6 - 96 * 2;
  expect(c.scroll).toBe(false);
  expect(c.widths.reduce((n, w) => n + w, 0)).toBe(inner);
  expect(columns(1000, 5, { folded: 2 })).toMatchObject({ width: 220, scroll: true });
  expect(columns(1200, 5)).toEqual(columns(1200, 5, { folded: 0 }));
});

const parts = [
  { key: "id", w: 34 }, { key: "worker", w: 90 }, { key: "progress", w: 40 },
  { key: "age", w: 20 }, { key: "parent", w: 90 }, { key: "labels", w: 80 },
];
const total = (ps) => ps.reduce((n, p) => n + p.w, 0) + 6 * (ps.length - 1);

test("everything fits: nothing drops", () => {
  expect(fitRow("wide", parts, total(parts))).toEqual({ shown: parts.map((p) => p.key), dropped: [] });
});

test("only the id never drops: there is no sync glyph or error pill any more", () => {
  expect(NEVER_DROP).toEqual(["id"]);
});

test("labels drop first and the id never drops", () => {
  const r = fitRow("wide", parts, total(parts) - 10);
  expect(r.dropped).toEqual(["labels"]);
  const tiny = fitRow("wide", parts, 0);
  for (const k of NEVER_DROP) expect(tiny.shown).toContain(k);
  expect(tiny.dropped).toEqual(DROP_ORDER.filter((k) => parts.some((p) => p.key === k)));
});

test("the drop order is review, labels, parent, age, progress, worker (or the agent stack in its place), step, avatar", () => {
  expect(DROP_ORDER).toEqual(["review", "labels", "parent", "age", "progress", "worker", "agents", "step", "avatar"]);
  const r = fitRow("default", parts, total(parts) - 200);
  expect(r.dropped).toEqual(["labels", "parent", "age"]);
});

test("priority and Size are gone: a part carrying them has no special keep rule", () => {
  expect(DROP_ORDER).not.toContain("priority");
  expect(DROP_ORDER).not.toContain("size");
});

test("a dropped Worker chip becomes a dot", () => {
  const r = fitRow("default", parts, 0);
  expect(r.dropped).toContain("worker");
  expect(r.shown).toContain("workerDot");
});

test("narrow keeps only the never-drop parts and the worker dot", () => {
  const r = fitRow("narrow", parts, 10_000);
  expect(r.shown.sort()).toEqual(["id", "workerDot"]);
});

test("unzoom divides only when the width doesn't include zoom", () => {
  expect(unzoom(408, 1.2, true)).toBe(408);
  expect(unzoom(408, 1.2, false)).toBe(340);
  expect(unzoom(340, undefined, false)).toBe(340);
});

test("the panel's list never turns into columns, but its issue page still gets the wide GitHub layout", () => {
  expect(screenBreakpoint(1200, "main", "board")).toBe("wide");
  expect(screenBreakpoint(1200, "main", "issue")).toBe("board");
  expect(screenBreakpoint(400, "main", "board")).toBe("default");
  expect(screenBreakpoint(1200, "split", "issue")).toBe("board");
  expect(screenBreakpoint(1200, "board", "board")).toBe("board");
});
