# herdr-gh-sync pane: design handoff

Source of truth for building the pane mod (`mods/herdr-gh-sync/`). It covers design only: the look, the layout rules, states, motion, keys and overlays. Hub behaviour is in `herdr-gh-sync-spec.md`.

- **Design canvas (private):** https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU
  - `#artboard-Main`: the board at 340 px in graphite, paper, win98 and atom-one-dark
  - `#artboard-Tokens`: every element's token in all six themes
  - `#artboard-Breakpoints`: narrow 240, default 340, wide 600, short 340×380, and the board at 1680 with columns
  - `#artboard-Issue`: a conflict (graphite, 360), an error with retry (paper, 360), and a wide issue with the fields sidebar (960)
  - `#artboard-Editing`: inline title edit, body edit, 409, comment composer, status and assignee pickers, row menu, new-issue dialog
  - `#artboard-States`: loading, hub unreachable, GitHub paused (win98), live update, empty search, empty column and L-3, no token, token refused
  - `#artboard-Settings`: the settings view, filter, cycle and My agents popups, the comment menu, and the issue opened beside
- The mocks render the real hex values from `herdr-themes.json` under the same token names. The win98 mocks use Pixelify Sans in place of Pixelated MS Sans Serif, which the layout supplies at run time.
- New icons: `docs/pane-icons/*.svg`, in the same Lucide style as Herdr's shipped icons.

## 1. Principles

1. **It looks like a shipped Herdr panel.** It uses the idiom of `agents`, `changes` and `files`: rows rather than boxed cards, rounded 8 hovers, an 11.5 px dim section kicker, a 42 px header with a bottom border, and the whole panel drawn as one rounded card. Boxed cards appear only in board-columns mode.
2. **Every color is a `theme()` token.** Tints are a token plus an alpha value. The only computed color is the ORANGE status, a 50/50 mix of two tokens. GitHub label colors are not used, because they would break theming.
3. **Only abnormal states get color.** Synced is a dim check mark. Pending is accent, Conflict is `working`, Error is `blocked`. The quiet case stays quiet.
4. **The pane shows sync state but never starts a sync.** No button anywhere starts a cycle. Retries are the hub's job, and the pane says when the next one is.
5. **It doesn't invent.** Everything here maps to an item in the spec's "herdr pane" section or to a hub API field.

## 2. Frame and placement

- `mod.json`: `{ "place": "right", "size": 340, "focusable": true }`.
- **Docked copy:** the root is `v_flex().id("root").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)`, with `.on_size_change(...)` and `.track_focus(this.handle).on_key_down(...)`. This is exactly the frame of the shipped Files and Changes panels. Check with `herdr-app shot` where Herdr docks it. If it lands flush against the window edge instead of inside `work-body` (which has 8 px gaps), keep the card look anyway: it matches the right-hand panel people already see.
- **Split copy** (`run("pane.split", { direction: "right", mod: "herdr-gh-sync", props: { issue: <id> } })`): it renders the issue view only, with no board, no back button and no outer border or radius, because the layout's pane frame (radius 10, border, focus ring) draws those. The background is `t.background`. It uses the issue-view width rules below at its own width.
- **Overlay copies** (popups and dialogs): `props().menu` or `props().dialog` picks the role. The `agents` mod's `sortMenu` uses the same pattern.

## 3. Token map

`t = theme()`. "sec" means secondary meta text: `t.dim`, or `t.muted` in win98 (see §12). `alpha(c, a)` appends a 2-digit alpha to a 7-digit token, which is what `agents` does with `t.blocked + "26"`. Tokens that are already 9 digits (`hover`, `selected`, `border`, `input` in dark themes) must not get a second alpha.

### Surfaces and text
| Element | Token |
|---|---|
| Pane background | `background` (win98: `surface`) |
| List area | none (win98: `input` well, with a 1 px `border` sunken edge) |
| Row hover | `hover` |
| Row selected (keyboard cursor, open issue) | `selected` (win98: `accent` with `accent_foreground` text) |
| Header and section dividers | `border` |
| Input border | `input`; focused: `accent` |
| Title and body text | `foreground` |
| Second lines, field labels | `muted` |
| IDs (`#108`, `L-3`), times, counts | sec (`dim`) |
| Popup and dialog background | `popover` |
| Board column well | `canvas` (win98: `input`) |
| Board card | `background` + 1 px `border`; selected: `accent` border |
| Avatar (initials) | `raised` background, `muted` text; unassigned: dashed 1 px `input` ring |

### Status (from the board option's GitHub color, read from the board and never hard-coded per name)
| GitHub color | Token | Shipped board |
|---|---|---|
| GREEN | `ansi2` | Backlog |
| BLUE | `ansi4` | Ready |
| YELLOW | `ansi3` | In progress |
| PURPLE | `ansi5` | In review |
| ORANGE | mix(`ansi1`, `ansi3`) 50/50 in RGB | Done |
| RED | `ansi1` | none |
| PINK | `ansi9` | none |
| GRAY | `ansi8` | none |

Status appears as an 8 px dot next to a `foreground` label. The color is never the only cue, because the label is always there.

### Sync state
| State | Card glyph (12 px) | Issue-view badge (h18, radius 5, 10.5 semibold) | Tooltip / meta text |
|---|---|---|---|
| Synced | `check.svg`, `dim` | `hover` bg, `muted` text "Synced" | "Synced 4 min ago" |
| Pending | `clock.svg`, `accent` | `alpha(accent, 16%)` bg, `accent` text, "Pending · 2 changes" | "Pending: 2 hub changes not on GitHub yet · synced 9 min ago" |
| Conflict | `git-compare.svg`, `working` | `alpha(working, 16%)` bg, `working` text | "Conflict: hub value kept; GitHub's is in a comment" |
| Error | a 14×14 "!" pill: `alpha(blocked, 16%)` bg, `blocked` 10.5 bold | `alpha(blocked, 16%)` bg, `blocked` text "! Error" | "Push failed: Assignees · next try 12:46" |

The Error pill is the same element as the compact "Needs you" pill in `agents`.

### Agents, priority, size, labels, links
| Element | Token |
|---|---|
| Worker chip (an agent's claim): h16, px5, radius 4 | `alpha(working, 16%)` bg, 5 px `working` dot, `foreground` 11 px text |
| My agents row status | 6 px `working` dot (a claim means In progress) |
| A live spinner (only for something actually in flight: connecting, reconnecting, saving) | `spinner.svg`, `.spin(900)`, `working` or `muted` |
| P0 / P1 / P2 | 11 px mono semibold: `blocked` / `working` / sec |
| Size XS..XL | 11 px mono, `muted` text, 1 px `input` border, radius 4, h16 |
| Label | 11 px, `muted` text, 1 px `border` border, radius 4, h16 (h18 in the issue view); no GitHub color |
| Sub-issue progress | 22×3 bar: track `input`, fill `muted`; "2/5" in sec |
| Linked PR state | open `ansi2`, merged `ansi5`, closed `ansi1` (icon and word) |
| Mention token in the composer | `alpha(accent, 18%)` bg, `accent` text |
| Live-update wash | `alpha(accent, 14%)` overlay |

### Connection, banners, buttons
| Element | Token |
|---|---|
| Connection dot: live / reconnecting / unreachable | `ansi2` / `working` / `blocked` |
| "1 error" in the cycle strip | `blocked` |
| GitHub-paused banner | `alpha(working, 10%)` bg, `alpha(working, 35%)` border, `working` icon, `foreground` and `muted` text |
| Hub-unreachable banner, error notice | the same with `blocked` |
| Conflict notice | the same as the paused banner (`working`) |
| Primary button (one per view: Comment, Save, Create) | `solid` bg, `solid_foreground` text |
| Secondary button | `background` bg (win98: `surface`), 1 px `input` border, `foreground` text |
| Plain button | `muted` text, `hover` bg on hover |
| Disabled primary | `raised` bg, `dim` text |

### Contrast (computed from herdr-themes.json, WCAG ratio against the row background)
| | graphite | ink | moss | atom | paper | win98 (on the `input` well) |
|---|---|---|---|---|---|---|
| foreground | 15.2 | 15.5 | 14.9 | 13.3 | 17.2 | 21.0 |
| muted | 6.2 | 6.2 | 6.1 | 5.7 | 5.5 | 10.4 |
| dim | 3.3 | 3.3 | 3.2 | 3.1 | 3.0 | 3.9 |
| accent | 8.1 | 8.7 | 8.4 | 6.5 | 5.7 | 16.0 |
| working | 10.2 | 10.4 | 10.0 | 8.9 | 4.9 | 4.2 |
| blocked | 6.0 | 6.2 | 5.9 | 4.8 | 5.0 | 4.0 |
| ansi2 (green) | 8.6 | 9.1 | 9.0 | 7.6 | 5.1 | 3.1 |
| orange mix | 8.2 | 8.5 | 8.3 | 6.5 | 5.9 | 6.9 |

What follows from these numbers:
- `dim` is about 3:1 everywhere. Use it only for meta that is also available elsewhere (IDs, times, counts), the way Herdr already does. Never use it for something a person must read to act.
- In win98, colored marks pass only on the white `input` well. On face gray (`surface` #c0c0c0) green measures 1.7, `blocked` 2.2 and `dim` 2.2. So in win98 the list and every banner or notice sit on `input`, secondary text uses `muted`, and P0 and error text use `ansi1` (7.8) instead of `blocked`, with `ansi3` (5.2) for `working` text.
- In paper, every colored token measures 4.7 or more on white, so no override is needed.

## 4. Type scale (px at zoom 1; GPUI scales by zoom)

| Size | Weight | Use |
|---|---|---|
| 15 | semibold, line 21 | Issue title (view and edit), dialog title |
| 13 | regular | Row titles, body markdown (line 19), inputs, My agents rows, primary text |
| 12.8 | regular | Popup menu rows (Herdr menu size) |
| 12.5 | regular | Link, sub-issue and PR rows in the issue view |
| 12 | regular / medium | Second lines, field labels and values, chips, buttons in the pane, section header labels (medium), banners |
| 11.5 | medium | Kickers: "My agents", "Description", "Comments 3" (sec) |
| 11 | regular | Cycle strip, IDs (mono), times, counts, Size and priority (mono semibold), Worker chip |
| 10.5 | semibold / bold | Pills and badges, the "!" pill |
| 9 | bold | Count badge on the filter button |
| 8 | bold | Avatar initials (16 px avatar); 8.5 on the 20 px avatar |

- UI font: the layout's `ui_font` (Geist in main). Don't call `font_family` except for IDs.
- Mono for IDs, `L-<n>`, the hub URL and key hints: `settings().font_family ?? "JetBrains Mono"`, like shepherdr's `ID_FONT`. In win98, keep IDs in the UI font (see §12).

## 5. Spacing, radii, heights

| Thing | Value |
|---|---|
| Pane radius | 10 (win98 0) |
| Rows, cards, banners, notes, column wells | radius 8 |
| Controls (icon buttons, inputs, chips, dropdowns, field hover) | radius 6; search field 7; popup menu rows 7 |
| Tags, pills, Size, labels, Worker chip | radius 4–5 |
| Popup surface | the Herdr overlay frame (border, corners and shadow come from Herdr), inner padding 5 |
| Dialog surface | the Herdr dialog frame; header 48, body padding 16/18 with gap 12, footer 56 |
| Pane header | h42, pl14 pr8, gap 4, `border_b`; title 13 semibold, truncates; project subtitle 12 sec |
| Icon button | 24×24, icon 14 (plus 15), `muted`; hover `hover` bg and `foreground` |
| Cycle strip | h28, px14, gap 6, 11 px, `border_b` |
| Banner | margin 8 8 0, padding 8/10, gap 9, icon 14, line 16; one-line variant h28 |
| Filter bar | padding 8 8 4; search h28; active-chip row padding 2 8 4, gap 4, chip h22 |
| Dropdown filter (wide) | h24, padding 0 6 0 8, 1 px `input`; set: `hover` bg and `foreground` |
| List | padding 0 8 8, rows with no gap (the hover fills them) |
| Section header (stacked) | h30 including pt6, px8, gap 6: chevron 11, dot 8, label 12 medium, count 11 sec |
| Row, two-line | py7 px8, gap 10, avatar 16 (mt2), line 1 h20, gap 2, line 2 h16: **52 px** total |
| Row, one-line (narrow) | h30, px8, gap 8 |
| Line-2 items gap | 6 |
| "Show more" / "No issues" line | h28, pl32 |
| My agents | `border_t`; header h34 (pt8); rows h30, px8, gap 9, icon 16; at most 3 rows shown, the rest scroll |
| Board column | header h32; well padding 6, gap 6; card padding 8/10, gap 6 |
| Issue view body | px14 (px20 at ≥ 760); title pt12 (pt16 wide) |
| Field row | min_h 28, px6 (the hover bleeds -6), label width 78 (84 in the sidebar) |
| Issue kicker (h2) | h30, text at the bottom with pb6 |
| Link / sub / PR row | h28, gap 8 |
| Comment | py8, gap 8, avatar 20, header h20 |
| Composer | margin 8 14 12, padding 6 6 6 10, radius 8; auto-grow 1–8 rows; send button h24 |
| Fields sidebar | w280, `border_l`, px14 py8 |
| Popup widths | status 220 · assignees/labels/milestone/iteration 260 · row menu 230 · filters 280 · cycle 280 · My agents 320 · comment menu 200 |
| Popup row | h31, px8, gap 9; kicker 11 sec, padding 4 8 6; separator 1 px `border`, my4 |
| Buttons | h24 in the pane, h32 in dialogs and empty states |

## 6. Breakpoints

`w` and `h` come from the root's `on_size_change`. **Check once** that the reported width already includes zoom (log it at zoom 1 and 1.2 with the pane dragged to a fixed width). If it doesn't, divide by `settings().zoom` before comparing.

| Name | Width | Board | Card | Filters | Cycle strip | Issue view |
|---|---|---|---|---|---|---|
| **Narrow** | `w < 300` (usable down to ~200) | Stacked, foldable status sections | One line, h30: `id · [worker dot] · title · sync glyph`. Line 2 and the avatar drop. A claim shows as a 5 px `working` dot before the title. | Search folds into a header icon (it expands over the header row while typing). The filter button shows the active count. No chips. | `next 3m · 3 waiting · 1 error` (drops "Cycle 12:41") | Single column. Field labels sit above values (stacked 2-line fields). The composer is one line. |
| **Default** | `300 ≤ w < 460` (340 default) | Stacked sections | Two lines. Line 1: title + sync glyph. Line 2: `id · Worker chip · priority · sub progress · Size`. | Search field + filter button (popup). Active filters show as removable chips that wrap. | `Cycle 12:41 · next 3m · 3 waiting · 1 error` | Single column. The six key fields first (Assignees, Priority, Size+Estimate, Labels, Iteration, Parent; Worker when set) + "N more fields". Then Description, Sub-issues, Links, Linked PRs, Comments, and the composer pinned at the bottom. |
| **Wide** | `460 ≤ w < 760` | Stacked sections (one list reads better than two cramped columns) | Two lines. Line 1: `id · title · age ("4m") · sync glyph`. Line 2 adds labels (up to 2, then "+n") and the parent ("↳ #101 Epic…"). The project subtitle shows "· 37 issues". | Search + three dropdowns (Assignee, Label, Worker), each a popup. No filter button. | `Last cycle 12:41 · next 12:46 (in 3m) · 3 changes waiting · 1 error` | Single column. Fields in a two-up grid (two label/value pairs per row). |
| **Board** | `w ≥ 760` | **Columns side by side**, one per Status in board order. Width = `clamp(floor((w − 16 − 8·(n−1)) / n), 220, 300)`; when `n·220 + gaps > w`, columns are 240 and the row scrolls sideways (`overflow_x_scrollbar`). Each column scrolls on its own. Done shows the newest 5 + "Show N more". | Boxed card. Meta row: `id · priority · Size · ⟶ age · sync glyph`. Title up to 2 lines (`whitespace_normal().max_h(36).overflow_hidden()`). Bottom row: avatar · Worker chip · progress · first label. | Search (w320) + three dropdowns | Full (as Wide) | **Main + fields sidebar**: main `flex_1` (min 360) holds the title, meta, notices, body, sub-issues, links, PRs, comments and composer; the sidebar (w280) holds every field + a Sync block (state, last matched, reaches GitHub). |

Width-driven drop order, applied first to last as a card gets tighter at any breakpoint: labels → parent → age → Size → sub progress → priority (P0 always stays) → Worker chip (it becomes a dot) → avatar. The title truncates at the end (`truncate()`). IDs, the sync glyph and the error pill never drop.

**In board mode**, My agents moves out of the bottom dock into a header dropdown ("My agents 2 ▾", a popup), so the columns get the full height.

### Height rules
- `h < 420`: the cycle strip folds into the header as a connection dot (plus an error-count pill when there are errors). Its full text goes in a tooltip, and a click opens the cycle popup. My agents folds to a single 30 px line ("My agents 2 · claude-1 on #108 · …"); a click opens the My agents popup. The chip row hides, and the count stays on the filter button.
- `h < 260`: the search field folds into a header icon as well, leaving the header and the list.
- Banners never fold away (they carry important state). Below 420 they drop to one 28 px line, with the second line in a tooltip.
- Issue view below 420: field rows collapse to "Fields ▸", and the composer becomes a 32 px "Comment…" row that expands on focus.

### Split pane vs docked
The rules are the same except: there is no board (the copy shows one issue, followed live), no back button and no own card border. The header shows id, sync badge and ⋯. Closing it is `pane.close`. At ≥ 760 the split uses the main+sidebar layout. The docked copy at ≥ 1200 may also show the issue as a right detail pane (w420) beside the board instead of replacing it. That is the only layout addition. Build it last; it isn't required for v1.

## 7. Views and navigation

An in-pane stack: `board → issue → (back)`, and `board → settings → (back)`. Back is the header chevron, Esc, or ⌘[. The board keeps its scroll position, folds and selection while an issue is open. Opening an issue from My agents, a link, a sub-issue or a toast pushes it on the stack (issue → issue → back works). The new-issue form is a dialog, not a view (§10).

## 8. Components

**Pane header** · `[title "hgs-sandbox" 13 semibold] [subtitle "· Board" 12 sec] … [filter ⓘ count] [+] [⚙]`. The title is the Project's short name from `GET /sync` or the config. In the issue view: `[‹] [#id mono] [breadcrumb at wide] … [sync badge] [open beside] [⋯]`.

**Cycle strip** · `[conn dot] Cycle 12:41 · next 3m · 3 waiting · 1 error`. It comes from `GET /sync` plus the `/events` cycle messages, and a minute timer re-renders the relative parts. It shows "waiting" and "errors" only when non-zero. It is display only and never clickable as a sync action (in short panes, the click opens the read-only cycle popup).

**Banner** · icon 14 + two lines. *GitHub paused*: line 1 is exactly "GitHub sync paused since <time>, <n> changes waiting"; line 2 is "GitHub isn't answering. Edits still save to the hub and go out in order when it's back." (or "GitHub budget is low; …" when the hub reports a budget pause). *Hub unreachable*: "Can't reach the hub" / "Showing the copy from 12:52. Editing is off until it answers." + a spinner and "Reconnecting · next try in 8 s". Order when both apply: hub unreachable first (it hides the paused banner, because the pane can't know).

**Filter bar** · search field (`InputState`, placeholder "Search issues", "/" key hint, a clear ✕ when it has text). Filters: Assignee (people + Unassigned), Label, Worker (agents + "Any agent"). These map one to one onto `GET /issues?assignee=&label=&worker=&q=`. Saved per person with `setShared("herdr-gh-sync.filters/<hub-url>/<user>", {...})`, which persists in shared.json and is shared by the docked copy and any splits. Do not use `localStorage`, which is per copy.

**Status section** (stacked) · chevron, dot, name, count. A click on the header folds it. Done is folded by default and shows "11 done · show". An empty section shows its header with count 0, and when unfolded a "No issues" line. Order is the board's option order. Every section always shows, because the spec has no status filter.

**Board column** · header: dot, name, count, and a "+" on the right (new issue in this status). Empty column: a centered "No issues" + a plain "+ New in <Status>" button.

**Issue row / card** · anatomy in §6. Click opens the issue. Right-click opens the row menu popup. Hover shows the tooltip on the sync glyph. The selected row (keyboard cursor, or the issue open in the stack) gets the selected fill. A claimed issue shows the Worker chip, the same for everyone. For other people's agents the chip's tooltip names the owner ("vps/codex-2 · @jma's agent · since 12:31").

**Hub-born `L-<n>`** · the id shows as `L-3` in the same id style. The sync glyph is Pending. In default width and wider, line 2 ends with "not on GitHub yet" (sec). Tooltip: "Created in the hub · gets a number at 12:46". When GitHub returns #125, only the id text changes: no move and no flash.

**Sync badge** · §3. The card has the glyph only. The issue header has the badge. The issue meta line has "synced 4 min ago" (Synced/Conflict) or "last matched GitHub 22 min ago" (Pending/Error).

**Agent chip** · §3. My agents rows: `[agent icon 16 muted] mbp/claude-1 · #108 Title (sec, truncates) · 42m · working dot`. Use `icons/agent.svg` for every agent, or the program's icon from Herdr's program table when the agent part of the name matches a known program key (`claude`, `codex`, …) via `icon(p)` as in `agents`. A click opens the claimed issue.

**Issue view sections**, in order:
1. Title (click or `e` to edit).
2. Meta line: status pill (dot + name + ▾, opens the status picker), "@author opened 2d ago", the sync age, and at wide "sub-issue of #101 Epic…".
3. Notices (0–n): Conflict, Error, 409. They sit above the fields.
4. Fields (§6 per width). Every value is clickable and opens its editor (§9). A field with a pending change shows a 12 px accent clock after its value. A field that conflicted shows the `working` compare glyph. A field whose push failed shows a `blocked` "!".
5. Description: `TextView.markdown`, with an "Edit" plain button in the kicker row.
6. Sub-issues "2/5" + a 60×3 progress bar + rows (dot, id, title, Worker chip, sync glyph) + "Add sub-issue" (a popup that searches issues).
7. Links: "Blocked by", "Blocks", "Relates to" rows (kind label w68 sec, id, title, glyph) + "Link" (popup: kind, then search).
8. Linked PRs: read-only rows (PR icon in its state color, `#57`, title, state word). No add or remove.
9. Comments "N": avatar initials, login, a "via hub" tag for comments posted through the hub, the time, a "pending" tag until posted, and ⋯ on your own comments (Edit, Copy text, Delete…). A comment deleted on GitHub shows dim italic "Deleted on GitHub". The `Overwritten by hub` comment shows author "hub" (a server icon avatar), a `working` "Overwritten by hub" tag and an `alpha(working, 7%)` wash. The conflict notice's link scrolls to it with `ScrollHandle.scroll_to_item` and gives it the live-update wash once.
10. Composer, pinned at the bottom (§9).

**Conflict notice** · icon + "Status: the hub's value won" + "Changed on both sides in one cycle. GitHub had **In review** (@jma on github.com, 12:38); the hub pushed **Ready**." + the link "See the “Overwritten by hub” comment". One notice per conflicted field, stacked. It stays as long as the hub reports the issue as Conflict.

**Error notice** · "!" + "<Field> didn't reach GitHub" + GitHub's reason + the retry state: "The hub retries every cycle: failed 3 times since 12:20, next try 12:46." + "Your other changes here were pushed." + the queued change ("Queued: Assignees + @ana · by @tiago 12:19"). There is no retry button: the person fixes the field, and the next cycle carries the new value.

**Settings view** · sections Hub (URL input + Save → `exec("hgs", ["config","set","hub_url",url])`; Connection: state, since, last event; Project), Token (signed in as user and role; a masked token tail; "Run hgs login"), Sync, read-only (last cycle, duration and points, next, waiting, errors, GitHub budget, and the line "An admin can run a cycle early with `hgs sync run`"), This pane (saved filters; the config path). Every row is label w96 `muted` 12, value 12.

**Empty and error states** · centered block, 28 px side padding: icon 22 dim, heading 13 semibold, 12 `muted` text, then buttons h32. Cases: no config or token ("Not signed in to the hub", which points to `hgs login`, button "Run hgs login" → `run("terminal.open", { argv: ["hgs","login"], place: "down" })`), token refused (401, `blocked` key icon), empty search ("No issues match “…”" + Clear search / Clear filters).

## 9. Editors

- **Title**: in place, an `Input` with a 15 semibold value, 1 px `accent` border, radius 6, and a -8 px bleed so the text doesn't move. ↵ saves, Esc cancels. While saving, the header shows a spinner and "Saving…" (sec 11).
- **Body**: a `TextareaState` (markdown source, mono 12/18, auto-grow 6–24 rows, `accent` border) + "Cancel" / "Save" (⌘↵ / Esc).
- **Single-selects** (Status, Priority, Size, Iteration, Milestone): a popup list with the current value checked. Status shows dots and 1–5 key hints. Iteration lists current, next and previous, with dates.
- **Multi-selects** (Assignees, Labels): a popup with a search input, checkbox rows (avatar for people), Space toggles and ↵ closes. The assignee popup's footnote reads "Only people with access to <repo>".
- **Number** (Estimate): a `NumberInput` popup. **Dates** (Start, Target): a `DatePicker` popup + "Clear".
- **Worker**: a text popup (`machine/agent`) + "Clear claim". **Created by**, **author**, **created** and **updated** are read-only.
- **Parent / sub-issues / links**: a popup that searches issues by id or title, as in the filter search.
- **Comment composer**: a `TextareaState`, auto-grow 1–8 rows, 13/19. The border is `input`, and `accent` when focused. Footer line (sec 11.5): "Posts to GitHub at the next cycle as “@<user> via hub”". "Comment" is the primary button, disabled when empty. ⌘↵ sends. The new comment appears at once with a pending tag.
- **409 (stale version)**: the editor stays open with your draft and a `working` note: "@jma changed this issue while you were editing" / "Title and Labels changed at 12:47. Your text is kept here; nothing was saved." + their value in a `hover` block. Buttons: "Use theirs" (secondary) and "Save mine" (primary, which re-sends against the new version from the 409 body). The rest of the view refreshes from the 409 body at once. A 409 on a picker change (no draft to keep) re-applies the pick against the new version only if that field didn't change. Otherwise it shows a toast ("#115 Status changed by @jma; your change wasn't saved") and opens nothing.
- **Hub unreachable**: every editor is disabled (values not clickable, composer hidden), and a draft already being typed is kept.

## 10. Overlays per action

| Action | Kind | Notes |
|---|---|---|
| Field picker opened with the mouse | `popup`, `at: "pointer"` | A separate mod copy. Pass `{menu, issue, version, field, options, current}` in props. It writes the result to `setShared("herdr-gh-sync.pick", {...nonce})`, and the main copy does the PATCH, so the main copy is the only writer and the only one handling 409. |
| Field picker opened with a key | `dialog`, width 260, `modal: false` | A mod doesn't know its own window position, so a keyboard-opened popup can't anchor to the row. First try gpui-kit's in-tree `Popover` anchored to the field; if it clips inside the block, use the small dialog. |
| Row right-click menu | `popup` at pointer | Open, Open beside, Status, Assignees, Labels, Priority, Copy link, Open on github.com (`exec("open", [url])`: a browser link, not an API call), Close issue |
| Filters (narrow and default) | `popup` | Chips per group, "Clear filters" |
| Filter dropdowns (wide and board) | `popup` | One group each |
| Cycle details (short pane) | `popup` | Read only |
| My agents (short pane, board mode) | `popup` | Rows open the issue |
| New issue | `dialog` 560×560, `modal: true` | Title, Description, field chips (Status preset to the section or column it came from, Assignee = me), "It shows as L-<n> until the next cycle gives it a GitHub number". ⌘↵ creates; on success the dialog closes and the main pane selects the new L-row. |
| Delete own comment | in place | The ⋯ menu "Delete…" turns into an inline "Delete this comment? [Delete] [Cancel]" row |
| Open issue beside | `pane.split` right with `mod` + `props.issue` | ⇧↵, the header button, or the row menu |
| Settings | in-pane view | The gear |
| Toast | `notify` | Only for your own write failing when the issue isn't on screen: a push error or a background 409. `level: "error"` or `"warning"`, with `action: { name: "herdr-gh-sync.open", args: { issue } }`. Check that the action reaches the shown copy (`nextCommand()`). |
| `kind: "window"` | not used | |

## 11. Keyboard (the mod is `focusable`; it focuses itself on the `"focus"` command)

**Board**
| Key | Does |
|---|---|
| ↓ / j, ↑ / k | Move the selection through rows (across sections in order; folded sections are skipped) |
| ← / h, → / l | Columns mode: previous or next column (keeps the row index). Stacked: ← on a row jumps to its section header; ← / → on a header folds or unfolds |
| Home / End | First or last row |
| ↵ or o | Open the selected issue |
| ⇧↵ | Open it beside (split) |
| Space | Fold or unfold (on a header) |
| / | Focus search (Esc clears and returns to the list) |
| f | Filters popup |
| n | New issue (status = the selected row's section) |
| s, a, l, p | Status, Assignees, Labels or Priority picker for the selected row |
| ⌘, (or the gear) | Settings |
| Esc | Clear the search, then clear the selection |

**Issue view**
| Key | Does |
|---|---|
| Esc / ⌘[ | Back (when nothing is being edited) |
| [ / ] | Previous or next issue in the board's current order |
| e | Edit the title |
| b | Edit the body |
| c | Focus the composer |
| s, a, l, p, z (size), i (iteration) | Field pickers |
| ⇧↵ | Open beside |
| ⌘↵ | Save the current editor, send the comment, or create (dialog) |
| Esc while editing | Cancel that editor |

**Popups**: ↑↓ move, ↵ choose, Space toggles (multi), typing filters, digits pick in the status picker, Esc closes (Herdr closes the top popup on Esc).

Leaving the pane: `run("pane.go", { direction: "left" })` on ⌃h (or whatever the layout binds to pane movement). Never swallow Herdr's own pane-movement keys. The tooltips on buttons name their keys.

## 12. win98

The win98 layout brings `theme: win98` and `ui_font: "Pixelated MS Sans Serif"`, and its kit draws everything square with bevels in whole device pixels (`unit()`: n × scale ÷ zoom). Detect it with the shown layout's theme name from `settings()` (check the exact key once; the theme name is part of `settings()`), or with `layout()`'s name `win98`.

When it is detected:
- Corners are 0 everywhere (pane, rows, controls, popups, banners, tags).
- **The pane background is `surface`** (#c0c0c0, the window face). Never use `background`: in win98 it is the terminal's #000000. The list, banners, notices and board wells are white `input` wells with a 1 px sunken edge: top and left `border` (#808080), bottom and right `input` (#ffffff). Draw it with nested `border_t/l` and `border_r/b` divs, the way `win98/kit.js` builds bevels.
- Buttons are raised bevels: outer top/left `input`, bottom/right `ring` (#000000), face `surface`. The primary button gets an extra 1 px `ring` outline (the Win98 default button).
- The selected row is `accent` (navy) with `accent_foreground` text, because `selected` is only a faint wash here. Hover is `hover` (#dfdfdf).
- Secondary text uses `muted` (#404040), not `dim`. P0 and error text use `ansi1`, `working` text uses `ansi3`. Colored marks appear only on white wells (§3 contrast).
- Text: the layout's pixel UI font renders crisp only at its native size. Use 11 ÷ zoom px for all text (bold for titles and section names) and 11 ÷ zoom for IDs too, instead of a mono font. Keep the heights from §5, or snap them to whole device pixels (`Math.round(n * zoom) / zoom`).
- Motion is the same as in other themes (the live-update wash is `alpha(accent, 14%)` navy on the white well). Spinners stay.

## 13. Motion (native only, never a `notify()` timer)

| What | API | Spec |
|---|---|---|
| Live update on a card or row (a change from someone else, a status move, a new claim) | An absolutely positioned child, `size_full().rounded(8).bg(alpha(accent, 14%))`, with `.loop("opacity", { from: 0.25, to: 1, period: 1400 })` | Shown while `fresh[id]` is set. `fresh` clears on hover or selection of that row, or at the pane's minute tick (the same timer that re-renders "4 min ago"). Then the element renders `opacity(0)` with `.transition("opacity", { duration: 400, easing: "ease-out" })` and is removed on the following tick. It never moves the selection or the scroll; if the row is outside the viewport, the section header's count briefly gets the same wash. |
| Your own change | none | Only the sync glyph changes (Pending, then Synced) |
| Banner appears or disappears | Banner always in the tree with `h(0).overflow_hidden()` when hidden; `.transition("height", { duration: 180, easing: "ease-out" })` | The height is the banner's measured height (52 for two lines) |
| Connecting, reconnecting, saving | `svg("mods/workspace-chrome/spinner.svg").size(11–12).spin(900)` | `muted` (connecting, saving) or `working` (reconnecting) |
| Skeleton rows on the first load | `.loop("opacity", { from: 0.5, to: 1, period: 1200 })` on 7 placeholder rows | Bars `hover` bg, radius 4 |
| Sub-issue progress change | `ProgressIndicator`-style fill with `.transition("width", 240)` | |
| Section fold | none | Herdr's own lists don't animate folding |
| Pending glyph | static | Pending is normal for up to 5 minutes; motion would be noise |

Data timers: a 60 s tick for relative times and `fresh` expiry, a reconnect backoff (1, 2, 4… 30 s), and a slow `readTextFile` poll of `~/.config/herdr-gh-sync/config.json` (10 s) while not signed in. That file is outside `~/.config/herdr-app`, so `watchFolder` on it is unverified.

## 14. Icons

From `mods/workspace-chrome/` (tinted with `svg()`): `search`, `settings`, `plus`, `x`, `check` (Synced, selected options), `clock` (Pending), `git-compare` (Conflict, 409), `chevron-down` / `chevron-right` (folds, dropdowns), `chevron-left` (back), `spinner`, `panel-right` (open beside), `square-pen` (Edit body), `layers` (sub-issues kicker, optional), `server` (hub avatar, settings Hub), `terminal` (Run hgs login), `circle-check`.
From `icons/`: `agent.svg` (any agent), plus the program icons through Herdr's program table when an agent name matches.
New, in `docs/pane-icons/` (copy them into `mods/herdr-gh-sync/icons/`): `filter`, `git-pull-request` (linked PRs), `link` (Links kicker, "Link" button), `ban` (optional prefix on blocked-by rows), `more` (⋯), `key` (no token / refused), `unplug` (hub unreachable), `corner-down-right` (parent line on wide cards), `pause-circle` (paused banner). All are 24-unit viewBox, stroke 2, round caps and joins, drawn at 11–16 px, like Herdr's Lucide set (ISC, see `icons/LICENSE-Lucide.txt`).

## 15. Things GPUI can't do, so don't design them

- **No `color-mix`, CSS variables or gradients.** Compute tints in JS (append alpha; handle tokens that are already 9 digits) and compute the ORANGE mix as an RGB average.
- **Only opacity, width, height, left and top animate** (`transition`, `spring`, `loop`), plus `svg().spin` and `frames`. There are no color or background transitions and no transforms. That is why the live-update wash is a separate overlay element animated by opacity.
- **No `setTimeout`, and no timer-driven animation.** Timers are for data only.
- **No multi-line ellipsis.** `truncate()` and `text_ellipsis()` work on one line. A 2-line title is `whitespace_normal().max_h(36).overflow_hidden()`, with no "…" on the last line.
- **No pictures from the network.** `image()` and `svg()` read only from `~/.config/herdr-app`, and the pane never talks to GitHub, so avatars are initials and images in issue bodies render as their alt text or link.
- **Don't use GitHub label colors.** They are arbitrary hex values and would break the six themes, so labels are neutral.
- **Overlays are separate mod copies with no shared instance state.** Pass data in `props`, return it through `setShared`, and keep one writer (the main copy).
- **A mod doesn't know where it sits in the window.** `at` takes window coordinates, so keyboard-opened popups can't anchor to a row (see §10).
- **No drawing outside the block** except overlays: no hover cards that spill into the terminal, and no drag ghosts. There is no card drag-and-drop between columns; status moves through the picker, `s`, or the row menu.
- **Mods write files only under `~/.config/herdr-app`.** Settings go through `exec("hgs", ["config","set",…])`.
- **WebSocket can't send credential headers.** The token goes in the first message (spec).
- **Virtual lists need a definite height**: a `flex_1` chain with no `h(n)` draws nothing. The real board has 430 open issues, so use `list` (variable rows of 30, 52 and 28) inside an element with a known height. The sandbox (40 issues) works with a plain `overflow_y_scrollbar()`.
- **No CSS shadows on cards.** Overlays get Herdr's frame shadow; everything in the pane uses borders.
- **Herdr's Settings window has no section for mods**, hence the in-pane gear view.

## 16. What the pane needs from the hub (so the design can be shown)

These are not new features, only fields the views above display. Check that the hub API returns them:
- Per issue: `sync_state` (synced, pending, conflict, error), `matched_at` (when it last matched GitHub), pending field names, and per conflicted field: GitHub's value, who changed it on github.com and when, and the id of the "Overwritten by hub" comment. Per failed change: field, GitHub's message, attempts, first failure, next try.
- Per comment: hub user, whether it was posted via hub, its pending or posted state, and deleted on GitHub.
- `Worker` plus the claim time, and which hub user owns each machine token (this drives My agents and "@jma's agent").
- `GET /sync`: last cycle (time, duration, points), next cycle, queue length, errors, budget, paused flag + since + reason, repo and Project name. Cycle and paused events on `/events`.
- Board metadata: the Status options in order with their GitHub colors, plus the Priority, Size and Iteration options.

## 17. Open questions for the user

1. **Worker → live Herdr agent status.** A Worker chip shows only the claim (a `working` dot). If an agent's Worker name could be matched to a Herdr agent on this machine (for example by `hgs start` recording the Herdr terminal address), the chip and My agents could show Herdr's live working, blocked ("Needs you") or done state. Should claims carry that link?
2. **Done in the stacked board.** The design folds Done by default (it shows its count) and lists the 5 newest in board mode. Keep that, or always show it like the other columns?
