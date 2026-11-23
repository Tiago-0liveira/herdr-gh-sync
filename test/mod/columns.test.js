import { expect, test } from "bun:test";
import { DEFAULT_LAYOUT, beginDrag, cancelDrag, dragTo, endDrag, headerClick, layoutColumns, moveTo, dropSlot, parseLayout, resetWidth, resizeTo } from "../../mod/lib/columns.js";
import { parseSort } from "../../mod/lib/sort.js";

const ids = (r) => r.columns.map((c) => c.id);
const L = (o = {}) => parseLayout({ ...DEFAULT_LAYOUT, ...o });
const PRI = parseSort("priority:asc"), BOARD = parseSort("board");

test("default layout matches §6a", () => {
  expect(ids(layoutColumns(1200, DEFAULT_LAYOUT, BOARD))).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(ids(layoutColumns(1200, DEFAULT_LAYOUT, PRI))).toEqual(["num", "title", "sort", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(ids(layoutColumns(790, DEFAULT_LAYOUT, BOARD))).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress", "add"]);
  const r = layoutColumns(1200, DEFAULT_LAYOUT, BOARD);
  expect(r.columns.map((c) => c.width)).toEqual([40, 1200 - (40 + 200 + 48 + 132 + 88 + 156 + 156 + 36), 200, 48, 132, 88, 156, 156, 36]);
  expect(r.contentWidth).toBe(1200);
  const n = layoutColumns(640, DEFAULT_LAYOUT, BOARD).columns;
  expect(n.find((c) => c.id === "assignees")).toMatchObject({ label: "Who", width: 48, resizable: false });
  expect(n.find((c) => c.id === "progress")).toMatchObject({ width: 96, mode: "compact", resizable: false });
});
test("widths and overflow", () => {
  const r = layoutColumns(1300, L({ widths: { progress: 260, assignees: 220 } }), BOARD);
  expect(r.titleWidth).toBe(280);
  expect(r.contentWidth).toBe(40 + 280 + 200 + 220 + 132 + 240 + 236 + 260 + 36);
  expect(r.columns.find((c) => c.id === "status").x).toBe(40 + 280 + 200 + 220);
  expect(parseLayout({ v: 1, order: [], widths: { status: 9999, prs: 3 }, titleMin: 5 }).widths).toEqual({ status: 480, prs: 60 });
});
test("narrow rules over a custom layout", () => {
  const lay = L({ order: ["prs", "status", "assignees", "progress", "sort", "agent"], widths: { prs: 200, progress: 300 } });
  expect(ids(layoutColumns(790, lay, BOARD))).toEqual(["num", "title", "local", "status", "assignees", "progress", "agent", "add"]);
  expect(layoutColumns(700, lay, BOARD).columns.find((c) => c.id === "progress").width).toBe(96);
  expect(layoutColumns(1300, lay, BOARD).columns.find((c) => c.id === "prs")).toMatchObject({ width: 200, mode: "full" });
  expect(layoutColumns(1200, lay, BOARD).columns.find((c) => c.id === "prs")).toMatchObject({ width: 156, mode: "compact", resizable: false });
});
test("a hidden column keeps its slot", () => {
  const lay = L({ order: ["assignees", "sort", "status", "prs", "progress"] });
  expect(ids(layoutColumns(1200, lay, BOARD))).toEqual(["num", "title", "local", "assignees", "status", "prs", "progress", "agent", "add"]);
  expect(ids(layoutColumns(1200, lay, PRI))).toEqual(["num", "title", "local", "assignees", "sort", "status", "prs", "progress", "agent", "add"]);
});
test("move keeps pins", () => {
  const cols = layoutColumns(1200, DEFAULT_LAYOUT, BOARD).columns;
  expect(moveTo(DEFAULT_LAYOUT, "status", 0, cols).order).toEqual(["sort", "status", "local", "assignees", "agent", "prs", "progress"]);
  expect(moveTo(DEFAULT_LAYOUT, "assignees", 6, cols).order).toEqual(["sort", "local", "status", "agent", "prs", "progress", "assignees"]);
  expect(moveTo(DEFAULT_LAYOUT, "title", 2, cols)).toEqual(DEFAULT_LAYOUT);
});
test("drop slot from x", () => {
  const cols = layoutColumns(1200, DEFAULT_LAYOUT, BOARD).columns; // title 344 → movables start at x 384
  expect(dropSlot(cols, 0)).toBe(0);
  expect(dropSlot(cols, 400)).toBe(0);
  expect(dropSlot(cols, 384 + 200 + 10)).toBe(1);
  expect(dropSlot(cols, 99999)).toBe(6);
});
test("header click", () => {
  expect(headerClick(BOARD, DEFAULT_LAYOUT, "prs")).toEqual({ sort: { key: "prs", dir: "asc" } });
  expect(headerClick(parseSort("prs:asc"), DEFAULT_LAYOUT, "prs")).toEqual({ sort: { key: "prs", dir: "desc" } });
  expect(headerClick(PRI, DEFAULT_LAYOUT, "sort")).toEqual({ sort: { key: "priority", dir: "desc" } });
  expect(headerClick(BOARD, DEFAULT_LAYOUT, "progress")).toEqual({ sort: { key: "progress", dir: "desc" } });
  expect(headerClick(BOARD, DEFAULT_LAYOUT, "status").layout.statusDir).toBe("desc");
  expect(headerClick(BOARD, DEFAULT_LAYOUT, "add")).toEqual({});
});
test("parseLayout falls back", () => {
  for (const v of [undefined, null, 3, "x", { v: 2 }]) expect(parseLayout(v)).toEqual(DEFAULT_LAYOUT);
  expect(parseLayout({ v: 1, order: ["bogus", "status"], widths: {} }).order).toEqual(["local", "status", "sort", "assignees", "agent", "prs", "progress"]);
});
test("resize and reset", () => {
  expect(resizeTo(DEFAULT_LAYOUT, "title", 400).titleMin).toBe(400);
  expect(resizeTo(DEFAULT_LAYOUT, "status", 20).widths.status).toBe(60);
  expect(resetWidth(resizeTo(DEFAULT_LAYOUT, "status", 200), "status").widths).toEqual({});
});

const cols = layoutColumns(1200, DEFAULT_LAYOUT, BOARD).columns;
test("click vs drag", () => {
  const d = beginDrag("move", "prs", 900, cols);
  expect(endDrag(dragTo(d, 902, DEFAULT_LAYOUT, cols).drag, 902, DEFAULT_LAYOUT, cols, BOARD)).toEqual({ sort: { key: "prs", dir: "asc" } });
  const r = beginDrag("resize", "status", 900, cols);
  expect(endDrag(r, 902, DEFAULT_LAYOUT, cols, BOARD)).toEqual({});
});
test("a live resize previews and then saves once", () => {
  const d = beginDrag("resize", "status", 900, cols);
  const m = dragTo(d, 940, DEFAULT_LAYOUT, cols);
  expect(m.drag.live).toBe(true);
  expect(m.layout.widths.status).toBe(172);
  expect(endDrag(m.drag, 960, DEFAULT_LAYOUT, cols, BOARD).layout.widths.status).toBe(192);
});
test("a live move drops at the slot", () => {
  const d = beginDrag("move", "progress", 1100, cols);
  const m = dragTo(d, 390, DEFAULT_LAYOUT, cols);
  expect(m.drag.slot).toBe(0);
  expect(endDrag(m.drag, 390, DEFAULT_LAYOUT, cols, BOARD).layout.order.slice(0, 2)).toEqual(["sort", "progress"]);
});
test("double-click resets the width", () => {
  expect(beginDrag("resize", "status", 900, cols, 2)).toEqual({ reset: "status" });
});
test("a stale drag is cancelled by the next press", () => {
  expect(cancelDrag()).toBeNull();
});
test("dragging a pinned header changes nothing; a click on it sorts", () => {
  const d = beginDrag("move", "title", 100, cols);
  const m = dragTo(d, 500, DEFAULT_LAYOUT, cols);
  expect(endDrag(m.drag, 500, DEFAULT_LAYOUT, cols, BOARD)).toEqual({});
  expect(endDrag(beginDrag("move", "num", 10, cols), 11, DEFAULT_LAYOUT, cols, BOARD)).toEqual({ sort: { key: "number", dir: "asc" } });
});

test("Title's handle only raises the minimum past the room it already fills", () => {
  const wide = layoutColumns(1856, DEFAULT_LAYOUT, BOARD).columns; // Title fills 648
  const drag = (dx) => { const d = beginDrag("resize", "title", 1000, wide); const m = dragTo(d, 1000 + dx, DEFAULT_LAYOUT, wide); return endDrag(m.drag, 1000 + dx, DEFAULT_LAYOUT, wide, BOARD).layout; };
  expect(drag(-100).titleMin).toBe(280); // inside the fill: nothing to force, the minimum stays
  expect(drag(+200).titleMin).toBe(800); // 848 is past the fill: capped at 800
  const at = layoutColumns(1200, DEFAULT_LAYOUT, BOARD).columns; // Title fills 344
  const d = beginDrag("resize", "title", 1000, at);
  expect(endDrag(dragTo(d, 1060, DEFAULT_LAYOUT, at).drag, 1060, DEFAULT_LAYOUT, at, BOARD).layout.titleMin).toBe(404);
  const high = parseLayout({ ...DEFAULT_LAYOUT, titleMin: 600 });
  const hc = layoutColumns(1856, high, BOARD).columns; // fill 648 > 600
  const h = beginDrag("resize", "title", 1000, hc);
  expect(endDrag(dragTo(h, 800, high, hc).drag, 800, high, hc, BOARD).layout.titleMin).toBe(448); // lowered within the fill
});

test("a pinned header never shows a drop slot", () => {
  for (const id of ["num", "title", "add"]) {
    const d = beginDrag("move", id, 300, cols);
    expect(dragTo(d, 700, DEFAULT_LAYOUT, cols).drag.slot).toBeNull();
  }
});

test("layoutColumns shows Agent after Status at 240 px, compact 88 below 1240", () => {
  const a = layoutColumns(1500, DEFAULT_LAYOUT, BOARD).columns.map((c) => c.id); expect(a.indexOf("agent")).toBe(a.indexOf("status") + 1);
  expect(layoutColumns(1500, DEFAULT_LAYOUT, BOARD).columns.find((c) => c.id === "agent")).toMatchObject({ label: "Agent", width: 240, mode: "full" });
  expect(layoutColumns(1239, DEFAULT_LAYOUT, BOARD).columns.find((c) => c.id === "agent")).toMatchObject({ width: 88, mode: "compact", resizable: false });
  expect(layoutColumns(760, DEFAULT_LAYOUT, BOARD).columns.find((c) => c.id === "agent")).toMatchObject({ width: 88, mode: "compact", resizable: false });
});
test("parseLayout appends agent to a layout saved before it existed", () => { expect(parseLayout({ v: 1, order: ["status", "assignees"] }).order).toContain("agent"); });
test("a header click on Agent sorts by agent", () => { expect(headerClick(BOARD, DEFAULT_LAYOUT, "agent")).toEqual({ sort: { key: "agent", dir: "desc" } }); });

test("v2.6 layout", () => {
  const a = layoutColumns(1498, DEFAULT_LAYOUT, BOARD);
  expect(ids(a)).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(a.columns.map((c) => c.width)).toEqual([40, 290, 200, 168, 132, 240, 236, 156, 36]);
  const b = layoutColumns(1018, DEFAULT_LAYOUT, BOARD), col = (r, id) => r.columns.find((c) => c.id === id);
  expect(col(b, "assignees")).toMatchObject({ width: 48, mode: "avatar", label: "Who" });
  expect(col(b, "agent")).toMatchObject({ width: 88, mode: "compact" });
  expect(col(b, "prs")).toMatchObject({ width: 156, mode: "compact" });
  expect(col(b, "local")).toMatchObject({ width: 200, mode: "full", label: "Local" });
  expect(b.titleWidth).toBe(280); expect(b.contentWidth).toBe(1136);
  expect(col(layoutColumns(900, DEFAULT_LAYOUT, BOARD), "local")).toMatchObject({ width: 104, mode: "compact", resizable: false });
  expect(ids(layoutColumns(760, DEFAULT_LAYOUT, BOARD))).not.toContain("prs");
  for (const T of [760, 640, 400]) expect(ids(layoutColumns(T, DEFAULT_LAYOUT, BOARD))).toContain("local");
  expect(col(layoutColumns(1498, L({ widths: { prs: 380 } }), BOARD), "prs").mode).toBe("words");
  expect(col(layoutColumns(1498, L({ widths: { prs: 150 } }), BOARD), "prs")).toMatchObject({ mode: "compact", width: 150, resizable: true });
  expect(col(a, "prs").mode).toBe("full");
  expect(col(a, "local").resizable).toBe(true);
  expect(headerClick(BOARD, DEFAULT_LAYOUT, "local")).toEqual({ sort: { key: "local", dir: "desc" } });
});
test("adds local first", () => {
  const l = parseLayout({ v: 1, order: ["status", "assignees", "prs", "agent", "progress", "sort"], widths: { status: 150 } });
  expect(l.order).toEqual(["local", "status", "assignees", "prs", "agent", "progress", "sort"]);
  expect(l.widths).toEqual({ status: 150 });
  expect(parseLayout({ v: 1, order: ["status", "local", "sort"] }).order.slice(0, 3)).toEqual(["status", "local", "sort"]);
});
