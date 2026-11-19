import { expect, test } from "bun:test";
import { breakpoint, columns, fitRow, heightMode, unzoom, NEVER_DROP, DROP_ORDER, screenBreakpoint } from "../../mod/lib/layout.js";

test.each([[200, "narrow"], [299, "narrow"], [300, "default"], [340, "default"], [459, "default"], [460, "wide"], [759, "wide"], [760, "board"], [1680, "board"]])("breakpoint(%i) = %s", (w, b) => expect(breakpoint(w)).toBe(b));
test.each([[900, "full"], [420, "full"], [419, "short"], [260, "short"], [259, "tiny"]])("heightMode(%i) = %s", (h, m) => expect(heightMode(h)).toBe(m));

test("five columns at 1680 clamp to 300", () => expect(columns(1680, 5)).toEqual({ width: 300, scroll: false }));
test("five columns at 1100 are 240 and scroll", () => expect(columns(1100, 5)).toEqual({ width: 240, scroll: true }));
test("five columns at 1200 share the width", () => expect(columns(1200, 5)).toEqual({ width: 230, scroll: false }));
test("columns never go under 220 without scrolling", () => expect(columns(1148, 5)).toEqual({ width: 220, scroll: false }));

const parts = [
  { key: "id", w: 34 }, { key: "worker", w: 90 }, { key: "priority", w: 18 }, { key: "progress", w: 40 },
  { key: "size", w: 22 }, { key: "age", w: 20 }, { key: "parent", w: 90 }, { key: "labels", w: 80 },
  { key: "sync", w: 12 }, { key: "errorPill", w: 14 },
];
const total = (ps) => ps.reduce((n, p) => n + p.w, 0) + 6 * (ps.length - 1);

test("everything fits: nothing drops", () => {
  expect(fitRow("wide", parts, total(parts))).toEqual({ shown: parts.map((p) => p.key), dropped: [] });
});

test("labels drop first and the sync glyph never drops", () => {
  const r = fitRow("wide", parts, total(parts) - 10);
  expect(r.dropped).toEqual(["labels"]);
  const tiny = fitRow("wide", parts, 0);
  for (const k of NEVER_DROP) expect(tiny.shown).toContain(k);
  expect(tiny.dropped).toEqual(DROP_ORDER.filter((k) => parts.some((p) => p.key === k)));
});

test("the drop order is labels, parent, age, size, progress, priority, worker, avatar", () => {
  expect(DROP_ORDER).toEqual(["labels", "parent", "age", "size", "progress", "priority", "worker", "avatar"]);
  const r = fitRow("default", parts, total(parts) - 229);
  expect(r.dropped).toEqual(["labels", "parent", "age", "size"]);
});

test("P0 survives when priority drops", () => {
  const p0 = parts.map((p) => (p.key === "priority" ? { ...p, p0: true } : p));
  const r = fitRow("default", p0, 0);
  expect(r.shown).toContain("priority");
  expect(r.dropped).not.toContain("priority");
});

test("a dropped Worker chip becomes a dot", () => {
  const r = fitRow("default", parts, 0);
  expect(r.dropped).toContain("worker");
  expect(r.shown).toContain("workerDot");
});

test("narrow keeps only the never-drop parts and the worker dot", () => {
  const r = fitRow("narrow", parts, 10_000);
  expect(r.shown.sort()).toEqual(["errorPill", "id", "sync", "workerDot"]);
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
