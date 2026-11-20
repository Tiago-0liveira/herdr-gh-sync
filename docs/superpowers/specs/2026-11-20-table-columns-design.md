# Table columns: resize, move, click to sort (design)

20 Nov 2026. Status: **approved 20 Nov.** It builds on the sort options (`2026-11-20-sort-options-design.md`, shipped on `pane-mod`). Once this is approved, the visual design goes on the same canvas (https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU).

## Intent
In the Board tab's Table view (pane-design.md §6a), the author wants to:
- **resize columns** by dragging their edges;
- **move columns** left and right by dragging their headers. `#` and Title stay pinned at the far left;
- **click a header to sort by it.** Clicking the header already sorted on flips the direction.

The sort options spec ruled out sorting from Table headers as a non-goal. This spec reverses that.

## Decided by the author (20 Nov)
1. **Moving is by dragging the header only.** There's no menu.
2. **Every data column sorts on click**, including Linked PRs, Sub-issues and Status.
3. **Title fills the rest.** Other columns get the widths you drag. Title takes what's left, at least 280 px. When everything doesn't fit, the table scrolls sideways.
4. **The narrow-width rules stay** (Linked PRs drops below 940 px, Sub-issues compacts below 800, `#` drops below 680). Your widths and order are kept, and anything that still doesn't fit scrolls sideways.

## Goals
- Drag a header's right edge to resize the column. Header and rows follow live, and the width is saved when you let go.
- Drag a header sideways onto another slot to move the column. A drop marker shows where it will land.
- Click a header to sort, using the same shared sort as the Sort button and menu. Clicking the sorted header again flips the direction.
- Widths and order are saved per person and survive restarts.

## Non-goals
- Hiding columns or a column menu (the `+` column picker is a separate item, §6a).
- Resizing or moving in the panel or in the Board columns view.
- Resizing rows, or a per-column filter.
- Moving `#`, Title or the `+` column.

## Anti-goals
- A click meant to sort that starts a move, or the reverse.
- A drag that stalls or sticks when the pointer leaves the thin handle.
- Header cells and row cells drifting apart in width, even for one frame.
- Writing the shared store on every mouse move.

## Approaches considered
| | Approach | Trade-off | |
|---|---|---|---|
| A | **Our own drag:** a mouse-down on the handle or header starts the drag; `on_mouse_move` and `on_mouse_up` on the **whole table root** track it; widths live in pane state during the drag and are saved on mouse-up | Works with what gpui-kit gives (`on_mouse_move` fires only while the element is hovered, so the root must listen, not the 6 px handle). Header and rows share one width list | **Picked** |
| B | gpui-kit's `h_resizable()` for the header | It only reports sizes when the drag ends (`on_resize`), so the rows lag behind. It's built for panels, not table columns | Rejected |
| C | Move columns with `drag_tab` / drop targets | Those are for Herdr tabs and paths, not our own items | Rejected |

## Behavior

### Columns and what they do
| Column | Resize | Move | Click sorts by |
|---|---|---|---|
| `#` | no | pinned | Number |
| Title | its handle sets the minimum (≥ 280) | pinned | Title |
| Sort column (Priority, Updated, Created, Size, Target date) | yes | yes | its key (click flips the direction) |
| Assignees | yes | yes | Assignee |
| Status | yes | yes | **Status order**: flips the group order (Done first ↔ Backlog first) |
| Linked PRs | yes | yes | **new key `prs`** |
| Sub-issues | yes | yes | **new key `progress`** |
| `+` | no | pinned at the far right | nothing |

### Click to sort
- A press that moves less than 4 px before release is a **click**. Moving 4 px or more starts a **move** (header body) or a **resize** (handle).
- **The first click on a column** sets the shared sort to that column's key in its default direction. **A click on the column already sorted** flips the direction. Board order comes back through the Sort button's ✕ or the menu's Reset.
- The sorted header shows its label in `foreground` and a 12 px arrow (`arrow-up` / `arrow-down`) in `accent`. This is the sort options rule, unchanged.
- **New keys**, which also appear in the Sort menu and apply in the panel and Board columns:

  | Key id | Menu text | Compares | Default | Labels |
  |---|---|---|---|---|
  | `prs` | Linked PRs | the first PR's number, in the PR order of §8 | asc | "Lowest first" / "Highest first" |
  | `progress` | Sub-issues | the % done (`done / total`) | desc | "Least done first" / "Most done first" |

  An issue without PRs or without sub-issues goes last, as all missing values do. Both keys have their own column, so the Table adds no sort column for them.
- **Status** isn't a sort key. Clicking it flips `statusDir` (`"asc"` = board option order, `"desc"` = reversed), **in the Table only**. The panel and Board columns keep the board's Status order. The arrow on the Status header shows only when `statusDir` is `"desc"`. *(My call: reversing the Board columns or the panel sections would be confusing.)*

### Resize
- **Handle:** an 8 px hit zone straddling each resizable header's right border, `cursor_col_resize()`. On hover or while dragging, the border becomes a 2 px `accent` line down the header only.
- **Limits:** min 60 (Assignees in avatar mode: 48), max 480. Title's handle sets `titleMin` (280–800).
- **Live:** while dragging, widths come from pane state, and the header and every visible row read the same list. The value is saved on mouse-up.
- **Double-click on a handle** resets that column to its default width. *(My call.)*

### Move
- A press on a movable header that moves 4 px or more lifts the column. The header gets a `selected` fill, the cursor becomes `cursor_grabbing()`, and a 2 px `accent` vertical drop marker shows at the nearest slot boundary between movable columns. Rows don't move until you drop.
- On mouse-up over a valid slot, the column moves there. Pinned columns can't be passed: nothing drops left of Title or right of `+`. Esc, or a mouse-up outside the table, cancels the move.
- The sort column takes part like any other column. When the sort changes and it disappears, its slot is remembered for when it comes back.

### Width and narrow rules
- Fixed columns use your width, or the default from §6a when you haven't set one. Title gets `T − Σ(others)`, but never less than `titleMin`.
- When `Σ(others) + titleMin > T`, the header and the body **scroll sideways together**, and the content width is `Σ + titleMin`.
- The §6a drop and compact rules still apply first, on `T`. A column that drops keeps its saved width and slot for later. When Sub-issues compacts it uses w96, ignoring a saved width; its saved width comes back at ≥ 800.

### Saving
`setShared(personal("tableLayout", cfg, me), { v: 1, order: [ids…], widths: { id: px }, titleMin, statusDir })`, beside `tableFolds`. Signed out: kept in memory.
- When reading, unknown ids are dropped, missing movable ids are added in their default order, and out-of-range widths are clamped.
- A malformed value reads as the default layout and never throws.

## Structure
- **New `mod/lib/columns.js`** (pure):
  - `parseLayout(v)` and `DEFAULT_LAYOUT`;
  - `layoutColumns(T, layout, sort)` → the visible columns in order, with `{ id, width, label, sorted?, movable, resizable }` and `contentWidth`. This replaces `tableColumns`'s width logic and keeps its drop/compact rules;
  - `resizeTo(layout, id, px)`, `moveTo(layout, id, slot)` and `dropSlot(columns, x)` (from a pointer x in table coordinates to a slot index);
  - `headerClick(sort, layout, id)` → `{ sort?, layout? }`: the next sort, or the flipped `statusDir`;
  - `dragKind(dx)` → click / move / resize (the 4 px rule).
- **`mod/lib/sort.js`:** the `prs` and `progress` keys; `OWN_COLUMN` gains `prs: "prs"` and `progress: "progress"`.
- **`mod/lib/table.js`:** `tableView` takes `layout` (for `statusDir`) and returns `columns` from `layoutColumns`.
- **`mod/ui/table.js`:** header cells get click, handle and drag wiring, and the root gets `on_mouse_move` / `on_mouse_up`. The sideways scroll wraps header and body. The drag state lives on the pane (`this.colDrag`).
- **`mod/boardtab.js`:** `tableLayout()` / `setTableLayout()`, the same pattern as `tableFolds`.

**Acceptance criteria → tests** (the plan writes these first):
| # | Criterion | Test |
|---|---|---|
| 1 | Default layout = §6a's columns and widths at each breakpoint | `columns.test.js` › "default layout matches §6a" |
| 2 | Saved widths are used and clamped; Title gets the rest but not below `titleMin`; `contentWidth` when it overflows | `columns.test.js` › "widths and overflow" |
| 3 | Drop and compact rules still apply; dropped columns keep width and slot | `columns.test.js` › "narrow rules over a custom layout" |
| 4 | `moveTo` reorders movable columns only; pinned ones can't be passed | `columns.test.js` › "move keeps pins" |
| 5 | `dropSlot` maps pointer x to the nearest boundary | `columns.test.js` › "drop slot from x" |
| 6 | `headerClick`: a new column → its key at its default direction; the same column → flipped; Status → `statusDir` flips; `+` → nothing | `columns.test.js` › "header click" |
| 7 | `dragKind`: < 4 px is a click | `columns.test.js` › "click vs drag" |
| 8 | A malformed saved layout → default; unknown ids dropped; new ids added | `columns.test.js` › "parseLayout falls back" |
| 9 | `prs` and `progress` keys order correctly, with missing values last | `sort.test.js` › "orders by prs / progress" |
| 10 | Table with `statusDir: "desc"` puts Done's group first; the panel's sections are unchanged | `table.test.js` › "status order flips in the table only" |
| 11 | `bun run check` green, including `herdr-app check` with a resized/moved table in the gallery | `bun run check` |

## Risks to check early
- **The sideways scroll for header + virtual list together.** Today Title truncates and nothing scrolls sideways. If gpui-kit can't scroll a `uniform_list` body sideways together with a pinned header, the fallback is to clamp every width so `Σ + titleMin ≤ T`. The builder should spike this first and record what they find in the plan's Deviations.
- **The mouse-up being lost** when the pointer leaves the window during a drag. Listen for `on_mouse_up_out` (or `on_mouse_down_out`) on the root to end the drag.

## Left to the builder and the design pass
- The exact look of the handle, the lifted header and the drop marker (on the canvas).
- The scroll container's structure (see the first risk).

## My calls (please check)
- Status's click flips the group order in the Table only, and its arrow shows only when reversed.
- Double-clicking a resize handle resets that column's width.
- Width limits: 60–480, Assignees avatar mode 48, Title min 280–800.
- Default directions for the new keys: Linked PRs lowest first, Sub-issues most done first.
- There's no reset-all-columns control (you chose drag only). Clearing it means deleting the saved layout.
