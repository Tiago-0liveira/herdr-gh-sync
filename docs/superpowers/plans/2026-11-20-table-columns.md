# Table Columns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Columns in the Board tab's Table can be resized by dragging their edge, moved by dragging their header (`#` and Title pinned left, `+` pinned right), and sorted by clicking their header (a second click flips the direction; Status flips its group order).

**Architecture:** A pure module `mod/lib/columns.js` owns the layout. It covers the saved order and widths, the §6a drop/compact rules, the move and resize math, the header-click → sort mapping, and a small drag state machine. `tableView` takes the layout. `mod/ui/table.js` only draws it and forwards mouse events. During a drag the layout lives in pane state, and it's saved on mouse-up with `setShared`, as `tableFolds` is.

**Tech Stack:** Plain JS on Herdr gpui-kit/gpui-base (`mod/`), `bun:test`, `bun run check`.

**Spec:** `docs/superpowers/specs/2026-11-20-table-columns-design.md`. Design: `#artboard-V2TableColumns` on https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU. Builds on the sort options (`docs/superpowers/plans/2026-11-20-sort-options.md`, done).

## Global Constraints
- No network; no hub or API change. Tests never touch GitHub.
- `#` and Title are pinned left, and `+` is pinned right. Every other visible column is movable.
- Default widths (§6a): `num` 40, `sort` 104, `assignees` 168 (avatar mode 48, fixed), `status` 132, `prs` 120, `progress` 156 (compact 96, fixed), `add` 36.
- Limits: resizable columns 60–480; Title's minimum (`titleMin`) 280–800, default 280.
- The §6a drop rules apply first, on `T`: `#` only at T ≥ 680; Assignees in avatar mode below 680; `prs` only at T ≥ 940; Sub-issues compact below 800; the sort column only at T ≥ 1040. A dropped column keeps its saved width and slot.
- Title width = `max(titleMin, T − Σ others)`. `contentWidth = Σ others + Title`. When it's more than T, header and body scroll sideways together.
- Click versus drag: less than **4 px** of movement between press and release is a click.
- Saved as `setShared(personal("tableLayout", cfg, me), { v: 1, order, widths, titleMin, statusDir })`. Signed out: kept in memory. Malformed → default, never throws. **Never write the store during a drag**, only on mouse-up.
- `statusDir` flips the Status group order in the **Table only**. The panel and the Board columns keep the board's order.
- Render-phase rule (HANDOFF "Platform facts"): no `cx.notify()` in render. Mouse handlers may notify.
- One implementer installs into Herdr, and only when the author says so.

## Review Focus
1. **A lost mouse-up** (released outside the table or the window): the next press anywhere in the table, or Esc, must end the drag without applying a move. → Task 3 test "a stale drag is cancelled by the next press".
2. **A saved layout from a wider tab**: the sum of saved widths is more than T, so Title stays at `titleMin` and `contentWidth > T`. Nothing is clamped away. → Task 2 test "widths and overflow".
3. **The sort column appears and disappears** as the sort changes: its slot in `order` is kept, and other columns don't shift when it's hidden. → Task 2 test "a hidden column keeps its slot".
4. **A drop outside the movable range** (left of Title, right of `+`) snaps to the nearest valid slot and never moves a pinned column. → Task 2 test "drop slot from x" (edge cases).
5. **Double-click on a handle** resets the width rather than starting a zero-length resize that saves the same width. → Task 3 test "double-click resets the width".

---

## File map
| File | Change |
|---|---|
| `mod/lib/sort.js` | `prs` and `progress` keys; `OWN_COLUMN` gains `prs`, `progress`; `HEADER_KEY` |
| `mod/lib/columns.js` | **new** · layout parse, `layoutColumns`, `resizeTo`, `resetWidth`, `moveTo`, `dropSlot`, `headerClick`, drag state machine |
| `mod/lib/table.js` | `tableView(..., { layout })` returns `columns` + `contentWidth` from `layoutColumns`; `statusDir`; `tableColumns` becomes a wrapper |
| `mod/ui/table.js` | header handles, lift, drop marker, width tooltip; root mouse handlers; sideways scroll |
| `mod/boardtab.js` | `tableLayout()` / `setTableLayout()`, `this.colDrag`, Esc cancels, header clicks |
| `mod/main.js` | gallery sample of a customised table (only if the gallery draws the table; else in `boardtab.js`'s sample) |
| `test/mod/columns.test.js` | **new** |
| `test/mod/sort.test.js`, `test/mod/table.test.js` | additions |
| `docs/pane-design.md`, `docs/HANDOFF.md` | §6a sentence, a §6c section, a handoff line |

---

### Task 1: The `prs` and `progress` sort keys

**Files:** Modify `mod/lib/sort.js` · Test `test/mod/sort.test.js`

**Interfaces:**
- Produces:
  - `SORT_KEYS` gains, after `target`: `{ id: "prs", text: "Linked PRs", dir: "asc", labels: { asc: "Lowest first", desc: "Highest first" } }` and `{ id: "progress", text: "Sub-issues", dir: "desc", labels: { asc: "Least done first", desc: "Most done first" } }`.
  - `valueOf`: `prs` → `issue.prs?.[0]?.number ?? null`; `progress` → `done / total` from `issue`'s children. Children aren't on the issue, so `compareIssues(sort, meta, ctx)` takes an optional `ctx.progress(issue) → { done, total } | null`, and `tableView` and `model.sections` pass `model.progress` or the table's own `kidsOf` count. Missing → null.
  - `OWN_COLUMN` gains `prs: "prs"` and `progress: "progress"` (no sort column for them).
  - `export const HEADER_KEY = { num: "number", title: "title", assignees: "assignee", prs: "prs", progress: "progress" }`.

- [ ] **Step 1: Write the failing tests**

```js
test("orders by prs / progress", () => {
  const l = [hubIssue(1, { prs: [{ number: 61 }] }), hubIssue(2), hubIssue(3, { prs: [{ number: 57 }, { number: 70 }] })];
  expect(run("prs:asc", l)).toEqual(["3", "1", "2"]);
  expect(run("prs:desc", l)).toEqual(["1", "3", "2"]);
  const p = { 1: { done: 1, total: 4 }, 2: null, 3: { done: 3, total: 3 } };
  const ctx = { progress: (i) => p[i.id] };
  const ids2 = (s) => sortIssues([hubIssue(1), hubIssue(2), hubIssue(3)], parseSort(s), META, ctx).map((i) => i.id);
  expect(ids2("progress:desc")).toEqual(["3", "1", "2"]);
  expect(ids2("progress:asc")).toEqual(["1", "3", "2"]);
});
test("prs and progress have their own column, so no sort column", () => {
  expect(sortColumn(parseSort("prs:asc"))).toBeNull();
  expect(sortedHeader(parseSort("progress:desc"))).toEqual({ column: "progress", dir: "desc" });
  expect(sortMenu(parseSort("prs:asc")).keys.map((k) => k.text).slice(-2)).toEqual(["Linked PRs", "Sub-issues"]);
});
```

- [ ] **Step 2: Run them to verify they fail.** `bun test test/mod/sort.test.js` → the two new tests FAIL.
- [ ] **Step 3: Implement**, threading the optional `ctx` through `compareIssues` and `sortIssues`. Make `model.sections` pass `{ progress: m.progress }`.
- [ ] **Step 4: Run to verify they pass.** `bun test test/mod` → all PASS. Update `SORT_MENU_MAX_HEIGHT`'s test: 11 keys → `10 + 30 + 11·31 + 9 + 27 + 62 + 28` = **507**.
- [ ] **Step 5: Commit** `feat(mod): sort by linked PRs and by sub-issue progress`

---

### Task 2: The layout (`mod/lib/columns.js`)

**Files:** Create `mod/lib/columns.js` · Test `test/mod/columns.test.js`

**Interfaces:**
- Consumes: `sortColumn`, `sortedHeader`, `HEADER_KEY`, `SORT_KEYS` (Task 1).
- Produces:
  - `DEFAULT_LAYOUT = { v: 1, order: ["sort", "assignees", "status", "prs", "progress"], widths: {}, titleMin: 280, statusDir: "asc" }`
  - `MOVABLE = ["sort", "assignees", "status", "prs", "progress"]`
  - `parseLayout(v) → layout`: a non-object or `v.v !== 1` → `DEFAULT_LAYOUT`. Unknown ids leave `order` and `widths`; missing movable ids are appended at the end, in default order. Widths are clamped 60–480 and `titleMin` 280–800. `statusDir` is `"desc"` or else `"asc"`.
  - `layoutColumns(T, layout, sort) → { columns, contentWidth, titleWidth }`. `columns` is the visible ones in order: `num?`, `title`, then the visible movables in `layout.order`, then `add`. Each is `{ id, label, width, x, mode?, sorted?, dir?, movable, resizable }`. Title has `width: titleWidth` and `resizable: true` (its handle sets `titleMin`); `num`, `add`, avatar-mode Assignees and compact Sub-issues have `resizable: false`. `x` is the left edge in content coordinates. Labels as §6a ("Who" in avatar mode; the sort column's label is the key's text). `sorted` comes from `sortedHeader` and `dir` on the sort column, as `tableColumns` does today. Status gets `sorted: "desc"` only when `layout.statusDir === "desc"`.
  - `resizeTo(layout, id, px) → layout`: for `title` this sets `titleMin`; otherwise it sets `widths[id]`, clamped.
  - `resetWidth(layout, id) → layout`: deletes `widths[id]`; for `title` it sets `titleMin` back to 280.
  - `dropSlot(columns, x) → number`: the boundary among visible movables nearest to `x`, from 0 (just after Title) to n (just before `+`), clamped.
  - `moveTo(layout, id, slot, columns) → layout`: moves `id` in `layout.order` to sit before the visible movable at `slot` (or after the last visible one when `slot === n`). Hidden ids keep their relative places. A non-movable id → the layout unchanged.
  - `headerClick(sort, layout, id) → { sort } | { layout } | {}`: `status` → `{ layout }` with `statusDir` flipped. `add` → `{}`. `sort` → `{ sort }` with the same key, flipped. A `HEADER_KEY[id]` key equal to `sort.key` → flipped; otherwise → that key at its default `dir`.

- [ ] **Step 1: Write the failing tests**

```js
const ids = (r) => r.columns.map((c) => c.id);
const L = (o = {}) => parseLayout({ ...DEFAULT_LAYOUT, ...o });
const PRI = parseSort("priority:asc"), BOARD = parseSort("board");

test("default layout matches §6a", () => {
  expect(ids(layoutColumns(1200, DEFAULT_LAYOUT, BOARD))).toEqual(["num", "title", "assignees", "status", "prs", "progress", "add"]);
  expect(ids(layoutColumns(1200, DEFAULT_LAYOUT, PRI))).toEqual(["num", "title", "sort", "assignees", "status", "prs", "progress", "add"]);
  expect(ids(layoutColumns(900, DEFAULT_LAYOUT, BOARD))).toEqual(["num", "title", "assignees", "status", "progress", "add"]);
  const r = layoutColumns(1200, DEFAULT_LAYOUT, BOARD);
  expect(r.columns.map((c) => c.width)).toEqual([40, 1200 - (40 + 168 + 132 + 120 + 156 + 36), 168, 132, 120, 156, 36]);
  expect(r.contentWidth).toBe(1200);
  const n = layoutColumns(640, DEFAULT_LAYOUT, BOARD).columns;
  expect(n.find((c) => c.id === "assignees")).toMatchObject({ label: "Who", width: 48, resizable: false });
  expect(n.find((c) => c.id === "progress")).toMatchObject({ width: 96, mode: "compact", resizable: false });
});
test("widths and overflow", () => {
  const r = layoutColumns(900, L({ widths: { progress: 260, assignees: 220 } }), BOARD);
  expect(r.titleWidth).toBe(280);
  expect(r.contentWidth).toBe(40 + 280 + 220 + 132 + 260 + 36);
  expect(r.columns.find((c) => c.id === "status").x).toBe(40 + 280 + 220);
  expect(parseLayout({ v: 1, order: [], widths: { status: 9999, prs: 3 }, titleMin: 5 }).widths).toEqual({ status: 480, prs: 60 });
});
test("narrow rules over a custom layout", () => {
  const lay = L({ order: ["prs", "status", "assignees", "progress", "sort"], widths: { prs: 200, progress: 300 } });
  expect(ids(layoutColumns(900, lay, BOARD))).toEqual(["num", "title", "status", "assignees", "progress", "add"]);
  expect(layoutColumns(700, lay, BOARD).columns.find((c) => c.id === "progress").width).toBe(96);
  expect(layoutColumns(1200, lay, BOARD).columns.find((c) => c.id === "prs").width).toBe(200);
});
test("a hidden column keeps its slot", () => {
  const lay = L({ order: ["assignees", "sort", "status", "prs", "progress"] });
  expect(ids(layoutColumns(1200, lay, BOARD))).toEqual(["num", "title", "assignees", "status", "prs", "progress", "add"]);
  expect(ids(layoutColumns(1200, lay, PRI))).toEqual(["num", "title", "assignees", "sort", "status", "prs", "progress", "add"]);
});
test("move keeps pins", () => {
  const cols = layoutColumns(1200, DEFAULT_LAYOUT, BOARD).columns;
  expect(moveTo(DEFAULT_LAYOUT, "status", 0, cols).order).toEqual(["sort", "status", "assignees", "prs", "progress"]);
  expect(moveTo(DEFAULT_LAYOUT, "assignees", 4, cols).order).toEqual(["sort", "status", "prs", "progress", "assignees"]);
  expect(moveTo(DEFAULT_LAYOUT, "title", 2, cols)).toEqual(DEFAULT_LAYOUT);
});
test("drop slot from x", () => {
  const cols = layoutColumns(1200, DEFAULT_LAYOUT, BOARD).columns; // title 548 → movables start at x 588
  expect(dropSlot(cols, 0)).toBe(0);
  expect(dropSlot(cols, 600)).toBe(0);
  expect(dropSlot(cols, 588 + 168 + 10)).toBe(1);
  expect(dropSlot(cols, 99999)).toBe(4);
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
  expect(parseLayout({ v: 1, order: ["bogus", "status"], widths: {} }).order).toEqual(["status", "sort", "assignees", "prs", "progress"]);
});
test("resize and reset", () => {
  expect(resizeTo(DEFAULT_LAYOUT, "title", 400).titleMin).toBe(400);
  expect(resizeTo(DEFAULT_LAYOUT, "status", 20).widths.status).toBe(60);
  expect(resetWidth(resizeTo(DEFAULT_LAYOUT, "status", 200), "status").widths).toEqual({});
});
```

- [ ] **Step 2: Run them to verify they fail.** `bun test test/mod/columns.test.js` → FAIL (module not found).
- [ ] **Step 3: Implement `mod/lib/columns.js`.**
- [ ] **Step 4: Run them to verify they pass.** Same command → PASS.
- [ ] **Step 5: Commit** `feat(mod): table column layout: widths, order, narrow rules, header clicks`

---

### Task 3: The drag state machine (in `columns.js`)

**Files:** Modify `mod/lib/columns.js` · Test `test/mod/columns.test.js`

**Interfaces:**
- Produces:
  - `beginDrag(kind: "resize" | "move", id, x, columns, clickCount = 1) → drag | { reset: id }`. For a resize with `clickCount === 2`, it returns `{ reset: id }`. `drag = { kind, id, x0: x, x, start: <column width or titleMin>, slot: null, live: false }`.
  - `dragTo(drag, x, layout, columns) → { drag, layout }`. `live` becomes true once `|x − x0| ≥ 4`. A live resize returns `resizeTo(layout, id, start + (x − x0))`, the preview layout. A live move sets `drag.slot = dropSlot(columns, x)` and leaves the layout unchanged.
  - `endDrag(drag, x, layout, columns, sort) → { layout?, sort? }`. A drag that isn't live: a move kind → `headerClick(sort, layout, id)`, a resize kind → `{}`. A live resize → `{ layout: resizeTo(…) }`. A live move → `{ layout: moveTo(layout, id, slot, columns) }`.
  - `cancelDrag() → null`. It's used by Esc and by a press that arrives while a drag is still open (a lost mouse-up).
  - `const CLICK_PX = 4`.

- [ ] **Step 1: Write the failing tests**

```js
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
  const m = dragTo(d, 590, DEFAULT_LAYOUT, cols);
  expect(m.drag.slot).toBe(0);
  expect(endDrag(m.drag, 590, DEFAULT_LAYOUT, cols, BOARD).layout.order.slice(0, 2)).toEqual(["sort", "progress"]);
});
test("double-click resets the width", () => {
  expect(beginDrag("resize", "status", 900, cols, 2)).toEqual({ reset: "status" });
});
test("a stale drag is cancelled by the next press", () => {
  expect(cancelDrag()).toBeNull();
});
```

`sort` sits first in `order` but is hidden under board order. So dropping progress at visible slot 0 puts it before `assignees` and after the hidden `sort`, as the test expects.

- [ ] **Step 2: Run them to verify they fail.** `bun test test/mod/columns.test.js` → the new tests FAIL.
- [ ] **Step 3: Implement the five functions.**
- [ ] **Step 4: Run them to verify they pass.** Same command → PASS.
- [ ] **Step 5: Commit** `feat(mod): column drag state machine (click, resize, move, cancel)`

---

### Task 4: `tableView` takes the layout; Status order flips in the Table

**Files:** Modify `mod/lib/table.js` · Test `test/mod/table.test.js`

**Interfaces:**
- Consumes: `layoutColumns`, `parseLayout`, `DEFAULT_LAYOUT` (Task 2).
- Produces:
  - `tableView(issues, meta, { …, layout = DEFAULT_LAYOUT })` returns `{ columns, contentWidth, rows }`, with `columns` and `contentWidth` from `layoutColumns(width, layout, sort)`. When `layout.statusDir === "desc"`, the ordering uses a copy of `meta` whose Status options are reversed (roots, children and `withinStatus` alike). Colors still come from the real `meta`.
  - `tableColumns(T, extraColumns = [], sort)` stays exported as `layoutColumns(T, DEFAULT_LAYOUT, sort).columns` plus `extraColumns` before `add`, so the old tests and callers keep working.
  - The table passes `ctx.progress` (its own `kidsOf` done/total) into `compareIssues` for the `progress` key.

- [ ] **Step 1: Write the failing test**

```js
test("status order flips in the table only", () => {
  const v = view({ layout: parseLayout({ ...DEFAULT_LAYOUT, statusDir: "desc" }) });
  const st = v.rows.filter((r) => r.depth === 0).map((r) => r.status.name);
  expect(st[0]).toBe("Done");
  expect(st.at(-1)).toBe("Backlog");
  expect(v.columns.find((c) => c.id === "status").sorted).toBe("desc");
  expect(view().rows.filter((r) => r.depth === 0)[0].status.name).toBe("Backlog");
});
```

- [ ] **Step 2: Run it to verify it fails.** `bun test test/mod/table.test.js` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify it passes.** `bun test test/mod` → all PASS.
- [ ] **Step 5: Commit** `feat(mod): the table reads the column layout; Status order flips in the table`

---

### Task 5: Draw and wire it (UI, drag, scroll, storage)

**Files:** Modify `mod/ui/table.js`, `mod/boardtab.js` (and the gallery sample) · Verify with `bun run check`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces:
  - **`boardtab.js`:**
    - `tableLayout()` = `parseLayout(shared(personal("tableLayout", cfg, me)) ?? this.localLayout)`;
    - `setTableLayout(l)` writes shared, or `localLayout` when signed out;
    - `this.colDrag` holds the drag, and `this.colPreview` the preview layout during a drag. `tableEl` passes `layout: this.colPreview ?? this.tableLayout()`;
    - handlers given to `table()`: `onHeadDown(kind, id, e, cx)`, `onDragMove(x, cx)`, `onDragUp(x, cx)`. `x` is the pointer x in **content** coordinates: `e.position.x − tableOriginX + scrollX`. Record the table's origin and scroll from the root's `on_mouse_move` event `bounds`;
    - `onDragUp` applies `endDrag`: `{ sort }` → `this.setSort(sort)`, `{ layout }` → `this.setTableLayout(layout)`. Then it clears `colDrag` and `colPreview` and notifies;
    - a `{ reset: id }` from `beginDrag` → `setTableLayout(resetWidth(…))`;
    - Esc while `colDrag` is set cancels it before the board's own Esc;
    - a mouse-down on the table root while `colDrag` is still set (a lost mouse-up) cancels it.
  - **`ui/table.js`:**
    - Each header cell gets `.id("tb-h-<id>")`. A movable cell takes `on_mouse_down("left")` → `onHeadDown("move", id, e, cx)`, with `cursor_grab()`. `num` and `title` take the same mouse-down, with no grab cursor: a click sorts, and a drag is ignored.
    - Resizable cells get an absolutely placed 8 px handle child at `right(-4)` with `cursor_col_resize()` and `on_mouse_down("left")` → `onHeadDown("resize", id, e, cx)` (stop propagation). It shows a 2 px `s.t.accent` line on hover and while `drag.id === id && drag.kind === "resize"`.
    - The root `v_flex("table")` gets `on_mouse_move` → `onDragMove` and `on_mouse_up("left")` → `onDragUp`, only while `o.drag` is set.
    - While a move is live:
      - the lifted header is drawn at `x − grabOffset` (absolute, `popover` bg, 1 px `input` border, radius 6, the shadow the Herdr popup frame uses, a `grip` icon 12 `sec`);
      - its own slot shows `hover` bg at 35 % opacity;
      - a 2 px `accent` marker sits at the slot boundary, from the header's top to the last visible row;
      - the cursor is `cursor_grabbing()`.
    - During a live resize, a width tooltip ("224 px", mono 11) sits above the handle.
    - **Sideways scroll:** when `tv.contentWidth > o.width`, wrap head and body in one `div().id("tb-x").overflow_x_scrollbar()` whose child is `w(contentWidth)`. Both the plain body and the `v_virtual_list` body take `w(contentWidth)`. Otherwise, draw as today.
  - Gallery: one table with `layout: { v: 1, order: ["status", "progress", "assignees", "prs", "sort"], widths: { progress: 260, assignees: 220 }, statusDir: "desc" }` at width 900, so `herdr-app check` renders the overflow path.

- [ ] **Step 1: Implement the drawing and wiring above.** Keep `ui/table.js` a pure draw of `tv` + `o.drag`. Every decision lives in `columns.js`.
- [ ] **Step 2: Run the whole check.** `bun run check` → tsc clean, all tests pass, `check passed: mod`, `check passed: mod-header`. `test/mod/gpui-usage.test.js` stays green. If `herdr-app check` rejects `overflow_x_scrollbar` around the virtual list, use the spec's fallback: clamp so `Σ others + titleMin ≤ T` by scaling the non-default widths down, and record that in `## Deviations`.
- [ ] **Step 3: Commit** `feat(mod): drag to resize and move table columns, click headers to sort`

---

### Task 6: Docs, then the live check (with the author's go)

**Files:** `docs/pane-design.md`, `docs/HANDOFF.md`, this plan's `## Deviations`

- [ ] **Step 1: Update the docs.**
  - In `pane-design.md` §6a, replace "There is no column menu." with "There is no column menu; columns resize, move and sort from their headers (§6c)."
  - Add `### 6c. Table columns (v2.4, 20 Nov)`: 4 lines pointing to the spec and `#artboard-V2TableColumns`, with the limits and the 4 px rule.
  - Add a `HANDOFF.md` line.
- [ ] **Step 2: Commit** `docs: table columns in pane-design and the handoff`
- [ ] **Step 3: The live check, only with the author's go** (run `scripts/link-mod.sh`, then quit and reopen Herdr):
  - resize Assignees and see the rows follow;
  - double-click its handle;
  - drag Status before Assignees;
  - click Linked PRs twice;
  - click Status;
  - shrink the tab below 940 and check that the table scrolls sideways;
  - restart Herdr and check that the layout is kept.

---

## Spec coverage (self-review)
| Spec item | Task |
|---|---|
| Resize: handle, live, limits, Title sets its minimum, double-click reset | 2 (math), 3 (drag), 5 (UI) |
| Move: drag header, marker, pins, cancel | 2, 3, 5 |
| Click to sort, second click flips, new keys `prs` and `progress` | 1, 2 (`headerClick`), 3 |
| Status click flips the group order in the Table only | 2, 4 |
| Narrow rules kept; dropped columns keep width and slot; sideways scroll | 2, 5 |
| Saving per person, malformed → default, no writes during a drag | 2 (parse), 5 |
| Gallery and `herdr-app check` | 5 |
| Docs | 6 |


## Deviations
1. **Test-first was followed** for every task (each new test run and seen failing before the implementation). Task 4's weak "progress" test was rewritten to build two parents with different done/total counts, so it really exercises the table's own `progress` ctx.
2. **Task 1 menu height.** The Board-order menu is 409 (not in the plan, which only gave 507 for the Order case); both asserted.
3. **Task 3 drag start for Title.** `beginDrag`'s `start` is the column's current width (Title has no separate `titleMin` on its column), so dragging Title's handle makes its current width the new minimum.
4. **Pinned drags.** A live move of `#` or Title ends as `{}` (nothing saved); a click on them sorts. Extra test "dragging a pinned header changes nothing".
5. **Task 4.** `tableView` still accepts `extraColumns` (spliced before `+`); Title now has a numeric width, so the old `{ width: null, min: 280 }` assertion became `{ width: 548, resizable: true }`.
6. **Task 5 handlers take the event, not x.** `onDragMove(e, cx)` / `onDragUp(e, cx)`; `boardtab.contentX(e)` = `e.position.x - e.bounds.x`, with the press's origin as a fallback. The listeners sit on the content wrapper (the element inside the sideways scroll), not on the root, so `bounds.x` already includes the scroll offset. They are always registered; only the "press while a drag is open" cancel is conditional.
7. **Resize handle sits inside the header cell** (8 px at its right edge) rather than straddling the border, because the next cell paints over an outer half. Its hover line is driven by `on_hover` state (`this.colHot`), as gpui-kit's `hover()` only styles the element itself.
8. **Header presses.** The header cell does not stop propagation on a move/click press; a press while `colDrag` is set only cancels it (no new drag), as the review focus asks.
9. **Gallery.** One extra shot (900 wide, rows filtered to "Story:") with the plan's sample layout and a live move. A second shot with a live resize and a full row set raised the `herdr-app check` "interrupted" rate to about 3 in 10 runs, so the resize tooltip is not drawn in the gallery. The filtered single shot passed 12 of 12 runs.
10. **Sideways scroll:** `overflow_x_scrollbar` around header + body (plain and virtual list) passed `herdr-app check`, so the clamp fallback was not used. Whether it behaves live is unverified.
11. **New icon** `mod/icons/grip.svg` (and `"grip"` in `kit.js`'s own icons) for the lifted header.
12. **Verification.** `bun run check`: tsc clean, 613 tests, `check passed: mod`, `check passed: mod-header`. Task 6 Step 3 (live check) not done.

### Review fixes (20 Nov, after the whole-branch review)
- **A lost mouse-up:** while a drag is open, a transparent `tb-shield` (absolute, inset 0) covers the table content. It takes the moves and the release over every header and row. A press on it only cancels the drag (`stop_propagation`, so no row opens). The table root's `on_mouse_down_out` cancels on a press anywhere else. A release outside the table is still unseen, so the drag ends on the next press or on Esc.
- **Title's handle:** it raises `titleMin` only past the room Title already fills (`fill` on the title column). Inside that room it can only lower an earlier minimum, so a wide tab no longer saves a big minimum.
- **Drop slots:** `dragTo` gives no drop slot for pinned headers, so no marker shows.
- **The handle line:** `onHot(null)` always counts, and `cancelColDrag` clears `colHot`, so the line doesn't stay lit after a drag.
- **Sideways scroller:** the table is always inside `tb-x`, so `tb-body` keeps its parent and its scroll position when the table starts or stops overflowing.
- **win98:** the table gets `width − 2`, for the 1 px sunken edge on each side.
- **Still open, check live:** with sideways scroll, the plain body's vertical scrollbar sits at the content's right edge, hidden until you scroll right. Fixing it means restructuring the scroll, so the live check decides.
- `herdr-app check mod` still fails now and then at its first-render limit. One run in about six failed here; the reruns passed.
