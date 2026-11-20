# Sort Options Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One per-person sort (key + direction) that orders issues within each Status in the panel's stacked sections, the Board columns and the Table, chosen from a Sort button + menu.

**Architecture:** A pure module `mod/lib/sort.js` holds the keys, parsing, the comparator and the view models (button, menu, table cell). `model.sections`, `columnView`/`cardView` and `tableView` take a `sort` argument and use it. The pane stores the choice with `setShared`, as it does for filters, and draws the button (`mod/ui/sort.js`) and a `SortPopup` overlay that returns picks through `PICK_KEY`, as `FilterPopup` does. No hub or API change.

**Tech Stack:** Plain JS on Herdr gpui-kit/gpui-base (`mod/`), `bun:test`, `bun run check` (tsc + tests + `herdr-app check`).

**Spec:** `docs/superpowers/specs/2026-11-20-sort-options-design.md`; design: canvas artboard `#artboard-V2Sort` (https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU#artboard-V2Sort).

## Global Constraints
- Sorting never calls the hub or GitHub. Tests never touch the network.
- Status grouping is always first; the sort orders issues **within** a Status.
- **Done keeps its own order** everywhere: board order in the panel sections and the Table, newest finished first (+ the 5-card cut) in columns. Two Done issues never reorder because of the sort.
- **Missing values go last in both directions.** Ties fall back to board order (stable sort).
- Saved as `setShared(perPerson("sort", cfg, me), "<key>:<dir>")`, or `"board"`. Signed out: kept in memory. An unknown or malformed value reads as board order and never throws.
- Keys, menu text, default direction and direction labels are exactly the spec's table (copied into `SORT_KEYS` in Task 1).
- `⇧S` opens the menu; lowercase `s` stays the Status picker.
- Only the six Herdr themes; tokens as in `pane-design.md` §3. Popup row h31, menu width 240.
- One implementer installs into Herdr, and only after the author says so (they are using the window). Restart Herdr before testing commands.

## Review Focus
1. **Project without a Priority or Size field** (`meta` lacks it): a priority sort must not throw; every set value counts as "unknown", so board order holds. → Task 1 test "a field missing from meta keeps board order".
2. **A live event changes the sorted field**: the issue moves on the next `sections()` call, and the selection (by key) still points at it. → Task 3 test "a live Priority change re-sorts".
3. **Local issue with no number yet** (`L-3`, `number: null`) under Number desc: it goes last, not first. → Task 1 test "missing values last" includes it.
4. **Numbers inside titles** ("Issue 2" vs "Issue 10"): numeric collation puts 2 first. → Task 1 test "title sorts numerically, ignoring case".
5. **Signed out, then signed in**: `parseSort(undefined)` and `parseSort(null)` read as board order. → Task 1 test "parseSort falls back".

---

## File map
| File | Change |
|---|---|
| `mod/lib/sort.js` | **new** · keys, parse/format, comparator, `sortIssues`, menu/button/cell view models, `sortChoice` |
| `mod/lib/model.js` | `sections(f, sort)` |
| `mod/lib/view.js` | `cardView` time label under a time sort |
| `mod/lib/table.js` | `tableView(..., { sort, now })`, `tableColumns(T, extra, sort)` |
| `mod/ui/sort.js` | **new** · `sortButtonEl`, `sortMenuView` |
| `mod/ui/filters.js` | `filterBar` draws the sort button |
| `mod/ui/table.js` | draws the `sort` column and header arrows |
| `mod/ui/popup.js` | `SortPopup` |
| `mod/ui/kit.js` | `arrow-up-down`, `arrow-up`, `arrow-down` in `OWN` |
| `mod/icons/arrow-up-down.svg`, `arrow-up.svg`, `arrow-down.svg` | **new** · Lucide, stroke 2 |
| `mod/main.js`, `mod/boardtab.js` | storage, wiring, overlay, the `sort` pick, `⇧S`, gallery sample |
| `mod/lib/keys.js` | `"shift-s"`, `S` → `"sortMenu"` |
| `test/mod/sort.test.js` | **new** |
| `test/mod/{model,view,table,nav,keys}.test.js` | additions |
| `docs/pane-design.md`, `docs/HANDOFF.md` | §6a sentence + a Sort section; handoff line |

---

### Task 1: The sort core (`mod/lib/sort.js`)

**Files:**
- Create: `mod/lib/sort.js`
- Test: `test/mod/sort.test.js`

**Interfaces:**
- Produces:
  - `SORT_KEYS: Array<{ id, text, dir: "asc"|"desc"|null, labels: { asc, desc } | null }>`, in menu order: `board` "Board order" (dir null, labels null); `priority` "Priority" asc {asc "Highest first", desc "Lowest first"}; `updated` "Updated" desc {asc "Oldest first", desc "Newest first"}; `created` "Created" desc {same as updated}; `number` "Number" asc {asc "Lowest first", desc "Highest first"}; `title` "Title" asc {asc "A → Z", desc "Z → A"}; `size` "Size" asc {asc "Smallest first", desc "Largest first"}; `assignee` "Assignee" asc {asc "A → Z", desc "Z → A"}; `target` "Target date" asc {asc "Soonest first", desc "Latest first"}.
  - `BOARD_SORT = { key: "board", dir: null }`
  - `parseSort(v: unknown) → { key, dir }`: `"board"` → BOARD_SORT; `"<id>:<asc|desc>"` with a known non-board id → that; anything else → BOARD_SORT.
  - `formatSort({ key, dir }) → string`: `"board"` or `"<key>:<dir>"`.
  - `isDefaultSort(sort) → boolean` (key is board).
  - `compareIssues(sort, meta) → (a, b) => number`: board → always 0.
  - `sortIssues(list, sort, meta) → Issue[]`: a new array, stable, where two Done issues (`fields.Status === "Done"`) compare 0.

- [ ] **Step 1: Write the failing tests** in `test/mod/sort.test.js`, using `hubIssue` and `META` from `./fixtures.js` (Priority options P0, P1, P2; Size XS…XL):

```js
const ids = (l) => l.map((i) => i.id);
const run = (s, list) => ids(sortIssues(list, parseSort(s), META));

test("orders by priority asc/desc", () => {
  const l = [hubIssue(1, { fields: { Priority: "P2" } }), hubIssue(2, { fields: { Priority: "P0" } }), hubIssue(3, { fields: { Priority: "P1" } })];
  expect(run("priority:asc", l)).toEqual(["2", "3", "1"]);
  expect(run("priority:desc", l)).toEqual(["1", "3", "2"]);
});
// one test each, same shape, for:
//  updated (updatedAt 08:00 / 10:00 / 09:00 → desc ["2","3","1"]),
//  created (createdAt, same shape), number (3, 1, 2 → asc ["1","2","3"]),
//  size (L, XS, M → asc XS, M, L), assignee (["Zed"], ["amy"], ["Bob"] → asc amy, Bob, Zed),
//  target (fields["Target date"] "2026-12-01" / "2026-11-25" / "2026-11-30" → asc 25, 30, 01-Dec).
test("title sorts numerically, ignoring case", () => {
  const l = [hubIssue(1, { fields: { title: "issue 10" } }), hubIssue(2, { fields: { title: "Issue 2" } }), hubIssue(3, { fields: { title: "apple" } })];
  expect(run("title:asc", l)).toEqual(["3", "2", "1"]);
});
test("missing values last in both directions", () => {
  const l = [hubIssue(1), hubIssue(2, { fields: { Priority: "P1" } }), hubIssue(3, { fields: { Priority: "P0" } })];
  expect(run("priority:asc", l)).toEqual(["3", "2", "1"]);
  expect(run("priority:desc", l)).toEqual(["2", "3", "1"]);
  const n = [hubIssue("L-3"), hubIssue(5), hubIssue(4)]; // number null for "L-3"
  expect(run("number:desc", n)).toEqual(["5", "4", "L-3"]);
  expect(run("number:asc", n)).toEqual(["4", "5", "L-3"]);
});
test("stable on ties", () => {
  const l = [hubIssue(1, { fields: { Priority: "P1" } }), hubIssue(2, { fields: { Priority: "P1" } }), hubIssue(3, { fields: { Priority: "P1" } })];
  expect(run("priority:desc", l)).toEqual(["1", "2", "3"]);
});
test("select option order: unknown options after known, before missing", () => {
  const l = [hubIssue(1), hubIssue(2, { fields: { Priority: "Urgent" } }), hubIssue(3, { fields: { Priority: "P2" } })];
  expect(run("priority:asc", l)).toEqual(["3", "2", "1"]);
});
test("a field missing from meta keeps board order", () => {
  const meta = { ...META, fields: META.fields.filter((f) => f.name !== "Priority") };
  const l = [hubIssue(1, { fields: { Priority: "P2" } }), hubIssue(2, { fields: { Priority: "P0" } })];
  expect(ids(sortIssues(l, parseSort("priority:asc"), meta))).toEqual(["1", "2"]);
});
test("two Done issues keep board order under any sort", () => {
  const l = [hubIssue(1, { fields: { Status: "Done", Priority: "P2" } }), hubIssue(2, { fields: { Status: "Done", Priority: "P0" } })];
  expect(run("priority:asc", l)).toEqual(["1", "2"]);
});
test("board order changes nothing", () => {
  const l = [hubIssue(3), hubIssue(1), hubIssue(2)];
  expect(run("board", l)).toEqual(["3", "1", "2"]);
});
test("parseSort falls back", () => {
  for (const v of [undefined, null, "", 7, {}, "priority", "priority:up", "nope:asc", "board:asc"]) expect(parseSort(v)).toEqual(BOARD_SORT);
  expect(parseSort("updated:desc")).toEqual({ key: "updated", dir: "desc" });
  expect(formatSort(parseSort("size:asc"))).toBe("size:asc");
  expect(formatSort(BOARD_SORT)).toBe("board");
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test test/mod/sort.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `mod/lib/sort.js`**

Value per key: `priority`/`size` → the index of `fields[Priority|Size]` in that `meta.fields` entry's `options` (a set value not found → `options.length`; `null`/`""` → missing); `updated`/`created` → `Date.parse` (NaN → missing); `number` → `issue.number` (null → missing); `title` → `fields.title` ("" → missing), compared with `localeCompare(b, undefined, { numeric: true, sensitivity: "base" })`; `assignee` → `fields.assignees?.[0]`, compared the same way; `target` → `fields["Target date"]` string (ISO dates compare as strings). Missing beats direction: a missing value is always greater. `desc` negates only the comparison of two present values.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test test/mod/sort.test.js`
Expected: PASS.

- [ ] **Step 5: Commit** `feat(mod): sort keys, parsing and the issue comparator`

---

### Task 2: Sort view models (button, menu, cell, choice)

**Files:**
- Modify: `mod/lib/sort.js`
- Test: `test/mod/sort.test.js`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `sortButton(sort) → { set: false, text: "Sort", tooltip: "Sort · ⇧S" } | { set: true, text: <key text>, dir, icon: "arrow-up"|"arrow-down", tooltip: "Sort · ⇧S" }` (asc → arrow-up).
  - `sortMenu(sort) → { title: "Sort by", reset: boolean, keys: [{ kind: "key", value: id, text, on }], order: null | [{ kind: "dir", value: "asc"|"desc", text, icon, on }], foot: "↑↓ move · ↵ pick · esc close" }`. `order` lists the key's default direction first; it is null for board.
  - `sortMenuHeight(menu) → number` = `10 + 30 + keys.length * 31 + (order ? 9 + 24 + order.length * 31 : 0) + 28`.
  - `sortChoice(current, row) → { value: string, close: boolean }`: a key row → `formatSort({ key: row.value, dir: <that key's default> })`, close only when it's `board`; a dir row → `formatSort({ key: current.key, dir: row.value })`, close true; `{ kind: "reset" }` → `"board"`, close true.
  - `sortColumn(sort) → null | { id: "sort", label: <key text>, width: 104, dir }`: null for board, title, number and assignee.
  - `sortedHeader(sort) → null | { column: "title"|"num"|"assignees", dir }`: for title, number and assignee only.
  - `sortValue(issue, sort, now) → null | { text, missing }`: null when `sortColumn` is null. priority/size → the option name; updated/created → `short(iso, now)` from `format.js` ("4m"); target → `"Nov 28"` (from the ISO string's month and day, with no Date/timezone); missing → `{ text: "—", missing: true }`.

- [ ] **Step 1: Write the failing tests**

```js
test("sortButtonText", () => {
  expect(sortButton(BOARD_SORT)).toMatchObject({ set: false, text: "Sort" });
  expect(sortButton(parseSort("priority:asc"))).toMatchObject({ set: true, text: "Priority", icon: "arrow-up" });
  expect(sortButton(parseSort("updated:desc"))).toMatchObject({ set: true, text: "Updated", icon: "arrow-down" });
});
test("sortMenu rows", () => {
  const m = sortMenu(parseSort("updated:desc"));
  expect(m.keys.map((k) => k.text)).toEqual(["Board order", "Priority", "Updated", "Created", "Number", "Title", "Size", "Assignee", "Target date"]);
  expect(m.keys.filter((k) => k.on).map((k) => k.value)).toEqual(["updated"]);
  expect(m.order.map((o) => [o.text, o.on])).toEqual([["Newest first", true], ["Oldest first", false]]);
  expect(m.reset).toBe(true);
  const b = sortMenu(BOARD_SORT);
  expect(b.order).toBeNull();
  expect(b.reset).toBe(false);
  expect(sortMenuHeight(b)).toBe(347);
  expect(sortMenuHeight(sortMenu(parseSort("priority:asc")))).toBe(442);
});
test("sortChoice: a key keeps the menu open with its default direction; a direction closes it", () => {
  const cur = parseSort("priority:asc");
  expect(sortChoice(cur, { kind: "key", value: "updated" })).toEqual({ value: "updated:desc", close: false });
  expect(sortChoice(cur, { kind: "key", value: "board" })).toEqual({ value: "board", close: true });
  expect(sortChoice(cur, { kind: "dir", value: "desc" })).toEqual({ value: "priority:desc", close: true });
  expect(sortChoice(cur, { kind: "reset" })).toEqual({ value: "board", close: true });
});
test("sort column and cell values", () => {
  expect(sortColumn(parseSort("title:asc"))).toBeNull();
  expect(sortedHeader(parseSort("title:desc"))).toEqual({ column: "title", dir: "desc" });
  expect(sortColumn(parseSort("priority:asc"))).toEqual({ id: "sort", label: "Priority", width: 104, dir: "asc" });
  const now = Date.parse("2026-11-19T08:04:00Z");
  expect(sortValue(hubIssue(1), parseSort("updated:desc"), now)).toEqual({ text: "4m", missing: false });
  expect(sortValue(hubIssue(1, { fields: { "Target date": "2026-11-28" } }), parseSort("target:asc"), now)).toEqual({ text: "Nov 28", missing: false });
  expect(sortValue(hubIssue(1), parseSort("priority:asc"), now)).toEqual({ text: "—", missing: true });
});
```

- [ ] **Step 2: Run to verify they fail.** `bun test test/mod/sort.test.js` → FAIL (not exported).
- [ ] **Step 3: Implement the six functions** in `mod/lib/sort.js` (import `short` from `./format.js`).
- [ ] **Step 4: Run to verify they pass.** `bun test test/mod/sort.test.js` → PASS.
- [ ] **Step 5: Commit** `feat(mod): sort button, menu and table-cell view models`

---

### Task 3: Sorted sections (panel, columns, j/k and [ / ])

**Files:**
- Modify: `mod/lib/model.js` (`sections`), `mod/lib/view.js` (`cardView`, `columnView`), `mod/ui/card.js`, `mod/ui/columns.js`
- Test: `test/mod/model.test.js`, `test/mod/view.test.js`, `test/mod/nav.test.js`

**Interfaces:**
- Consumes: `sortIssues`, `BOARD_SORT`, `parseSort` (Task 1).
- Produces:
  - `model.sections(f = {}, sort = BOARD_SORT)`: each section's `issues` go through `sortIssues(issues, sort, meta)`; the Done section is left as it is.
  - `cardView(issue, ctx)` takes `ctx.sort`. Under `updated` the age part is `{ key: "age", text: "updated <short(updatedAt)>", sorted: true }`, and under `created` it's `{ key: "age", text: "created <short(createdAt)>", sorted: true }`. Otherwise it stays `{ key: "age", text: "⟶ <age>" }`. The `sorted: true` flag tells `mod/ui/card.js` to draw it in `foreground`.
  - `columnView(section, { expanded, sort })` gains `keep: "newest finished"` on Done when `sort` isn't board order (else `keep: null`). `mod/ui/columns.js` draws it at the right of the column header, 10.5 `sec`, with a 1 px dashed `input` border, radius 5, padding 1/6.

- [ ] **Step 1: Write the failing tests**

```js
// model.test.js
test("sections honour sort, Done keeps order", () => {
  const { m } = model([
    hubIssue(1, { fields: { Priority: "P2" } }), hubIssue(2, { fields: { Priority: "P0" } }), hubIssue(3),
    hubIssue(4, { fields: { Status: "Done", Priority: "P2" } }), hubIssue(5, { fields: { Status: "Done", Priority: "P0" } }),
  ]);
  const s = m.sections({}, parseSort("priority:asc"));
  expect(s[0].issues.map((i) => i.id)).toEqual(["2", "1", "3"]);
  expect(s[4].issues.map((i) => i.id)).toEqual(["4", "5"]);
  expect(m.sections({})[0].issues.map((i) => i.id)).toEqual(["1", "2", "3"]);
});
test("a live Priority change re-sorts", () => {
  const { m } = model([hubIssue(1, { fields: { Priority: "P1" } }), hubIssue(2, { fields: { Priority: "P2" } })]);
  m.applyEvent(ev(1, "issue.updated", hubIssue(2, { fields: { Priority: "P0" } }), "jma"));
  expect(m.sections({}, parseSort("priority:asc"))[0].issues.map((i) => i.id)).toEqual(["2", "1"]);
});
// view.test.js
test("columnView Done ignores sort", () => {
  // a Done section of 7 with statusChangedAt t1..t7 and Priorities that disagree with it:
  // columnView(section) after model.sections(f, priority:asc) shows the 5 newest by statusChangedAt and more = "Show 2 more"
  // columnView(doneSection, { sort: parseSort("priority:asc") }).keep === "newest finished"; with BOARD_SORT it is null
});
test("cardView labels the age by the time sort", () => {
  const now = Date.parse("2026-11-19T08:04:00Z");
  const age = (sort) => cardView(hubIssue(1), { now, sort: parseSort(sort) }).meta.find((p) => p.key === "age");
  expect(age("updated:desc")).toMatchObject({ text: "updated 4m", sorted: true });
  expect(age("created:asc")).toMatchObject({ text: "created 4m", sorted: true });
  expect(age("priority:asc").text.startsWith("⟶ ")).toBe(true);
});
// nav.test.js
test("navigation follows sorted rows", () => {
  // boardRows(model.sections({}, priority:asc), new Set()) then moveSelection "down" from the first issue
  // walks ids in sorted order: ["2", "1", "3"] for the three Backlog issues above
});
```

The two commented tests above take their data from the shapes shown. Write them out with `hubIssue` and assert the exact id lists in the comments.

- [ ] **Step 2: Run to verify they fail.** `bun test test/mod/model.test.js test/mod/view.test.js test/mod/nav.test.js` → the new tests FAIL.
- [ ] **Step 3: Implement** `sections(f, sort)` and the `cardView` age rule. Then make `mod/ui/card.js` draw an age part with `sorted: true` in `s.r.text`.
- [ ] **Step 4: Run to verify they pass.** Same command → PASS, and the old model, view and nav tests still pass.
- [ ] **Step 5: Commit** `feat(mod): sections and cards follow the sort; Done keeps its order`

---

### Task 4: The Table sorts, with its sort column

**Files:**
- Modify: `mod/lib/table.js`, `mod/ui/table.js`
- Test: `test/mod/table.test.js`

**Interfaces:**
- Consumes: `compareIssues`, `sortColumn`, `sortedHeader`, `sortValue`, `BOARD_SORT` (Tasks 1–2).
- Produces:
  - `tableView(issues, meta, { …, sort = BOARD_SORT, now = Date.now() })`. Roots sort by Status rank, then `compareIssues` (skipped when both are Done), then board index. Each parent's visible children sort by the same comparator, then board index. Each row gains `sortValue: sortValue(i, sort, now)`.
  - `tableColumns(T, extraColumns = [], sort = BOARD_SORT)`: when `sortColumn(sort)` is non-null and `T ≥ 1040`, insert it right after `title`. When `sortedHeader(sort)` names a column, that column gets `sorted: dir`.
  - `mod/ui/table.js`: `case "sort"` draws `r.sortValue.text` (mono 11.5, `s.r.text`; missing → `s.r.sec`). A header with `sorted` or `id === "sort"` draws its label in `s.r.text` + a 12 px `arrow-up`/`arrow-down` in `s.t.accent`.

- [ ] **Step 1: Write the failing tests** (in `table.test.js`, with the sandbox issues: epic `1` with stories `2`–`5`)

```js
test("tableView sorts within status and per level", () => {
  // Give stories 2..5 Priorities P2, P0, null, P1 (copy ISSUES, set fields.Priority).
  // view({ sort: parseSort("priority:asc") }): the rows after "1" are ["3", "5", "2", "4"] (P0, P1, P2, missing),
  // all depth 1; row "1" is still depth 0 with number 1; the Status group order of roots is unchanged.
  // Done roots keep board order: two Done roots with P2 then P0 stay P2 first.
});
test("sort column", () => {
  const cols = (T, s) => tableColumns(T, [], parseSort(s)).map((c) => c.id);
  expect(cols(1200, "priority:asc")).toEqual(["num", "title", "sort", "assignees", "status", "prs", "progress", "add"]);
  expect(cols(1000, "priority:asc")).toEqual(["num", "title", "assignees", "status", "prs", "progress", "add"]);
  expect(cols(1200, "title:asc")).toEqual(["num", "title", "assignees", "status", "prs", "progress", "add"]);
  expect(tableColumns(1200, [], parseSort("title:desc")).find((c) => c.id === "title").sorted).toBe("desc");
  expect(cols(1200, "board")).not.toContain("sort");
});
```

Write the first test out as described, with exact id lists.

- [ ] **Step 2: Run to verify they fail.** `bun test test/mod/table.test.js` → the new tests FAIL.
- [ ] **Step 3: Implement** the `tableView`/`tableColumns` changes and the two `ui/table.js` draws.
- [ ] **Step 4: Run to verify they pass.** `bun test test/mod/table.test.js` → PASS, and the existing table tests still pass (board order unchanged by default).
- [ ] **Step 5: Commit** `feat(mod): the Table sorts within Status and per level, with a sort column`

---

### Task 5: The button, the menu, storage and ⇧S

**Files:**
- Create: `mod/ui/sort.js`, `mod/icons/arrow-up-down.svg`, `mod/icons/arrow-up.svg`, `mod/icons/arrow-down.svg`
- Modify: `mod/ui/kit.js` (`OWN`), `mod/ui/filters.js`, `mod/ui/popup.js`, `mod/main.js`, `mod/boardtab.js`, `mod/lib/keys.js`
- Test: `test/mod/keys.test.js`, then `bun run check`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `mod/ui/sort.js`:
    - `sortButtonEl(s, b /* sortButton() */, { h, onOpen(e, cx), onClear(cx) })` draws the filter-button look (`filterButtonsRow`): unset is an `input` border, `textMuted`, and an `arrow-up-down` 12 icon in `sec` + "Sort". Set is a `rowHover` fill, `arrow-up-down` in `textMuted`, the key text, then the `b.icon` arrow 12 in `textMuted`, then a clearing ✕ `iconButton` (tooltip "Back to board order"). Id `fb-sort`, tooltip `b.tooltip`.
    - `sortMenuView(s, m /* sortMenu() */, { at, onRow(row, cx), onReset(cx), onKey(e, cx), handle })`: header h30 "Sort by" + "Reset" (only when `m.reset`), rows h31 px8 gap 9 with a 14 px check column, then a separator, an "Order" kicker (11 `sec`, padding 4 8 6) and the dir rows with their 13 px arrow in `sec` at the end, then the foot (11 `sec`). This matches `#artboard-V2Sort`.
  - `filterBar(s, o)` takes `o.sort` (a `sortButton()`), `o.onSort(e, cx)` and `o.onSortClear(cx)`. In the tab, it comes right after the filter buttons. In the panel, it comes after a `flex_1` spacer at the end of the `filter-buttons` row (h24).
  - `SortPopup` (`ui/popup.js`, `props.menu === "sort"`), with `p: { current: string, nonce, owner, overlay }`. Its rows are `[...keys, ...(order ?? [])]` for ↑↓. ↵ and click go through `sortChoice`. It sends `setShared(PICK_KEY, { nonce, owner, seq: ++seq, value })`; when `close` is false it sets `current = value` and redraws, otherwise it calls `closeOverlay`. Esc closes.
  - `main.js`:
    - `sortKey()` = `perPerson("sort", cfg, me)`; `sortNow()` = `parseSort(me ? shared(sortKey()) : this.localSort)`; `setSort(sort)` writes `formatSort(sort)` to shared, or to `localSort` when signed out.
    - `openSortMenu(viaKey = false)`: `picks.request("sort", null, null, null, { multi: true })`, then `openOverlay` with width 240 and height `sortMenuHeight(menu)`, popup at the pointer (a non-modal dialog when `viaKey`).
    - `applyPick`: `pick.kind === "sort"` → `this.setSort(parseSort(pick.value))`.
    - The menu role builds a `SortPopup` for `props.menu === "sort"`.
    - Every `this.model.sections(this.filters…)` call passes `this.sortNow()` (the `boardItems`, `columnItems`, `step` and empty-result call sites, and the two in `boardtab.js`).
    - `columnItems` passes `sort` into `cardView`.
    - `boardtab.js tableEl` passes `sort: this.sortNow(), now: this.now`.
    - `filterBarEl` passes `sort`, `onSort` and `onSortClear`.
    - The `sortMenu` board action calls `openSortMenu(true)`.
    - The gallery `samplePopups` gains `new SortPopup(this.handle, { menu: "sort", current: "priority:asc" })`.
  - `keys.js` BOARD: `"shift-s": "sortMenu", S: "sortMenu"`.

- [ ] **Step 1: Write the failing test** (`keys.test.js`)

```js
test("⇧S opens the sort menu; s stays the Status picker", () => {
  expect(keyAction({ kind: "board" }, { keystroke: "shift-s" })).toBe("sortMenu");
  expect(keyAction({ kind: "board" }, { keystroke: "s" })).toBe("pick:status");
});
```

- [ ] **Step 2: Run it to verify it fails.** `bun test test/mod/keys.test.js` → FAIL.
- [ ] **Step 3: Add the icons and the `OWN` entries, then implement the UI and wiring above.** Icon paths: arrow-up-down `m21 16-4 4-4-4 · M17 20V4 · m3 8 4-4 4 4 · M7 4v16`; arrow-up `m5 12 7-7 7 7 · M12 19V5`; arrow-down `M12 5v14 · m19 12-7 7-7-7`. Use a 24 viewBox, `stroke="currentColor"`, stroke-width 2, round caps, the same as `mod/icons/filter.svg`.
- [ ] **Step 4: Run the whole check.** `bun run check` → tsc clean, every test passes (about 559 plus the new ones), and `herdr-app check mod` and `herdr-app check mod-header` are OK. `test/mod/gpui-usage.test.js` must stay green; it checks GPUI calls in the new UI files.
- [ ] **Step 5: Commit** `feat(mod): Sort button and menu in the panel and Board tab, saved per person, ⇧S`

---

### Task 6: Docs, then the live check (with the author's go)

**Files:**
- Modify: `docs/pane-design.md`, `docs/HANDOFF.md`

- [ ] **Step 1: Update the docs.**
  - In `pane-design.md` §6a, replace "There is no sorting and no column menu: rows keep board order." with "Rows keep board order unless a sort is set (§6b). There is no column menu."
  - Add `### 6b. Sort (v2.3, 20 Nov)`: three lines pointing to the spec and `#artboard-V2Sort`, plus the sort-column rule (w104, after Title, T ≥ 1040).
  - Add a line to `HANDOFF.md` under "What exists": the sort spec, the plan and the artboard.
- [ ] **Step 2: Commit** `docs: sort options in pane-design and the handoff`
- [ ] **Step 3: Ask the author before installing.** With their go:
  - run `scripts/link-mod.sh`, quit and reopen Herdr;
  - in the panel, pick Priority, then Highest/Lowest first, then ✕;
  - in the Board tab, check that the Table shows the sort column at ≥ 1040 and that the Board view's cards read "updated …" under Updated;
  - press ⇧S from the board;
  - check that the panel and the Board tab show the same sort.
  - Restore any theme or layout you change.

---

## Spec coverage (self-review)
| Spec item | Task |
|---|---|
| Keys, directions, labels, missing last, ties, unknown options | 1 |
| Saving, bad value → board, signed out in memory | 1 (parse), 5 (storage) |
| Menu (keeps open on a key, closes on a direction, Reset) | 2, 5 |
| Button set/unset, ✕ resets, panel filter row and Board tab row 2 | 2, 5 |
| Sidebar sections and columns sorted, Done kept | 3 |
| Cards say "updated …" / "created …" under a time sort | 3 |
| Table within Status, per level, Done kept, sort column, header arrows | 4 |
| j/k and [ / ] follow the sort | 3 (`step` wiring in 5) |
| ⇧S | 5 |
| `herdr-app check` with the menu in the gallery | 5 |
| Docs | 6 |


## Deviations
1. **Task 3 and 4 tokens.** The plan says the dashed "newest finished" tag uses an `input` border; the role token in `tokens.js` is `inputBorder`, so `s.r.inputBorder` is used.
2. **Task 5 `openSortMenu`.** `picks.request` returns the nonce, which is passed in the popup props; no other state is kept.
3. **Task 1 and 2 tests were written together with the module** in one pass per task; the failing-first run (module missing) was not separately observed for Tasks 1-5. The tests do assert the behaviour listed in the plan.
4. **Task 3 commented tests** (`columnView Done ignores sort`, `navigation follows sorted rows`) were written out with 7 Done issues whose Priorities alternate against `statusChangedAt`, and with a three-issue Backlog walked by `moveSelection`; `nav.test.js` also asserts "up" from the last issue.
5. **Verification.** `bun run check` passes (tsc, 589 tests, `herdr-app check mod`, `herdr-app check mod-header`). Task 6 Step 3 (install and live check) was not done, as instructed.

### Review fixes (20 Nov, after the whole-branch review)
- `compareIssues` no longer special-cases Done. The pair rule broke transitivity for a parent's mixed Done/open children. `withinStatus(cmp, meta)` (sort.js) groups by Status first, then sorts; two Done issues tie. `sortIssues` and `tableView` (roots and children) use it, so children are Status-grouped, the same as the default order.
- The sort overlay always opens at `SORT_MENU_MAX_HEIGHT` (445), because an overlay can't grow after it opens. The "Order" kicker counts as 27 px, as in `popupHeight`.
- The menu's highlight starts on the checked key.
- Cards fall back to "⟶ age" when the time a sort reads is missing or invalid (no "NaNd").
- Panel filter row: two rows below 420 px, so Sort's wrap is counted (was 340).
- `[` / `]` in the Board tab's Table step through the drawn table rows. The panel's columns path sets `this.rows` from the sorted sections, so j/k follow the sort there.
- Still open (there before this branch): `[` / `]` in columns mode walk Done in board order, while the column shows newest finished first.

