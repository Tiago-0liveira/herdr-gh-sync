# Sort options: Board, sidebar and Table (design)

20 Nov 2026. Status: **approved; design done** on the canvas: https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU#artboard-V2Sort.

## Intent
Today every view shows issues in "board order": the order the hub stored them in, which is roughly creation order. The hub doesn't keep GitHub's Project item position. The author wants to choose the order instead: by priority, recency, number, title or a Project field. One choice, saved per person, applies to the three places issues are listed:

- **Board**: the columns view (Board tab "Board" view, and the panel at w ≥ 760);
- **Sidebar**: the panel's stacked Status sections;
- **Table**: the Board tab's Table view (§6a).

This overturns `pane-design.md` §6a, which says the Table has "no sorting… rows keep board order".

## Decided by the author (20 Nov)
1. **Keys:** Priority, Updated, Created, Number, Title, Size, Assignee and Target date, plus "Board order" (today's behavior and the default).
2. **One shared sort** for all three views, saved per person like the Table/Board switch.
3. **A Sort button and menu** beside the Assignee / Label / Worker filters, the same control everywhere. There's no sorting by clicking Table column headers.
4. **Done keeps its own order** (newest finished first, with "Show N more" in columns). Sub-issues stay under their parent and are sorted within each level.

## Goals
- Pick a key and a direction in one small menu. Every view re-orders at once.
- Grouping by Status always comes first. The sort only orders issues **within** a Status.
- The choice survives restarts and is the same in the panel and the Board tab.
- `j`/`k`, `[`/`]` and Home/End follow what's on screen, which is the sorted order.

## Non-goals
- Sorting on the hub (`GET /issues?sort=`). The pane already holds every issue, so sorting costs no hub or GitHub calls.
- Syncing GitHub's Project item position, or reordering by drag.
- Multi-key sorts, a different sort per view, or sorting from Table column headers.
- Sorting by Labels, Estimate, Iteration, Start date or Worker (they can be added later as entries in `SORT_KEYS`).
- Any change to Status grouping or to filters.

## Anti-goals (a failure even if it works)
- A sort that makes Done jump around or drops its newest-5 cut.
- A sort that breaks up the Table's parent/child tree.
- Issues reshuffling while the author's selection jumps to a different issue: the selection follows the issue (by key), not the row index.

## Approaches considered
| | Approach | Trade-off | |
|---|---|---|---|
| A | **A pure sort module in the pane** (`mod/lib/sort.js`) used by `model.sections` and `tableView` | No hub change, no API cost, unit-testable, and live events re-sort for free | **Picked** |
| B | The hub sorts `GET /issues` | Needs hub, store and API work, and the pane would still have to re-sort after each live event | Rejected |
| C | Sync GitHub's Project item position as "board order" | Answers a different question (manual order); costs GitHub queries | Out of scope; possible "Later" |

## Behavior

### Keys and directions
| Key id | Menu text | Compares | Default direction | Direction labels |
|---|---|---|---|---|
| `board` | Board order | hub insertion order | (none) | (no direction rows) |
| `priority` | Priority | the Priority field's **option order** from `GET /meta` (P0, P1, P2…) | asc | "Highest first" / "Lowest first" |
| `updated` | Updated | `updatedAt` | desc | "Newest first" / "Oldest first" |
| `created` | Created | `createdAt` | desc | "Newest first" / "Oldest first" |
| `number` | Number | `number` | asc | "Lowest first" / "Highest first" |
| `title` | Title | `fields.title`, `localeCompare` with `{ numeric: true, sensitivity: "base" }` | asc | "A → Z" / "Z → A" |
| `size` | Size | the Size field's option order (XS…XL) | asc | "Smallest first" / "Largest first" |
| `assignee` | Assignee | the first login in `fields.assignees`, case-insensitive | asc | "A → Z" / "Z → A" |
| `target` | Target date | `fields["Target date"]` (ISO date) | asc | "Soonest first" / "Latest first" |

- **Missing values always go last**, in both directions: no priority, no assignee, no number (a local `L-3` issue not yet on GitHub), and so on. GitHub's Project table does the same.
- **Ties** fall back to board order, so the sort is stable and repeatable.
- A select option not in the field's list (renamed on GitHub) sorts after the known options and before missing values.

### Where it applies
- **Sidebar (stacked sections):** the issues inside each section are sorted. Done keeps today's order.
- **Board columns:** each column is sorted. Done keeps `columnView`'s newest-finished-first order and its 5-issue cut.
- **Table:** top-level rows are sorted within their Status group (Done keeps today's order). Each parent's visible children are sorted the same way, level by level. The `#` row numbers follow the new order.
- **My agents** keeps its own order (newest claim first), and so do filter menus.

### Control
- **Board tab, row 2:** a `Sort` button after the Worker button, styled like the filter buttons (§8):
  - With board order it reads "Sort" (unset look).
  - Otherwise it uses the set look and reads "Priority ↑" / "Updated ↓", with a trailing ✕ that resets to board order without opening the menu.
- **Panel (sidebar and columns):** the same button (h24) at the right end of the filter row under search. The header doesn't change. (Decided 20 Nov at design review; replaces the header icon.)
- **Table sort column:** when the key isn't already a Table column (Priority, Updated, Created, Size, Target date), a w104 column appears after Title. It shows the sorted value (`P0`, "4m" under the "Updated" header, "Nov 28", with missing values as a dim "—"), and its header is in `foreground` with the direction arrow. For Title, Number or Assignee, the existing header gets the arrow and nothing is added. Board order adds nothing. In the width rules it drops before Linked PRs. (Decided 20 Nov at design review.)
- **Board cards under a time sort** (Updated or Created): the card's age reads "updated 4m" / "created 2d" in `foreground`. Done's header gets a dashed "newest finished" tag while any sort other than board order is set.
- The direction arrow is an icon (`arrow-up` / `arrow-down`), and the button and menu use `arrow-up-down`. See the artboard `#artboard-V2Sort`.
- **Menu** (overlay, the same pattern as the filter menus and the agents mod's `sortMenu`):
  - kicker "Sort by", then one radio row per key with a check on the current one;
  - when the key isn't Board order, a separator, kicker "Order", and two radio rows with that key's direction labels.
  - Picking a key applies it with its default direction and keeps the menu open. Picking a direction applies it and closes the menu. Esc closes.
- **Keyboard:** `⇧S` opens the sort menu from the board, the columns or the Table. Lowercase `s` stays the Status picker. Inside the menu: ↑↓ move, ↵ choose, Esc closes.

### Saving
- `setShared(personal("sort", cfg, me), "<key>:<dir>")`, for example `"priority:asc"`, next to `boardView`. Board order is saved as `"board"`.
- Signed out (no `me`): kept in memory for the session, as `localView` is today.
- An unknown or malformed value reads as board order and never throws.

### Live updates
When a live event changes a sorted field, the issue moves to its new place at the next render. The "fresh" highlight already marks it. The selection stays on the same issue.

## Structure (modules and tests)
**New `mod/lib/sort.js`** (pure, no gpui imports):
- `SORT_KEYS` (the table above);
- `parseSort(str) → { key, dir }`, defaulting to board, and `formatSort(sort) → str`;
- `compareIssues(sort, meta) → (a, b) => number`, where ties return 0 so callers keep board order;
- `sortIssues(list, sort, meta)`, a stable sort that returns a new array;
- `sortMenu(sort) → rows`, `sortButtonText(sort)`, `isDefaultSort(sort)`.

**Changes:**
- `model.sections(f, sort)` sorts each section except Done.
- `tableView(..., { sort })` replaces the `a.n - b.n` tie-break and the children's board-order sort with `compareIssues`, except for Done.
- `main.js` and `boardtab.js`: the button, the header icon, the overlay, `⇧S`, and saving.
- `view.js`: `sortButton(sort)` for the filter rows; `table.js`: `tableColumns` adds the sort column.

**Acceptance criteria → tests** (the plan writes these first):
| # | Criterion | Test |
|---|---|---|
| 1 | Every key orders correctly in both directions | `sort.test.js` › "orders by <key> asc/desc" (one per key) |
| 2 | Missing values go last in both directions | `sort.test.js` › "missing values last" |
| 3 | Ties keep board order | `sort.test.js` › "stable on ties" |
| 4 | Priority and Size follow the `meta` option order; unknown options come after known ones | `sort.test.js` › "select option order" |
| 5 | A bad saved value reads as board order | `sort.test.js` › "parseSort falls back" |
| 6 | The menu rows, checks and direction labels | `sort.test.js` › "sortMenu rows" |
| 7 | Button text: unset vs "Priority ↑" | `sort.test.js` › "sortButtonText" |
| 8 | Sections sort within each Status; Done is untouched | `model.test.js` › "sections honour sort, Done keeps order" |
| 9 | Columns: Done still newest 5 under any sort | `view.test.js` › "columnView Done ignores sort" |
| 10 | Table: roots sorted within Status, children sorted per level, tree intact, Done untouched | `table.test.js` › "tableView sorts within status and per level" |
| 11 | j/k and [ / ] follow the sorted order | `nav.test.js` › "navigation follows sorted rows" |
| 12 | Table adds the sort column only for keys with no column of their own, and drops it before Linked PRs | `table.test.js` › "sort column" |
| 13 | Both mods still pass `herdr-app check` with a sort menu in the gallery | `bun run check` |

## Left to the builder and the design pass
- Pixel details beyond the artboard.
- The `sort` icon SVG (Lucide `arrow-up-down`, as the other icons are).
- Whether the menu overlay reuses `FilterPopup` or gets its own small copy.

## My calls (please check)
- Default directions and their wording (table above), and missing values last.
- `⇧S` as the shortcut.
- Picking a key keeps the menu open; picking a direction closes it.
- The Table's Done rows also keep today's order, consistent with the other two views.
- The doc isn't committed yet, because the working tree has the uncommitted picker fix. Tell me if you want it committed on its own.
