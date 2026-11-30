# herdr-gh-sync pane: design handoff

Source of truth for building the pane mod (`mods/herdr-gh-sync/`). It covers design only: the look, the layout rules, states, motion, keys and overlays. Hub behaviour is in `herdr-gh-sync-spec.md`.

- **Design canvas:** kept privately, not in the repo.
  - `#artboard-Main`: the board at 340 px in graphite, paper, win98 and atom-one-dark
  - `#artboard-Tokens`: every element's token in all six themes
  - `#artboard-Breakpoints`: narrow 240, default 340, wide 600, short 340×380, and the board at 1680 with columns
  - `#artboard-Issue`: a conflict (graphite, 360), an error with retry (paper, 360), and a wide issue with the fields sidebar (960)
  - `#artboard-Editing`: inline title edit, body edit, 409, comment composer, status and assignee pickers, row menu, new-issue dialog
  - `#artboard-States`: loading, hub unreachable, GitHub paused (win98), live update, empty search, empty column and L-3, no token, token refused
  - `#artboard-Settings`: the settings view, filter, cycle and My agents popups, the comment menu, and the issue opened beside
  - v2 artboards (right-hand column of the canvas): `#artboard-V2Topbar` (the Issues button and its states), `#artboard-V2Panel` (the panel at 368 px, graphite and paper), `#artboard-V2BoardTab` (the Board tab at 1500 px with the detail pane, at 900 px, and with an issue open at 900 px), `#artboard-V2Filters` (the three filter menus and the closed filter buttons), `#artboard-V2Labels` (colored labels in graphite, paper and win98), `#artboard-V2Settings` (the new Settings), `#artboard-V2Issue` (GitHub-style properties and GitHub markdown)
  - v3 artboards, read-only hub (the column right of the sync-log one): `#artboard-V3Board` (the Board tab at 1500 px with compact Needs you cards, Done today and Archive; the same board with the side detail pane open on a question; a quiet day in paper; the panel at 368 px in graphite and paper), `#artboard-V3NeedsYou` (the compact card and panel-row variants, win98, every state of the ask block with options and "Dismiss prompt & send", the empty states, the drag out, the pulse and the keys), `#artboard-V3Issue` (the read-only issue at 368 px in graphite and paper, and at 960 px), `#artboard-V3Table` (the Table with Needs you rows and the sub-issue tree, with and without the detail pane), `#artboard-V3Sync` (the Issues button count, the fetch strip and banners, the Settings Fetch card)
  - v4 artboards, per-repo hubs and GitHub usage (the column right of the v3 one): `#artboard-V4ChooseRepos` (the first-run dialog in graphite, paper and win98, and its row states), `#artboard-V4NewRepo` (the prompt in the pane, the toast, and the Off and Never states), `#artboard-V4Usage` (Settings › GitHub usage: the hour bar, the pace bar, today, the repo rows, "Sleep after", and the too-fast, paused and no-reading variants), `#artboard-V4HubStates` (every hub state in the panel in graphite and paper, the Board tab header, the Issues button), `#artboard-V4ProjectPicker` (the picker in the panel and the Board tab, a repo with no Project, and changing it in Settings)
- The mocks render the real hex values from `herdr-themes.json` under the same token names. The win98 mocks use Pixelify Sans in place of Pixelated MS Sans Serif, which the layout supplies at run time.
- New icons: `docs/pane-icons/*.svg`, in the same Lucide style as Herdr's shipped icons.

## v2 (19 Nov)

Changes after the author used the built pane. Each section below is edited in place; this list says where.

1. **Placement** (§2): the pane is now a third child of the layout's `panel-body` stack, next to Files and Changes, about 368 px wide. An **Issues button** (our own one-block mod beside the tab bar) toggles it exactly like Herdr's `panelButton`. The sidebar panel always shows the stacked list, never columns (§6).
2. **Board tab** (§2, §6, §7, §11): a "Board" button in the panel header opens the column board as its own Herdr tab, "Issue board", one per space. It has an in-tab detail pane at ≥ 1100 px; below that the issue replaces the columns.
3. **Filters** (§8, §10, §16): GitHub-style menus with a search field and checkmark rows. Assignee and Worker are single-select; Label is multi-select with AND. Closed buttons show their value.
4. **Labels use their GitHub colors** (§1, §3, §15): a tinted pill, a solid dot and `foreground` text, with a contrast fallback. This replaces v1's "don't use GitHub label colors".
5. **Settings** (§8): a hub hero card, sync health with a countdown, a budget meter with a spark of recent cycles, a token card, and the pane's own options.
6. **Fewer properties, as on GitHub** (§6, §8): the issue view shows GitHub's sidebar sections in GitHub's order and only the project fields that are set. There are no "None" rows.
7. **GitHub markdown** (§8a, new): exact sizes and tokens for every GFM element, so the pane can render it with its own GPUI elements if `TextView.markdown` can't take theme colors.
8. **Title line height** (§4): line heights are pixel values, `line_height("21px")`. A bare number multiplies the font size.
9. **Hub additions** (§16): label colors and descriptions, assignable users, multi-value filters, `none` and `any` filter values, recent cycle history, latency, and per-user "needs you" counts.
10. **Board tab Table view** (§6a, v2.1): a GitHub-Projects-style table, the Board tab's default view, with a Table | Board switch. The design and source of truth are in §6a and on `#artboard-V2Table` / `#artboard-V2TableStates`. The width rules use the table's own width (940 / 800 / 680), Worker is a chip in the title cell, sync glyphs show only when not Synced, closed rows are muted, the blocked dot comes from GitHub, and there are no extra columns by default (an optional `+` column picker).
11. **v2.6 (23 Nov): local changes, PR state, open in browser, agents in an issue** (§6a, §6d, §8, §10, §11, §14): a Local column (uncommitted files, +/− lines, ↑ ahead ↓ behind the base, from git on this Mac, with a 5-minute fetch of the base branch), a Linked PRs cell with draft, review on the newest commit and checks, open-in-browser buttons on the hovered and selected row, and the agents running in each issue with an "Agents on #n" popup that jumps to a terminal. Panel rows and board cards get a collapsed agent stack in the Worker chip's place. Spec `docs/superpowers/specs/2026-11-23-table-local-pr-agents-design.md`; plan `docs/superpowers/plans/2026-11-23-table-local-pr-agents.md`; design `#artboard-V2TableDev`.
12. **v3 (27 Nov): read-only hub** ("Read-only hub (v3, 27 Nov)", at the end of this file): the hub never writes to GitHub, so every editor, picker, sync state and the New issue dialog go. A local **Needs you** column comes first, Done shows today only, and an **Archive** column holds the rest. Local notes join the timeline. That section lists every older section and artboard it makes obsolete, and wins where they disagree. Spec `docs/superpowers/specs/2026-11-27-read-only-hub-design.md`; design `#artboard-V3Board`, `#artboard-V3NeedsYou`, `#artboard-V3Issue`, `#artboard-V3Table`, `#artboard-V3Sync`.
13. **v4 (30 Nov): per-repo hubs and GitHub usage** ("Per-repo hubs and GitHub usage (v4, 30 Nov)", near the end of this file): one hub per GitHub repo, turned on per repo from the open Spaces, with the pane following the shown Space. A first-run dialog to choose repos, a prompt in the pane for a new repo, hub states (Starting, Live, Asleep, Paused, Stopped, Error, Off), a Project picker for repos with several Projects, and Settings › GitHub usage with the hour bar, the pace bar and points per repo. Design `#artboard-V4ChooseRepos`, `#artboard-V4NewRepo`, `#artboard-V4Usage`, `#artboard-V4HubStates`, `#artboard-V4ProjectPicker`.

## 1. Principles

1. **It looks like a shipped Herdr panel.** It uses the idiom of `agents`, `changes` and `files`: rows rather than boxed cards, rounded 8 hovers, an 11.5 px dim section kicker, a 42 px header with a bottom border, and the whole panel drawn as one rounded card. Boxed cards appear only in board-columns mode.
2. **Every color is a `theme()` token, except GitHub label colors.** Tints are a token plus an alpha value. The only computed token color is the ORANGE status, a 50/50 mix of two tokens. Label colors are the one non-token color (the author's call in v2). They follow the rule in §3, which keeps them readable in all six themes.
3. **Only abnormal states get color.** Synced is a dim check mark. Pending is accent, Conflict is `working`, Error is `blocked`. The quiet case stays quiet.
4. **The pane shows sync state but never starts a sync.** No button anywhere starts a cycle. Retries are the hub's job, and the pane says when the next one is.
5. **It doesn't invent.** Everything here maps to an item in the spec's "herdr pane" section or to a hub API field.

## 2. Frame and placement

**v2: the pane is a right-hand panel.** In `layouts/main-issues.json`, `issues` becomes a third child of `panel-body` (the stack that holds `files` and `changes`), so it shares their 368 px column and their show/hide. The layout's own `issues` block beside `panel` goes away. The pane draws the same card as Files and Changes.

- Tabs remembers the shown panel per space in `syncPanel`, but only for ids in `shared("workspace.panels")` (default `["files","changes"]`). On first start, append `"issues"` to that shared list (keeping what's there) so switching spaces restores the Issues panel like the other two. Tabs draws buttons only for `files` and `changes`, so this adds no second button.

**The Issues button** (`#artboard-V2Topbar`) is our own block: `{ "id": "issues-button", "type": "block", "size": { "px": 92 }, "content": { "mod": "herdr-gh-sync", "props": { "button": true } } }`. It goes right of the `tabs` block, which means `tabs` is wrapped in a row with it: `{ "type": "row", "size": { "px": 42 }, "children": [ tabs (weight 1), issues-button ] }`.
- Block: `h_flex().size_full().items_center().pr(10).bg(t.chrome).border_b(1).border_color(t.border)`, so the bar reads as one strip. Don't stop mouse-down outside the button, so the empty strip still drags the window like the rest of the bar.
- Button: a copy of `panelButton`'s look: `h(26).px(8).gap(5).rounded(6).text_size(12)`, `svg("mods/herdr-gh-sync/icons/issues.svg").size(14)` + "Issues". On: `bg(t.selected)` with `foreground` text. Off: `bg(t.chrome)` with `muted` text. Hover: `t.hover`. `on_mouse_down("left", stop)`.
- On means `panel` is not hidden and `panel-body`'s `active === "issues"` (read from `layout()`). Click while on: `run("layout.hide", { id: "panel" })`. Click while off: `run("layout.select", { stack: "panel-body", child: "issues" }); run("layout.show", { id: "panel" })`.
- **Badge** (after the label, gap 5):
  - **Needs you** (default): the number of issues where *your own* hub change is in Error, or was the losing side of a Conflict. That is the only state that asks something of the person. It is a 16 px pill (min_w 16, px4, radius 8, 10.5 semibold), `alpha(blocked, 18%)` bg with `blocked` text, the same family as `agents`' "Needs you". It is hidden at 0, so the button is quiet most of the time.
  - Without a count: a 6 px `working` dot while GitHub sync is paused, or a 6 px `blocked` dot while the hub is unreachable. A count wins over the dots.
  - Not signed in: no badge. Tooltip: "Issues · not signed in".
  - Tooltip otherwise: "Issues · 2 of your changes need you (1 error, 1 conflict)", or the paused banner text.
  - Settings › This pane can switch the badge to "My open" (open issues assigned to me, `muted` text on `hover` bg) or "Nothing".
- The gap between Changes and Issues is 10 px rather than the 3 px between Herdr's own buttons, because `tabs` keeps its own right padding. A block can't draw outside itself, so accept the gap.
- On Windows and Linux, Herdr draws the window buttons at the end of `tabs`, so our block would land right of them. On those platforms, put the block before `tabs`' window buttons only if the layout allows it; otherwise accept it (the author is on macOS).
- win98 has no tab bar (it uses its own taskbar), so there is no Issues button there. The panel itself still follows §12.

**The Board tab** (`#artboard-V2BoardTab`): the panel header's Board button (and `B`) runs `run("tab.new", { name: "Issue board", mod: "herdr-gh-sync", props: { board: true } })` in the shown space.
- It is **one per space**. The board copy records itself with `setShared("herdr-gh-sync.boards", { [spaceId]: tabId })` in `init` and removes itself in `close`. Before opening, the button checks that map against `spaces()`. If the tab still exists, it runs `tab.select { id }`; otherwise `tab.new`.
- The name "Issue board" fits Herdr's 170 px tab-label limit. Herdr shows no program icon for a mod tab. It closes like any tab.
- The tab is a normal pane, so the layout's pane frame and its 30 px `pane` header draw around it. The copy draws no card of its own (`bg(t.background)`, no border or radius).

The rest of v1's placement notes follow.

- `mod.json`: `{ "place": "none", "focusable": true }` (v2: the layout places it).
- **Panel copy:** the root is `v_flex().id("root").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)`, with `.on_size_change(...)` and `.track_focus(this.handle).on_key_down(...)`. This is exactly the frame of the shipped Files and Changes panels, and in v2 it sits in the same `panel-body` stack.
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
| Label (v2) | The GitHub color `L`: see **Labels** below |
| Sub-issue progress | 22×3 bar: track `input`, fill `muted`; "2/5" in sec |
| Linked PR state | open `ansi2`, merged `ansi5`, closed `ansi1` (icon and word) |
| Mention token in the composer | `alpha(accent, 18%)` bg, `accent` text |
| Live-update wash | `alpha(accent, 14%)` overlay |

### Labels (v2: GitHub colors)
`L` is the label's GitHub color. `B` is the surface under the pill: `background`, or `input` in win98.
- **Pill**: h18, radius 9, padding 6 left and 7 right, gap 5, text 11.5 medium (in a row's second line: h16, radius 8, text 11, dot 6). Max width 140, truncates.
- **Fill**: `L` at 22 % alpha in dark themes and 16 % in light ones (`themes().find(name).light`, or `settings().dark`).
- **Dot**: 7 px circle, solid `L`.
- **Text**: always `foreground`. Over the fill the worst case is 6.5 : 1 (atom-one-dark, white label); paper's worst is 11.8, win98's 14.5. Don't use the label color for text: GitHub tunes those colors for white, so in dark themes many fail, and a list of differently colored words reads as noise.
- **Low-contrast labels**: when contrast(`L`, `B`) < 1.8 (white, #ededed, #fbca04, the #c5def5 family on paper and win98; #000000 and #1d1d1d on dark themes), add a 1 px `input` border to the pill and a 1 px `input` ring to the dot.
- **Selected row**: no change in the other themes. In win98's navy row, text, border and ring are `accent_foreground`.
- **win98**: no fill, radius 0, a 1 px `border` edge, a square 7 px dot ringed in `border`, the pixel UI font.
- **Where**: a panel row shows up to 2 labels then "+n" (they drop first, §6). A board card shows the first label. The issue view and filter menus show all of them. A set Label filter button shows up to 3 overlapping 8 px dots, each ringed 1.5 px in the surface color.
- Computing contrast in JS (WCAG relative luminance) is fine: it's data, not a timer.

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
| 15 | semibold, **line height `"21px"`** | Issue title (view and edit), dialog title. Every line height in this doc is a px value: write `.line_height("21px")` (as `win98/kit.js` does). A bare number multiplies the font size, which made the title huge in v1. |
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

**v2: the right panel never shows columns.** The Issues panel and split copies use the stacked list at every width; the "Board" breakpoint above applies only inside the **Board tab**. When the panel is dragged wider than 760, it stays on the Wide rules.

**Board tab rules** (`w` = the tab's width):
- **Header**, h48, px 16/12: project name 15 semibold (line `"21px"`) + "Board · 32 issues" 12 sec, spacer, the cycle summary as 11.5 sec text, then "New issue" as a secondary button h28 (it opens the new-issue dialog).
- **Filter row**, h40: search w320 + Assignee, Label, Worker buttons (h28) + spacer + "My agents 1 ▾" (popup). Below 1100 the project subtitle and long cycle words drop and search narrows to 200. Below 760 the filter row wraps under search.
- **Columns**: one per Status, header h32, well `canvas`, cards as in the Board row of the table above. Width = clamp(available ÷ n, 200, 300) when the detail pane is open, else clamp(…, 220, 300). Below the minimum the row scrolls sideways, and the selected card's column is scrolled into view with `scroll_to_item`. Done shows the newest 5 + "Show N more".
- **Detail pane, w ≥ 1100**: on the right, width clamp(w × 0.32, 420, 520), with a `border_l`. Header h40: id, sync badge, "Open in panel" (panel-right icon), ⋯, ×. The body is the issue view at that width (fields two-up when ≥ 460). It follows the selection: ↑↓←→ move it and the pane updates in place. Esc or × closes it, and the columns take the room back.
- **w < 1100**: ↵ or a click opens the issue in place of the columns, with a header of "‹ Board · #21 …" (Esc goes back). At ≥ 760 it uses the main + 280 px fields sidebar layout.
- **Half screen** (≈ 900 px work area, ≈ 740 px tab with the right panel open): there's no detail pane, the columns scroll sideways, and the filter row wraps.
- **My agents** lives in the header dropdown; the tab has no bottom dock.

### Height rules
- `h < 420`: the cycle strip folds into the header as a connection dot (plus an error-count pill when there are errors). Its full text goes in a tooltip, and a click opens the cycle popup. My agents folds to a single 30 px line ("My agents 2 · claude-1 on #108 · …"); a click opens the My agents popup. The chip row hides, and the count stays on the filter button.
- `h < 260`: the search field folds into a header icon as well, leaving the header and the list.
- Banners never fold away (they carry important state). Below 420 they drop to one 28 px line, with the second line in a tooltip.
- Issue view below 420: field rows collapse to "Fields ▸", and the composer becomes a 32 px "Comment…" row that expands on focus.

### Split pane vs docked
The rules are the same except: there is no board (the copy shows one issue, followed live), no back button and no own card border. The header shows id, sync badge and ⋯. Closing it is `pane.close`. At ≥ 760 the split uses the main+sidebar layout. The docked copy at ≥ 1200 may also show the issue as a right detail pane (w420) beside the board instead of replacing it. That is the only layout addition. Build it last; it isn't required for v1.

## 6a. Board tab: Table view (v2.1, 19 Nov)

Artboards: `#artboard-V2Table` (1500 with the detail pane, 1000 with hover and the status picker, 760 in paper) and `#artboard-V2TableStates` (loading, empty, filtered to nothing, win98). This follows GitHub's Project table "a little": the same columns and hierarchy, in Herdr's density and tokens.

**Views.** The Board tab has two views, **Table** (default) and **Board** (the columns of §6). The choice is saved per person with `setShared("herdr-gh-sync.boardView/<hubUrl>/<me>", "table" | "board")`. `⇧T` toggles it.

### Header (shared by both views; it extends the V2BoardTab header)
- **Row 1**, h48, padding 0 12 0 16, gap 10:
  - the project name, 15 semibold, line height `"21px"`;
  - "32 issues", 12 sec (dropped when the tab is < 1100);
  - the **Table | Board switch**: a segmented control with a 1 px `input` border, radius 7, padding 2, gap 2. Each segment is h22, px8, radius 5, gap 5, with a 13 px icon (`table.svg` / `board.svg`) and 12 text. The on segment is `selected` bg with `foreground` 500; the off one is `muted`. In win98 everything is square;
  - a spacer;
  - the cycle summary, 11.5 sec, shortened to "next 3m" when the tab is < 1100;
  - "New issue", a secondary h28 button.
- **Row 2**, h40, padding 0 12 8: search (placeholder "Filter by keyword", "/" hint) w320 (240 below 1100, 180 below 800), then the Assignee, Label and Worker buttons (h28, as in §8). The view changes neither row.

### Table geometry
The table sits under row 2 with a 1 px `border` top line and fills the rest of the tab. In win98 it is a white `input` well with a sunken edge and margin 0 8 8.

The column set comes from `T`, **the table's own width**: the tab width, minus the detail pane when it is open.

| Column | Width | Header | Cell |
|---|---|---|---|
| `#` | 40 | none | Row number in 11 mono `sec`, right-aligned, pr8. **Top-level rows only** (as on GitHub); sub-issue rows leave it blank. |
| Title | flex, min 280 | "Title" (pl30) | See the anatomy below |
| Assignees | 168 | "Assignees" | 18 px initials avatar + the first login (12.5 `foreground`, truncates) + "+n" (11.5 sec). Empty: blank. |
| Status | 132 | "Status" | Status pill (below) |
| Local (v2.6) | 200 | "Local" | §6d: the dirty dot, "3 files", "+42 −7", ↑ ↓. Empty when there is no matching branch or git can't be read. |
| Linked PRs | 236 (v2.6; was 120) | "Linked PRs" | v2.6 (§6d): PR icon 13 in its state color (draft `muted`, open `ansi2`, merged `ansi5`, closed `ansi1`) + "#57" (12 mono `foreground`) + the state word, review and checks + "+n" (sec). Empty: blank. |
| Sub-issues | 156 | "Sub-issues" | "1 / 4" (11.5 mono `muted`, w34) + a segmented bar + "25%" (11.5 sec, w34, right-aligned). Blank without sub-issues. |
| `+` | 36 | a `plus` icon in `dim` | none. It opens the column picker (below). |

- **Header row**: h32, 12 medium `muted`, cell px10. Each row has a `border_b` 1 `border`, and each cell a 1 px `border` on its right (none on the last). The header stays pinned while the body scrolls. Rows keep board order unless a sort is set (§6b). There is no column menu; columns resize, move and sort from their headers (§6c).
- **Body rows**: h36, cell px10, gap 6, the same dividers. A virtual `list` (all rows are 36 px, so `uniform_list` also works).
- **Footer row**: h34, px14, gap 8: `plus` 13 + "New issue" 12 `muted` + an `n` key hint. It opens the new-issue dialog.

**Width rules** (on `T`). v2.6 replaces these with the table in §6d (Local never drops; Linked PRs drops under 800; Agent, Linked PRs and Assignees compact under 1240); the v2.1 rules were:
- `T ≥ 940`: every column at full width.
- `800 ≤ T < 940`: **Linked PRs drops.**
- `680 ≤ T < 800`: Linked PRs is gone and **Sub-issues compacts** to w96 (fraction + a 40 px bar, no %).
- `T < 680`: in addition, **`#` drops** and **Assignees shows only the avatar** (w48, header "Who").
- The Title keeps at least 280 px and truncates first.

At the three design widths:
- **1500 with the detail pane**: T ≈ 1500 − 16 − 480 ≈ 1004, so every column shows.
- **1000**: there's no detail pane (the tab is < 1100) and T ≈ 984, so every column shows.
- **760**: T ≈ 744, so there are no PRs and Sub-issues is compact.

### Title cell anatomy, left to right
1. **Indent**: pl `10 + depth × 18` px.
2. **Chevron slot**, 16 px, always reserved so glyphs line up. It holds `chevron-down` (unfolded) or `chevron-right` (folded) at 11 px `muted` when the issue has sub-issues, and is empty otherwise.
3. **State glyph**, 14 px, margin 0 8 0 4:
   - open: `issues.svg` (a ring with a center dot) in `ansi2`;
   - closed as completed: `circle-check` in `ansi5`;
   - closed as not planned or duplicate: `circle-slash` (a new icon) in `dim`.
   - **Blocked** (it has an open blocked-by): a 7 px `blocked` dot at the glyph's bottom right, ringed 1.5 px in the row surface, as on GitHub.
4. **Title**, 13. Open issues are `foreground`; **closed issues (both kinds) are `muted`**. It truncates.
5. **Id**: "#20", or "L-3" for a hub-born issue, in 12 mono `sec`, ml6. An L-n id has the tooltip "Created in the hub · gets a number at 15:17".
6. A spacer.
7. **Worker chip** (only when claimed), ml8: the §3 chip, h18. **Worker is a chip in the title cell, not a column.** It's sparse (one or two rows at a time), and a column would be mostly empty.
8. **Sync glyph**, ml8, **only when not Synced**: Pending `clock` in `accent`, Conflict `git-compare` in `working`, Error the 14 px "!" pill. Synced rows show nothing: a table of 30 identical checks is noise. Hovering the title cell gives the tooltip "Synced 4 min ago" (or the state text).

### Status pill
- h20, px8, radius 10, gap 5, text 11.5 medium.
- Background `alpha(statusColor, 16%)`, border 1 px `alpha(statusColor, 45%)`, text in `statusColor` (paper's worst case, `ansi2` over its tint, is about 4.6 : 1).
- **win98**: square, `input` background, 1 px `border`, text `foreground`, with a 7 px square in `statusColor` before the word. Status colors fail as text there.

### Row states
- **Hover**: `hover` fill. A ▾ caret (11 px `dim`, `ml(auto)`) appears in the Assignees and Status cells. A click on either cell opens its picker popup at the pointer: the §9 status picker, or the assignee multi-select.
- **Selected** (keyboard cursor, or the issue in the detail pane): `selected` fill. In win98 it's navy with `accent_foreground`; pills and the Worker chip keep their own white well so they stay readable.
- **Live update**: the §13 accent wash over the whole row.
- A click on the row (outside the pickers and the chevron) selects it. At ≥ 1100 the detail pane opens or follows; below, the issue opens in place (§6).

### Hierarchy and folding
- A sub-issue sits under its parent at depth + 1, in board order within its parent.
- A sub-issue whose parent is filtered out shows at depth 0. Parents are not pulled in by a matching child.
- A folded parent hides its whole subtree. Its Sub-issues cell still shows the totals.
- **Default folds**: top-level parents (epics, depth 0) are unfolded; deeper parents are folded. Folds are saved per person with `setShared("herdr-gh-sync.tableFolds/<hubUrl>/<me>", [ids])`.
- Keys: `→` unfolds and `←` folds the selected parent; `←` on a child jumps to its parent. `↑↓` / `j k` move, `↵` opens, `s` / `a` open the pickers, `n` creates a new issue, Esc closes the detail pane.

### Sub-issues bar
- When `total ≤ 10`: `total` segments in a 56 px track (40 when compact), gap 2, h6, radius 2. Done segments are `ansi5`, the rest `input` (win98: `raised` and square).
- When `total > 10`: one continuous bar of the same size, filled to `pct`.

### States
- **Loading**: the header row plus 7 skeleton rows, with bars in `hover` (radius 4; pills radius 10). `.loop("opacity", { from: 0.5, to: 1, period: 1200 })`.
- **Empty Project**: the header row stays. A centered block: "No issues on this Project yet" (13 semibold) / "Issues created here get a GitHub number at the next cycle." (12 `muted`) / a primary "New issue" h28.
- **Filtered to nothing**: the header row stays. "No issues match" / a sentence naming the search and the filters (12 `muted`) / "Clear search" (secondary) and "Clear filters" (plain).
- **Hub unreachable or paused**: the §8 banners sit above the table, under row 2.

### Column picker (optional; may ship after v2.1)
`+` opens a popup (240 wide) of checkbox rows for project fields: Priority, Size, Estimate, Iteration, Labels, Target date, Milestone.
- Added columns sit before `+` and are saved per person (`…/tableColumns`).
- Widths: Priority 64 (the §3 P0/P1/P2 text), Size 56 (the tag), Estimate 64 (right-aligned mono), Iteration 128, Labels 200 (pills, then "+n"), Target date 96, Milestone 140.
- Added columns drop before Linked PRs when `T` shrinks.
- **The default adds none**, in the same calm spirit as the issue view.

### `tableView` contract (for the plan)
`tableView(issues, meta, { width, folds, filters, selected, extraColumns = [] })` returns `{ columns, rows }`.
- `width` is **the table width `T`** (the caller subtracts the detail pane).
- Each column is `{ id: "num" | "title" | "assignees" | "status" | "prs" | "progress" | <field id> | "add", label, width: number | null (flex), min?, mode? }`.
  - `assignees.mode` is `"full"` or `"avatar"`.
  - `progress.mode` is `"full"` (with pct) or `"compact"`.
- Each row is `{ key, number: n | null (null for depth > 0), depth, chevron: "open" | "closed" | null, state: "open" | "completed" | "not_planned", blocked: bool, title, idText ("#20" | "L-3"), pendingId: bool, worker: string | null, sync: "synced" | "pending" | "conflict" | "error", assignees: { first: {login, initials} | null, more }, status: { name, color }, prs: { first: {number, state}, more } | null, progress: { done, total, pct, segmented: bool } | null, fresh: bool, extra: { [fieldId]: value } }`.

### 6b. Sort (v2.3, 20 Nov)
One per-person sort (key + direction) orders issues within each Status in the panel's sections, the Board columns and the Table. Done keeps its own order. Spec: `docs/superpowers/specs/2026-11-20-sort-options-design.md`; design: canvas artboard `#artboard-V2Sort`.
The Sort button sits after the filter buttons (panel: at the right end of the filter row); `⇧S` opens the menu.
Sort column: for Priority, Updated, Created, Size and Target date the Table adds a w104 column after Title when `T ≥ 1040`; Title, Number and Assignee get a header arrow instead.

### 6c. Table columns (v2.4, 20 Nov)
Drag a header's right edge to resize it (60-480 px; Title's edge sets its minimum, 280-800), drag a header sideways to move it (`#` and Title stay left, `+` stays right), click a header to sort by it (a second click flips; Status flips its group order in the Table only). Double-click an edge to reset the width.
Less than 4 px between press and release is a click. Widths and order are saved per person (`tableLayout`) on mouse-up only; when they don't fit, the header and rows scroll sideways together. The Linked PRs and Sub-issues keys also sit in the Sort menu.
Spec: `docs/superpowers/specs/2026-11-20-table-columns-design.md`; plan: `docs/superpowers/plans/2026-11-20-table-columns.md`; design: canvas artboard `#artboard-V2TableColumns`.

### 6d. Local, PR state, agents (v2.6, 23 Nov)
Spec: `docs/superpowers/specs/2026-11-23-table-local-pr-agents-design.md` (the source of truth for every state and size); plan: `docs/superpowers/plans/2026-11-23-table-local-pr-agents.md`; design: canvas artboard `#artboard-V2TableDev`.

| Column | Default | Narrow rules |
|---|---|---|
| Local (id `local`) | 200 | compact 104 when `T < 940`; never drops |
| Linked PRs | 236 | compact 156 when `T < 1240`; drops when `T < 800`. By its own width: words from 360, compact under 200 (a narrow width you chose stays resizable) |
| Agent | 240 | compact 88 when `T < 1240` |
| Assignees | 168 | avatar only (48, "Who") when `T < 1240` |

- **Default order:** Title, sort column, Local, Assignees, Status, Agent, Linked PRs, Sub-issues. A saved layout without `local` gets it first among the movable columns.
- **Local sort** (`local`, "Local changes", default "Most changes first"): files changed, then commits ahead; no branch last; board order until the first read.
- **Local changes and fetch.** A branch belongs to issue `n` when its name starts with `n` and then a non-digit or the end. The pane finds the project's checkout as Start does (this Mac's Spaces only) and reads it through `exec`, never from render: `worktree list`, `for-each-ref`, `rev-list --left-right --count`, and per worktree `--no-optional-locks status` and `--no-optional-locks diff --numstat HEAD`. Every 15 s while the Board tab's Table shows, or while a shown copy sorts by Local; once when that starts and after Start returns. One read at a time **per copy**; a copy skips its read when another published under 13 s ago (overlapping reads are read-only and harmless). **Shown** comes from Herdr's state, not from renders (every copy re-renders on `setShared`): the Board tab copy when its tab is the active tab of the active Space, the panel copy when the right panel is shown with `panel-body` on Issues, a split copy when one of this mod's non-board panes is in the active tab; only when that can't be known (a Board tab copy that hasn't found its tab) does "rendered in the last 90 s" stand in. The snapshot is shared (`herdr-gh-sync.local`, fresh for 90 s; republished on a change or every 45 s; its worktree paths stay usable when stale). The base is `launch.base` (default `origin/HEAD`, falling back to `origin/main`, then `origin/master`; none: an empty column and the header tooltip "Can't find the base branch (<base>). Set launch.base in Settings › Start."). It is fetched every 5 minutes, only when it is a remote-tracking ref, from the main worktree (`git fetch --quiet --no-tags --no-auto-maintenance --no-recurse-submodules <remote> <branch>` under `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, with SSH `BatchMode=yes` added to the repo's own `core.sshCommand` through `-c`, 20 s timeout), skipped when `FETCH_HEAD` is younger, off with the Settings switch "Fetch the base branch every 5 minutes". The copy that fetches publishes its try time first, so the others wait 5 minutes too. A failed fetch is quiet: the tooltip says "couldn't fetch · last fetched …". No checkout open: every Local cell is empty and the header tooltip says "Open <project> in Herdr to see local changes".
- **Linked PRs cell:** the state word, the review (person icon + the count of reviews on the newest commit, the PR's author's own never counting; the icon shows the decision's colour only when a matching review is on the newest commit, the number is dim only at 0; the words form adds "Approved 2"), the checks (past the 50 read, the rest count as running) (circle icon: failed count `blocked` + "/5", running `working`, all passed `muted`). Merged and closed show the state only, and so does a PR saved before v2.6.
- **Open buttons:** 20×20 external-link on the hovered and the selected row, after the id (not on `L-n`) and at the right end of the Linked PRs cell; `exec("open", [url])`.
- **Agent cell:** up to 3 program icons (18 px slots with a status dot: needs you, working, idle, finished), "+n", then the v2.5 count, a 48 px bar and the step. Compact: icons only (2 + n past 3). A click opens the Agents popup (§10); it replaces the v2.5 click on the first review chip.
- **Panel rows and cards:** the collapsed stack (h16, the lead's icon, one dot for the most urgent status, the count above one) takes the Worker chip's place when Herdr sees one of the issue's agents here; otherwise the Worker chip stays. Its tooltip starts with the claim's worker. Narrow rows tint the 5 px dot with the most urgent status (idle `muted`, all finished `dim`).
- **Who counts as "other":** an agent pane on the issue's branch **inside this checkout** (the main worktree or a linked one); with no checkout known, none.

## 7. Views and navigation

An in-pane stack: `board → issue → (back)`, and `board → settings → (back)`. Back is the header chevron, Esc, or ⌘[. The board keeps its scroll position, folds and selection while an issue is open. Opening an issue from My agents, a link, a sub-issue or a toast pushes it on the stack (issue → issue → back works). The new-issue form is a dialog, not a view (§10).

**v2:** the panel's stack is `list → issue → back` and `list → settings → back`. The Board tab has its own stack: `columns (+ detail pane at ≥ 1100) → issue (< 1100) → back`. #refs in markdown push the referenced issue onto the stack of the copy they're in. "Open in panel" from the Board tab shows the Issues panel (`layout.select` + `layout.show`) and pushes the issue there, using `setShared("herdr-gh-sync.open", {issue, nonce})`, which the panel copy listens to.

## 8. Components

**Pane header** · `[title "hgs-sandbox" 13 semibold] [subtitle "· Board" 12 sec] … [filter ⓘ count] [+] [⚙]`. The title is the Project's short name from `GET /sync` or the config. In the issue view: `[‹] [#id mono] [breadcrumb at wide] … [sync badge] [open beside] [⋯]`.

**Cycle strip** · `[conn dot] Cycle 12:41 · next 3m · 3 waiting · 1 error`. It comes from `GET /sync` plus the `/events` cycle messages, and a minute timer re-renders the relative parts. It shows "waiting" and "errors" only when non-zero. It is display only and never clickable as a sync action (in short panes, the click opens the read-only cycle popup).

**Banner** · icon 14 + two lines. *GitHub paused*: line 1 is exactly "GitHub sync paused since <time>, <n> changes waiting"; line 2 is "GitHub isn't answering. Edits still save to the hub and go out in order when it's back." (or "GitHub budget is low; …" when the hub reports a budget pause). *Hub unreachable*: "Can't reach the hub" / "Showing the copy from 12:52. Editing is off until it answers." + a spinner and "Reconnecting · next try in 8 s". Order when both apply: hub unreachable first (it hides the paused banner, because the pane can't know).

**Filter bar (v2)** · the search field (`InputState`, placeholder "Search issues", a "/" key hint, a clear ✕ when it has text) on its own row. Below it, a row of three filter buttons (h24 in the panel, h28 in the Board tab), padding 0 8 6, gap 6.
- **Closed button, empty**: "Assignee ▾" with a 1 px `input` border and `muted` text.
- **Closed button, set** (`hover` bg, no border, `foreground` text, a trailing ✕ that clears without opening the menu):
  - Assignee: a 16 px initials avatar + "@tiago", or a dashed ring + "Nobody".
  - Label: one label shows its dot + name; 2 or more show up to 3 overlapping dots + "Labels · 3".
  - Worker: the agent icon + the short agent name ("claude-1"), or "Any agent".
- **Menus** (`#artboard-V2Filters`), popups 300 wide on `popover`:
  - Header row h30: "Filter by assignee" 12 semibold + "Clear" plain on the right (only when set).
  - A search `Input` h28 with an `accent` border, focused on open, placeholder "Filter users" / "Filter labels" / "Filter agents".
  - The list scrolls at a max height of 320. Rows have a 14 px check column (a `check.svg` when selected), then content; hover/selected use `hover`, radius 7.
  - Selected rows move to the top above a separator, as on GitHub.
  - Keys: type to filter, ↑↓, ↵ picks, Space toggles (labels), Esc closes.
- **Assignee, single-select** (GitHub's assignee filter is one person): rows h32 with a 20 px initials avatar + login (+ a dim "you"). "Assigned to nobody" (dashed avatar) comes first, then everyone with access to the repo. A pick closes the menu.
- **Label, multi-select, AND** (as GitHub: every checked label must be on the issue): rows h44 with a 12 px dot in `L` (ringed per the label rule) + name 13 medium + description 11.5 `muted` truncating. "No labels" comes first (a hollow dot). Space toggles and keeps the menu open; ↵ or clicking outside applies. The search matches name and description.
- **Worker, single-select**: "Any agent" first (claimed by anyone), then the agents that hold a claim now, yours first. Rows h44: agent icon in `working` + "mbp/claude-1" (+ "yours") / "@alex · #9 title · 3h".
- The query is `GET /issues?assignee=<login|none>&label=<a>&label=<b>&label_none=1&worker=<name|any>&q=` (§16). Saved per person with `setShared("herdr-gh-sync.filters/<hub-url>/<user>", {...})`, which persists in shared.json and is shared by the docked copy and any splits. Do not use `localStorage`, which is per copy.

**Status section** (stacked) · chevron, dot, name, count. A click on the header folds it. Done is folded by default and shows "11 done · show". An empty section shows its header with count 0, and when unfolded a "No issues" line. Order is the board's option order. Every section always shows, because the spec has no status filter.

**Board column** · header: dot, name, count, and a "+" on the right (new issue in this status). Empty column: a centered "No issues" + a plain "+ New in <Status>" button.

**Issue row / card** · anatomy in §6. Click opens the issue. Right-click opens the row menu popup. Hover shows the tooltip on the sync glyph. The selected row (keyboard cursor, or the issue open in the stack) gets the selected fill. A claimed issue shows the Worker chip, the same for everyone. For other people's agents the chip's tooltip names the owner ("vps/codex-2 · @alex's agent · since 12:31").

**Hub-born `L-<n>`** · the id shows as `L-3` in the same id style. The sync glyph is Pending. In default width and wider, line 2 ends with "not on GitHub yet" (sec). Tooltip: "Created in the hub · gets a number at 12:46". When GitHub returns #125, only the id text changes: no move and no flash.

**Sync badge** · §3. The card has the glyph only. The issue header has the badge. The issue meta line has "synced 4 min ago" (Synced/Conflict) or "last matched GitHub 22 min ago" (Pending/Error).

**Agent chip** · §3. My agents rows: `[agent icon 16 muted] mbp/claude-1 · #108 Title (sec, truncates) · 42m · working dot`. Use `icons/agent.svg` for every agent, or the program's icon from Herdr's program table when the agent part of the name matches a known program key (`claude`, `codex`, …) via `icon(p)` as in `agents`. A click opens the claimed issue.

**Issue view sections (v2: GitHub's sidebar, calm)** (`#artboard-V2Issue`). Title, meta line and notices as before. Then a **properties block**, laid out as GitHub's sidebar is in its order, with section kickers 11.5 medium sec (h18), gap 12 between sections, and a `border_b` under the block:
1. **Assignees**: initials avatar 20 + login, one per line. Empty: "No one assigned" in dim.
2. **Labels**: colored pills, wrapping. Empty: "None yet" in dim.
3. **Type**: only when the issue has one.
4. **Project box**: 1 px `border`, radius 8, padding 8/10. Header: the Project name (11.5 sec). **Status** always, then **only the fields that have a value** (Priority, Size, Estimate, Iteration, Start, Target; Worker only when claimed, with its age). Rows min_h 26: label w72 `muted` 12, value 12.5. Under them a quiet "+ Show all fields" line (12 `muted`) that reveals the empty fields as dim "Add…" rows. Never a "None" row.
5. **Milestone**: only when set.
6. **Relationships**: only when present. Parent (status dot, id, title, sub-issue progress "3/5"), sub-issues, blocked by, blocks, relates to: rows h24 with a kind label w62 dim.
7. **Agents** (v2.6, §6d): only when Herdr sees agents in the issue, right before Development. Kicker "Agents n"; rows min h28: icon with its dot, the session name (mono 12), a Lead / Reviewer tag, the status in words on the right, and a terminal button (same rules as the Agents popup).
8. **Development**: when there are linked PRs or a local branch (read-only). v2.6: each PR row adds its state word and an open button, then a review line ("Changes requested by @alex · 1 review since the last commit") and a checks line ("2 of 5 checks failed · lint, test (bun)"). A matching local branch adds the branch icon, the branch in mono, "on this Mac", and "3 files changed +42 −7 · 1 ahead, 0 behind main".

Empty Type, Milestone and Relationships are added from the header's ⋯ menu ("Add milestone", "Add parent", "Add blocked by…"), so they cost no space until used. In the Board tab's and split's 280 px fields sidebar the same sections stack, separated by 1 px `border` lines, as on GitHub.

After the properties come the Description (§8a), Comments and the composer. The v1 list below gives the remaining details (sub-issue rows, comments, notices); the field rows in item 4 are replaced by the properties block:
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

**Conflict notice** · icon + "Status: the hub's value won" + "Changed on both sides in one cycle. GitHub had **In review** (@alex on github.com, 12:38); the hub pushed **Ready**." + the link "See the “Overwritten by hub” comment". One notice per conflicted field, stacked. It stays as long as the hub reports the issue as Conflict.

**Error notice** · "!" + "<Field> didn't reach GitHub" + GitHub's reason + the retry state: "The hub retries every cycle: failed 3 times since 12:20, next try 12:46." + "Your other changes here were pushed." + the queued change ("Queued: Assignees + @ana · by @tiago 12:19"). There is no retry button: the person fixes the field, and the next cycle carries the new value.

**Settings view (v2)** (`#artboard-V2Settings`) · cards with padding 12/14, radius 10, 1 px `border`, gap 10, in a scroll area with padding 12:
1. **Hub hero**:
   - The card has a `raised` background.
   - A 36 px tile (radius 9) with the server icon in the connection color at 16 % alpha: `ansi2` live, `working` reconnecting, `blocked` down.
   - The project name 14 semibold over the hub URL in mono 11.5 `muted`, and a status pill on the right: h20, radius 10, dot + "Live".
   - Stats row, three cells split by 1 px `border` lines, label 11 sec over value 13 mono: **Latency**, **Connected** and **Last event**. Latency is the round-trip of the last `GET /sync`, or of a WebSocket ping (§16).
   - Footer: the repo and Project in 11.5 sec, and a "Change URL" plain button that turns the URL into an input with Save.
2. **Sync health**:
   - Kicker "Sync" + a pill: Healthy (`ansi2`), "Paused since 15:02" (`working`) or "1 error" (`blocked`).
   - A **countdown** "2:48" in mono 26 semibold (line `"30px"`) + "until the next cycle · 15:17". The countdown only ticks (1 s data timer) while Settings is shown.
   - A 6 px bar (track `input`, fill `accent`) for the elapsed part of the cycle, gliding with `.transition("width", { duration: 1000, easing: "linear" })`.
   - Stats row: Last cycle (time · duration), Waiting, Errors.
3. **GitHub budget**:
   - "GitHub points this hour" + "188 / 5,000".
   - A 6 px meter with `accent` fill, plus a 1 px × 12 px `working` tick at 90 %, where the hub pauses.
   - "4,812 left · resets 16:00" and "pauses at 90 %".
   - A **12-bar spark** of the last 12 cycles' points: 9 px bars, gap 3, max height 26, `muted` at 55 % opacity, the latest in `accent`, with the caption "last 12 cycles".
4. **Token**: a 32 px initials avatar, the login 13 semibold + a role pill (`accent` 16 %), and "Token ••••3f9a · from hgs login · Nov 19". The "hgs login" secondary button opens a terminal.
5. **This pane**: `Switch` rows h28: "Fold Done by default", "Highlight live changes". A segmented control "Issues button shows: Needs you / My open / Nothing" (h22, 1 px `input`, the selected segment `hover` + `foreground`). "Saved filters" + Reset.
6. Footer (11 sec): the config path and the pane and hub versions.

No section starts a sync. The `Switch` from gpui-base is unstyled: style it as a 28×16 track (`input` off, `solid` on) with a 12 px knob (`background` off, `solid_foreground` on), moving with `.transition("left", 120)`.

v1 settings, for reference: sections Hub (URL input + Save → `exec("hgs", ["config","set","hub_url",url])`; Connection: state, since, last event; Project), Token (signed in as user and role; a masked token tail; "Run hgs login"), Sync, read-only (last cycle, duration and points, next, waiting, errors, GitHub budget, and the line "An admin can run a cycle early with `hgs sync run`"), This pane (saved filters; the config path). Every row is label w96 `muted` 12, value 12.

**Empty and error states** · centered block, 28 px side padding: icon 22 dim, heading 13 semibold, 12 `muted` text, then buttons h32. Cases: no config or token ("Not signed in to the hub", which points to `hgs login`, button "Run hgs login" → `run("terminal.open", { argv: ["hgs","login"], place: "down" })`), token refused (401, `blocked` key icon), empty search ("No issues match “…”" + Clear search / Clear filters).

### Issue view layout and timeline (v2.1, 19 Nov)

The author asked for the issue view to be as close to GitHub as possible.
- **Order:** title, then the meta line (both head the two columns when wide), then body, then sub-issues, then the timeline, then the composer.
- **Pinned composer:** only the area between the head and the composer scrolls. The composer never scrolls away.
- **Development:** linked PRs live in the sidebar's Development section, as on GitHub.
- **Timeline:**
  - Comments (§8) and events interleave by time.
  - An event is one line, 12 px `muted`, with a 16 px glyph in `sec` on a 1 px `border` rule down the timeline's left edge (x = 10). The actor shows as `@login`, or "on GitHub" for changes pulled from GitHub, followed by the change and the relative time.
  - Runs of 3 or more events from one actor within 10 minutes fold into one line ("@x made 4 changes") that expands on click.

### Long content (v2.2)

Real issues have a median of about 1,800 characters in the body (up to about 8,600), threads of 8–14 long comments on epics and contentious bugs, and up to three linked PRs. The sandbox's `seed-v2.json` reproduces that, so these rules can be judged on it.
- **Long description:**
  - The description folds when its rendered height passes **480 px**. When GPUI can't measure that, estimate it from the §8a block tree: a paragraph is `ceil(chars × 7 / content width)` lines of 20 px, a code well or table is its rows × 18 px plus padding, and headings use their §8a line height and margins.
  - A folded description shows whole blocks up to **320 px** and never cuts inside a code well, table or list item. A first block that is taller than 320 px on its own is clipped with `max_h(320).overflow_hidden()`, with no fade (§15).
  - A 1 px `border` rule marks the cut. Under it sits a "Show more" line: h28, 12 `accent`, a chevron 11, and "· 46 lines" in `muted`. Expanded, the line becomes "Show less" at the end of the body.
  - The fold state is per copy and per issue, and resets when another issue opens. The description never folds while it is being edited.
- **Long comment:** a single comment folds the same way at 360 px, showing 240 px. Your own pending comment never folds.
- **Long timeline:**
  - Up to **10 entries** (comments plus event lines after the §8 event folding), everything shows.
  - With more, the timeline shows the oldest 2 and the newest 5. Between them goes a "Show 9 earlier items" line: h28, 12 `accent`, with "· 6 comments, 3 events" in `muted`. One click shows all of them; the hub already has them, so there's no paging.
  - A link to a hidden comment (the conflict notice, a #ref to a comment) expands the timeline before `scroll_to_item`. Live comments are added at the bottom and never fold again.
- **Linked PRs** (Development section and the v1 list): rows are h28, gap 8, in this order: PR icon 13, `#57` mono 11 sec, the title 12.5 truncating on one line, and the state word 11 right-aligned.
  - The icon and word share one color: Open `ansi2`, Draft `muted`, Merged `ansi5`, Closed `ansi1` (closed without merging). Draft is `muted` and never `dim`, because it is a state you act on (§3 contrast).
  - With several PRs, open and draft ones come first, then merged, then closed, newest first within each group. Up to 3 show, then "+2 more" (h24, 12 `accent`) expands the rest.
  - Tooltip: the branch in mono, `20-wordcount-crlf → main`, and "Also closes #22" when the PR closes other issues. The Table view's Linked PRs cell (§6a) shows the first PR in this order + "+n".

## 8a. Markdown (GitHub-flavored, in Herdr tokens; v2)

Descriptions and comments are GFM. Specimen: `#artboard-V2Issue`. Sizes are px at zoom 1, and every line height is a px string.

| Element | Spec |
|---|---|
| Body text | 13 px, line `"20px"`, `foreground`; paragraph gap 10. A single newline is a line break, as on GitHub's issues and comments. |
| h1 | 18 semibold, line `"26px"`, margin 16 top / 8 bottom, pb6 + a 1 px `border` underline (no top margin as the first block) |
| h2 | 15.5 semibold, line `"22px"`, margin 14/8, pb5 + a 1 px `border` underline |
| h3 | 13.5 semibold, line `"20px"`, margin 12/6 |
| h4–h6 | 13 semibold (h6 `muted`), margin 10/4 |
| Bold / italic / strike | `font_semibold()` / `italic()` / `line_through()` + `muted` |
| Inline code | mono 12, `hover` background, radius 4, px4 |
| Fenced code | `raised` well, 1 px `border`, radius 8, padding 10/12, mono 12 line `"18px"`, `foreground`. No wrapping: `overflow_x_scrollbar()`. The language name sits top right in mono 10.5 `dim`. No syntax colors. |
| Block quote | 3 px left bar in `input`, pl12, text `muted` (nested quotes indent another 12) |
| Lists | indent 20, item gap 4. Markers are `muted`: "•" at level 1, "◦" at level 2, "▪" at 3. Numbers are 13 `muted`, right-aligned in a 16 px column. |
| Task list | A 14 px box instead of the marker: unchecked is a 1.5 px `input` border, radius 4; checked is an `accent` fill with an `accent_foreground` check (stroke 3). Read-only: no hover, default cursor. |
| Links | `accent`, underlined on hover; they open with `exec("open", [url])` |
| @mention | `foreground` semibold. When it mentions you, an `alpha(accent, 14%)` wash, radius 4, px2. |
| #ref, `owner/repo#n`, issue URLs on this repo | `accent`, with the issue title as a tooltip. A click pushes that issue in this copy. An issue unknown to the hub opens on github.com. |
| Horizontal rule | 1 px `border`, margin 14 vertical |
| Table | 1 px `border` cells, padding 5/8, 12.5 line `"18px"`. The header row has a `hover` background, 12 semibold. Too wide: `overflow_x_scrollbar()`. |
| Image | It never loads: a dashed 1 px `input` box, h28, radius 6, with `image.svg` 13 + the alt text (or the file name) in `accent`, opening the URL in the browser |
| `<details>` | A fold row: chevron + summary 13 medium; the body indents 16 |
| HTML comments (`<!-- hub:… -->`) | Hidden |
| Other HTML | Shown as text |

Comments use the same scale. In the narrow breakpoint, code and tables scroll rather than shrink.

## 9. Editors

- **Title**: in place, an `Input` with a 15 semibold value, 1 px `accent` border, radius 6, and a -8 px bleed so the text doesn't move. ↵ saves, Esc cancels. While saving, the header shows a spinner and "Saving…" (sec 11).
- **Body**: a `TextareaState` (markdown source, mono 12/18, auto-grow 6–24 rows, `accent` border) + "Cancel" / "Save" (⌘↵ / Esc).
- **Single-selects** (Status, Priority, Size, Iteration, Milestone): a popup list with the current value checked. Status shows dots and 1–5 key hints. Iteration lists current, next and previous, with dates.
- **Multi-selects** (Assignees, Labels): a popup with a search input, checkbox rows (avatar for people), Space toggles and ↵ closes. The assignee popup's footnote reads "Only people with access to <repo>".
- **Number** (Estimate): a `NumberInput` popup. **Dates** (Start, Target): a `DatePicker` popup + "Clear".
- **Worker**: a text popup (`machine/agent`) + "Clear claim". **Created by**, **author**, **created** and **updated** are read-only.
- **Parent / sub-issues / links**: a popup that searches issues by id or title, as in the filter search.
- **Comment composer**: a `TextareaState`, auto-grow 1–8 rows, 13/19. The border is `input`, and `accent` when focused. Footer line (sec 11.5): "Posts to GitHub at the next cycle as “@<user> via hub”". "Comment" is the primary button, disabled when empty. ⌘↵ sends. The new comment appears at once with a pending tag.
- **409 (stale version)**: the editor stays open with your draft and a `working` note: "@alex changed this issue while you were editing" / "Title and Labels changed at 12:47. Your text is kept here; nothing was saved." + their value in a `hover` block. Buttons: "Use theirs" (secondary) and "Save mine" (primary, which re-sends against the new version from the 409 body). The rest of the view refreshes from the 409 body at once. A 409 on a picker change (no draft to keep) re-applies the pick against the new version only if that field didn't change. Otherwise it shows a toast ("#115 Status changed by @alex; your change wasn't saved") and opens nothing.
- **Hub unreachable**: every editor is disabled (values not clickable, composer hidden), and a draft already being typed is kept.

## 10. Overlays per action

| Action | Kind | Notes |
|---|---|---|
| Field picker opened with the mouse | `popup`, `at: "pointer"` | A separate mod copy. Pass `{menu, issue, version, field, options, current}` in props. It writes the result to `setShared("herdr-gh-sync.pick", {...nonce})`, and the main copy does the PATCH, so the main copy is the only writer and the only one handling 409. |
| Field picker opened with a key | `dialog`, width 260, `modal: false` | A mod doesn't know its own window position, so a keyboard-opened popup can't anchor to the row. First try gpui-kit's in-tree `Popover` anchored to the field; if it clips inside the block, use the small dialog. |
| Row right-click menu | `popup` at pointer | Open, Open beside, Status, Assignees, Labels, Priority, Copy link, Open issue on github.com (`g`; `exec("open", [url])`: a browser link, not an API call), Open PR #n on github.com (`⇧G`, only with a PR; v2.6), Close issue |
| Agents on #n (v2.6) | `popup` at pointer, 380 wide (a `dialog` from `⇧A`) | Header h30 "Agents on #10" + count; rows min h46: icon with dot, session name mono 12.5 + role tag, the status line, an eye button. The most urgent row starts selected; ↑↓ move, ↵ or a click goes to the terminal (`pane.focus`; an agent without its own pane peeks), Space or the eye peeks (`terminal.peek`), a finished reviewer opens its saved output, Esc closes. A terminal that went away says "That terminal is gone". |
| Filter menus (v2: Assignee, Label, Worker) | `popup` at the button, 300 wide | Search + checkmark rows (§8). It is the overlay copy's `props().menu = "filter-<group>"`. It writes `setShared("herdr-gh-sync.filters/…")` directly, because filters are per-person state, not a hub write. |
| Issues button | a layout block, not an overlay | `props().button`: draws only the button (§2) |
| Board tab | `tab.new { mod, props: { board: true } }`, one per space | §2 |
| Add milestone, parent, blocked by… | from the issue ⋯ menu, a picker popup | §8 |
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
| B (⇧b) | Open or focus the Board tab (v2) |
| s, a, l, p | Status, Assignees, Labels or Priority picker for the selected row |
| g, ⇧G | Open the selected issue, or its first PR, on github.com (v2.6) |
| ⇧A | The Agents popup for the selected row (v2.6) |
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
| g, ⇧G | Open the issue, or its first PR, on github.com (v2.6) |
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
New, in `docs/pane-icons/` (copy them into `mods/herdr-gh-sync/icons/`): `filter`, `git-pull-request` (linked PRs), `link` (Links kicker, "Link" button), `ban` (optional prefix on blocked-by rows), `more` (⋯), `key` (no token / refused), `unplug` (hub unreachable), `corner-down-right` (parent line on wide cards), `pause-circle` (paused banner); v2: `issues` (the Issues button), `board` (the panel's Board button and the Board tab), `image` (images in markdown); v2.1: `table` (the Table segment), `circle-slash` (closed as not planned); v2.6: `external-link` (open buttons), `git-pull-request-draft`, `git-pull-request-closed`, `git-merge` (PR states), `user`, `user-check`, `user-x` (review), `circle-x` (failed checks), `square-terminal` (go to an agent's terminal), `eye` (peek). `git-branch`, `circle-check` and `clock` come from `workspace-chrome`. All are 24-unit viewBox, stroke 2, round caps and joins, drawn at 11–16 px, like Herdr's Lucide set (ISC, see `icons/LICENSE-Lucide.txt`).

## 15. Things GPUI can't do, so don't design them

- **No `color-mix`, CSS variables or gradients.** Compute tints in JS (append alpha; handle tokens that are already 9 digits) and compute the ORANGE mix as an RGB average.
- **Only opacity, width, height, left and top animate** (`transition`, `spring`, `loop`), plus `svg().spin` and `frames`. There are no color or background transitions and no transforms. That is why the live-update wash is a separate overlay element animated by opacity.
- **No `setTimeout`, and no timer-driven animation.** Timers are for data only.
- **No multi-line ellipsis.** `truncate()` and `text_ellipsis()` work on one line. A 2-line title is `whitespace_normal().max_h(36).overflow_hidden()`, with no "…" on the last line.
- **No pictures from the network.** `image()` and `svg()` read only from `~/.config/herdr-app`, and the pane never talks to GitHub, so avatars are initials and images in issue bodies render as their alt text or link.
- **GitHub label colors (v2)** are the only non-token colors, and they must follow the §3 label rule. Never use them for text, and never without the low-contrast ring.
- **`TextView.markdown` may not take theme colors** (unverified). If it can't render §8a exactly (headings, code wells, task checkboxes, accent links, clickable #refs), render our own block tree: parse GFM (a small parser in the mod; no Node APIs) into `div`/`h_flex` elements. Tables are `h_flex` rows with fixed cell widths measured from the longest cell up to 200 px.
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
- `Worker` plus the claim time, and which hub user owns each machine token (this drives My agents and "@alex's agent").
- `GET /sync`: last cycle (time, duration, points), next cycle, queue length, errors, budget, paused flag + since + reason, repo and Project name. Cycle and paused events on `/events`.
- Board metadata: the Status options in order with their GitHub colors, plus the Priority, Size and Iteration options.

**v2 additions the hub must make:**
- **Labels**: `GET /labels` returns every repo label with `name`, `color` (6-hex, as GitHub gives it) and `description`. Issue payloads carry label names, or `{name, color}`. Refresh in the cycle and on the nightly reconcile.
- **Assignable users**: `GET /users` returns everyone with access to the repo (GitHub `assignableUsers`: login, plus the hub user id when they have one), so the Assignee menu can list people who aren't assigned to anything yet.
- **Filters**:
  - `assignee=<login>` or `assignee=none`.
  - `label` may repeat, and repeated labels mean **AND** (`label=bug&label=area:core`). `label=none` means unlabeled.
  - `worker=<machine/agent>` or `worker=any`.
  - All combine with `q`.
- **Workers**: `GET /workers` lists the current claims: worker, issue, since, owner hub user.
- **Needs-you count per user**: open issues where this hub user's own change is in Error, or lost a Conflict to GitHub's value (or a `mine: true` flag on those issues), for the Issues button badge. An event should go out when it changes.
- **Cycle history**: `GET /sync` adds `recent: [{at, duration_ms, points, pushed, pulled}]` (the last 12) and `cycle_interval_s`, for the spark and the countdown.
- **Latency**: a `ping`/`pong` message on `/events`, or the pane times `GET /sync` itself (no hub change needed).
- **Project field metadata**: the full list of Project fields with type and options, so "Show all fields" can list the empty ones. Also Issue Type, if the repo uses types.
- **Bug seen by the author**: the cycle strip showed "next 15:20" right after the 15:20 cycle. `GET /sync` must return the *next* cycle time after the one that just ran (the implementer is fixing the pane side).

## 17. Open questions for the user

1. **Worker → live Herdr agent status. Decided 19 Nov: yes.** `hgs start` records host and terminal; the chip and My agents show Herdr's live working / needs-you / done / idle state, falling back to the claim alone.
2. **Done in the stacked board. Decided 19 Nov: folded by default**, with a "+N" badge while folded for issues that finished since the person last opened it.
3. **Issues button badge (v2).** The design counts only "your changes that need you" (your own Errors and lost Conflicts), so the button stays quiet most of the time; "My open issues" is a setting. Is "needs you" the right default?
4. **Board tab scope (v2).** The design opens one Board tab per space, because a tab lives in a space. Should there be one for the whole window instead (opening it from another space would switch to that space)?

## Agent runs (v2.5, 20 Nov)

Start an issue with an agent and see its progress. Spec: `docs/superpowers/specs/2026-11-20-agent-runs-design.md`; plan: `docs/superpowers/plans/2026-11-20-agent-runs.md`; design: canvas artboards [`#artboard-V2AgentSidebar`]the private design canvas and [`#artboard-V2AgentRuns`]the private design canvas.

**Progress bar.** `total` segments, the first `index` filled in `working`, on a faint track. It turns `blocked` while the agent needs you. Label: "6/11 Implement", plus " · round 2" when round > 1. A claim with no progress reads "claimed". Never `ansi5` (that stays Sub-issues). With no live agent the bar is dim and the tooltip says "Stopped at <n>/<total> <Label> · no live agent".

| Where | Metrics |
| --- | --- |
| Panel row | Stays 52 px. Bar 2 px high, left 34, right 8, bottom 3. Line 2 adds the step after the Worker chip ("2/11 Design"). |
| Board card | A third line: 3 px bar and the step. |
| Table | Column id `agent`, width 200 (compact 96): "6/11", 11 segments 4 px high and 66 px wide, then the step name. Sorts by index, then round. On a Ready, unclaimed row a quiet "Start" button shows on hover and on the selected row. A layout saved before this gets Agent appended at the end. |
| Issue view | A read-only "Progress" row (who set it, when) and a "Reviews" row (round, PR, finish time). |
| Agents sidebar (`hgs-agents`) | Row stays 30 px, text 13 px. Bar 2 px high, 3 px under the name, across the name column. Tooltip: "#24 Add slugify · 6/11 Implement · round 2". |

**Needs you.** When a lead's Herdr state is `blocked` (your own agents only), the card or row gets a 1.5 px `blocked` border and a "Needs you" pill. The border pulses on an overlay: opacity 1 to 0.25 and back every 1200 ms, with `loop()`. There is no reduced-motion variant. The bar and the Worker chip turn `blocked` too. It stops when Herdr's state changes.

**Needs you first.** A toggle in the filter row, on by default, with a count. It puts blocked issues first in each column and in the Table, with the chosen sort below. In the panel the "Needs you first" row is drawn only while the count is above 0.

**Review chip.** Height 16. "Claude ● reviewing", "Claude ✓ done", "Claude ✕ failed (exit 1)". Click opens a live terminal with `terminal.peek`, or a finished one's `hc read` output in a popup. It sits on line 2 of the panel row, under the bar on a card, and in the issue view. With no review pending, the rows fall back to the live terminals.

**Start with agent.** A solid button in the issue view header, the first item of the row menu (key `s`, subtitle "claude · lead-7 · new tab, this Space"), and the Table's Agent cell. It runs `hgs launch <id> --focus` in the focused Space's folder; with none, a toast says "Open a terminal in this Space first". While it runs the label is "starting…" and a second click does nothing. It is hidden when there is no `launch.program`; the menu item then links to Settings.

**Settings.** A "Start with agent" section: agent picker, claim name, start prompt (multi-line, "Reset to default"), review prompt. Each saves through `hgs config set`. The pane options add the switch "Show issue progress in Herdr's Agents sidebar" (pref `sidebarProgress`, on by default).

## Read-only hub (v3, 27 Nov)

GitHub is the truth and the hub only reads it. The pane shows each issue where GitHub's Project Status says, plus two local columns: **Needs you** and **Archive**. Spec: `docs/superpowers/specs/2026-11-27-read-only-hub-design.md`. Design: canvas artboards `#artboard-V3Board`, `#artboard-V3NeedsYou`, `#artboard-V3Issue`, `#artboard-V3Table`, `#artboard-V3Sync` (graphite, paper, and win98 for the Needs you column). Where this section and an older one disagree, this one wins; "Now obsolete" at the end lists what goes.

### Words and tokens

| Element | Spec |
|---|---|
| Needs you colour | `blocked` for the border, icons, dots and tints, as in v2.5. win98: `ansi1` (§12). |
| **local** tag | h16, px5, radius 4, 10.5 semibold, `hover` bg, `muted` text, the word "local". win98: square, `input` bg, 1 px `border`. It marks everything that exists only in the hub: the Needs you and Archive headers, the Local box, every local note. |
| Kind pill | h18, px6, radius 5, gap 4, 10.5 semibold, icon 11. Live ("Question · 4m", "Permission · 2m", "Waiting for you"): `alpha(blocked, 15%)` bg, `blocked` text. Not live ("Agent gone", "Answered"): `hover` bg, `muted` text. |
| Status pill | §6a's pill, with no caret and no click. |
| Closed glyph | `circle-check` in `ansi5` before the id on Done and Archive cards and rows; their titles are `muted`. |

New icons in `docs/pane-icons/`: `message-circle-question` (a question), `shield-alert` (waiting for permission), `archive`, `corner-down-left` (send), `reply` (the Table's reply button). Already there: `unplug` (agent gone), `square-terminal`, `eye`, `external-link`, `corner-down-right` (an answer).

### Columns and order

The order everywhere (Board columns, panel sections, Table) is: **Needs you**, then the Project's Status options in the Project's order, with **Done** holding only today's, then **Archive**. The column of an issue is the spec's rule: flagged or its agent's terminal blocked → Needs you; else its `status` (none → the first option); shown in Done and entered Done before today's local midnight → Archive.

**Needs you is first, not before In progress.** It is the only column that asks something of the person, so it sits where reading starts and where a board that scrolls sideways never hides it. It is not a GitHub Status either, so keeping it outside the Backlog → Done run leaves GitHub's order unbroken. It replaces v2.5's "Needs you first" toggle.

**Board tab** (`#artboard-V3Board`):
- **Header row 1**: project name, "14 open" (12 sec), the Table | Board switch, spacer, the fetch summary, then **"Project on GitHub"** (secondary, h28, `external-link` 13; `exec("open", [projectUrl])`) where "New issue" was. Row 2 is unchanged except that the "Needs you first" toggle is gone. Column headers have no "+".
- **Width**: with `n` unfolded and `f` folded columns, an unfolded column is `clamp(floor((w − 24 − 8·(n + f − 1) − 96·f) / n), 220, 300)` (min 200 with the detail pane open); below the minimum the row scrolls sideways.
- **Folded column**: w96. The normal header (h32: mark, name 12 medium, count 11 sec) over a slim `canvas` well, radius 8, padding-top 12, content centered, 11.5 `muted`. A click on the header or the well unfolds it; so do → or Space with its header selected.
- **Needs you column**: header = an 8 px `blocked` dot, "Needs you", the count, a spacer, the local tag. It can't be folded by hand. **At 0 it folds itself**: a hollow dot (1.5 px `dim` ring), "Needs you 0", and in the well `circle-check` 16 `dim` over "Nothing waiting". It unfolds when a card arrives. Cards: live ones by waiting time, longest first; "Agent gone" last.
- **Needs you card: compact, like any card.** No reply box and no buttons, so the board never looks cluttered. Padding 8/10, gap 6: (1) meta row `id · spacer · 8 px status dot + the Status name` (11.5 `muted`), the Status the issue has on GitHub; (2) the title, 2 lines; (3) the kind pill ("Question · 4m", "Permission · 2m", "Agent gone"), a spacer, and "3 options" (11 sec) when the question has options; (4) **the first line of the question**: 12, line `"16px"`, `muted`, one line, `truncate()` (permission: "`<session>` stopped at a permission prompt"); (5) `avatar · Worker chip in blocked · spacer · step`; (6) the 3 px bar in `blocked`. About 137 px. The v2.5 border and pulse wrap it (Agent gone: a plain 1 px `border`, no pulse, the chip on `hover`, the bar at 40 %).
- **Opening a card**: a click or ↵ opens the issue in the **side detail pane** at ≥ 1100 px, exactly as the Table does (§6: width clamp(w × 0.32, 420, 520); the columns drop to their 200 px minimum and scroll sideways, the selected card's column kept in view), and in place of the columns below 1100. The ask block is at the top of that issue view. `r` opens it with the reply box focused. `t`, `p` and `d` act on the selected card without opening anything. **The selected Needs you card takes the `accent` border and rests its pulse while selected** (the detail pane is showing it).
- **Status columns**: a card is the v2 card without priority, Size and the sync glyph: meta row `id · spacer · age`; title (2 lines); bottom row `avatar · agent stack or Worker chip · sub-issue progress (the §3 22×3 bar + "2/9") · first label`; the v2.5 bar line when it has an agent. The header count is the number of cards shown. When some of the column's issues sit in Needs you, the first item in the well is a quiet line: h24, dashed 1 px `input`, radius 6, px8, an 8 px `blocked` dot + "2 in Needs you" (11.5 sec). A click selects the first of them.
- **Done**: header adds "· today" (11 sec). Cards have the closed glyph and the time ("11:40"). Under the cards, when Archive has any: "23 earlier in Archive ›" (h24, 11.5 `muted`), which unfolds Archive and scrolls to it. Empty: "Nothing finished today".
- **Archive**: header = `archive` 12 sec, "Archive", the count, and the local tag when unfolded. **Folded by default**; the choice is saved per person (`setShared("herdr-gh-sync.archiveFold/<hubUrl>/<me>", bool)`). Folded well: `chevron-right` 12 + "Show". Unfolded: closed cards, newest first, the date in place of the age ("26 Nov"), 10 at a time, then "Show N more".

**Panel, 368 px**:
- Header: title, "· 14 open", Board, the gear. The "+" is gone.
- **Needs you section** on top, above the first Status section, never foldable. Header h30: chevron slot, 8 px `blocked` dot, "Needs you", count, local tag at the right. **At 0** it is that one line only: an empty chevron slot, the hollow dot, "Needs you" in `muted`, "0", and "nothing waiting" (11 sec) at the right.
- **A Needs you row is compact: three lines, 70 px.** Line 1: the title, then the kind pill at the right. Line 2: `id · Worker chip in blocked · step · spacer · status dot + Status name`. Line 3 (h16): the first line of the question in 12 `muted`, truncating, then "3 options" (11 sec) at the right when it has them. The 2 px bar stays on the bottom edge; padding 7/8, radius 8, 4 px under it. The pulse border wraps the row. No reply box and no buttons. A click or ↵ opens the issue **in place**, as for any row, with the ask block on top; `r` opens it with the reply box focused; `t`, `p` and `d` act on the selected row. A selected row has the `selected` fill and rests its pulse.
- **Status sections**: a header whose issues are partly in Needs you says "+2 in Needs you" (11 sec) at the right. Rows lose the sync glyph, priority and Size; line 2 is `id · agent stack or Worker chip + step · sub-issue progress · up to 2 labels`, and wide rows keep the parent ("↳ #1 Epic…"; a parent outside the scope is its number only). §6's drop order holds for what is left.
- **Done** is unfolded, with "today" at the right of its header, closed glyph rules as above, the time as the age. **Archive** is the last section, folded by default, with the `archive` icon as its mark; unfolded rows are `muted` with the date, then "Show N more" (§5's 28 px line).

### The ask block

One component, and it lives in **one place only: the notice at the top of the issue view** (the panel's in-place issue, the Board tab's and the Table's side detail pane, a split copy). Board cards, panel rows and Table rows never hold it: they are compact and open the issue. Artboards: `#artboard-V3NeedsYou` (every state, at the detail pane's width) and `#artboard-V3Issue` (368 px, and the 960 px layout the rest follows).

| Part | Spec |
|---|---|
| Notice | 1 px `alpha(blocked, 35%)` border, `alpha(blocked, 10%)` bg, radius 8, padding 10, margin-bottom 12, between the meta line and the boxes. Gone: `border` and `hover`. No pulse. Inside, a column with gap 6. |
| Head | min_h 16, gap 5: icon 12, text 11.5 medium, spacer, age 11 sec ("4m"). Question: `message-circle-question` in `blocked` + "`<session>` asks" (the session name in mono). Permission: `shield-alert` in `blocked` + "Waiting for permission". Gone: `unplug` + "Agent gone", both `muted`, age "asked 38m ago". |
| Earlier line | Only with more than one open question: "+1 earlier question · 9m", 11.5 `accent`, scrolls to it in the timeline. The block shows the newest question. |
| Text | The whole question: 12.5, line `"18px"`, `foreground` (`muted` for permission and gone; the permission text is "`<session>` stopped at a permission prompt. Allow it in its terminal, or say here what to do instead."). Inline code only (mono 12 on `hover`). |
| **Options** | Only when the question has them (`hgs ask … --option`, up to 6). A wrapping row, gap 6, under the text: one button per choice, in the order given. Button: min_h 24, padding 3/8, radius 6, 1 px `input`, `background` bg, 12 medium `foreground`, line `"16px"`; before the label its number (1–6) in mono 11 sec. A choice too long for the row wraps inside its button, which then takes the full width. Disabled: `dim` text, no bg. Picked, while it is being sent: `solid` bg, `solid_foreground` text, the spinner in place of the number. |
| Reply box | An `Input` that wraps, min_h 28, growing to 4 lines of 20, radius 6, 1 px `input` (focused `accent`), `background` bg (win98: a sunken `input` field), padding 3 3 3 9. Placeholder "Reply to `<session>`" (12.5 `dim`); "Or type a reply to `<session>`" under options; on a permission-only notice "Tell `<session>` what to do instead". **One paragraph**: there is no new-line key, and pasted line breaks become spaces, because the text is typed into a terminal. |
| Send | 20×20, radius 5, bottom right of the box, `corner-down-left` 12. Empty: `dim` icon, no bg. With text: `solid` bg, `solid_foreground` icon. Sending: the spinner. **While the terminal is at a permission prompt** the box has no send icon: the first button of the actions row is **"Dismiss prompt & send"** (h24, `corner-down-left` 12), disabled (`raised` bg, `dim` text) while the box is empty and solid with text. |
| Hint | 11, line `"15px"`, sec, `square-terminal` 11 + "Types into `<session>` on this Mac". It always names the terminal the reply goes to. At a permission prompt: `shield-alert` 11 + "Presses Esc in `<session>` to dismiss its permission prompt, then types your reply". Errors use `blocked`. |
| Actions | min_h 24, gap 6, wrapping. Buttons are h24 (§3): secondary "Go to terminal" (`square-terminal` 12), a spacer, plain "Done" (`check` 12). At a permission prompt: "Dismiss prompt & send", "Go to terminal", Peek as a 24×24 secondary icon button (`eye`, `terminal.peek`), a spacer, and Done when the issue is flagged. One button is solid at a time: "Go to terminal" while the box is empty, "Dismiss prompt & send" once it has text. |
| Wide (the issue view at ≥ 760) | As `#artboard-V3Issue` at 960: the reply box and the actions share one row (the box `flex_1`, the buttons after it), the options sit above that row, the hint under it. |

**Options.**
- A click on an option sends that choice as the reply, through exactly the path of a typed reply (below), with no second step. So does its digit, **1–6, while the reply box isn't focused**.
- While it is sent: the picked button is solid with the spinner, the other options and the reply box are disabled, the hint reads "Typing “`<choice>`” into `<session>`…".
- **At a permission prompt** the buttons keep their words and the row starts with one label on its own line, **"Dismiss prompt & send:"** (11 sec). Picking one presses Esc, waits, then types the choice, as "Dismiss prompt & send" does for typed text.
- Agent gone, another machine, hub unreachable, and "typed, but the hub didn't save it": the options show, disabled.
- Options never appear on cards or rows: those say "3 options" only.

**Variants** (what puts the issue in Needs you):

| Variant | When | Options and reply box | Buttons | Compact card or row |
|---|---|---|---|---|
| Question | `hgs ask` set the flag; the asker's terminal is on this Mac and exists | yes | Go to terminal · Done | pill "Question · 4m", pulse |
| Waiting for permission | no flag; Herdr reports the claimed agent's terminal as blocked (derived in the pane, never stored) | reply box only, for "no, do this instead" | Dismiss prompt & send · Go to terminal · Peek | pill "Permission · 2m", pulse |
| Question, and its terminal is blocked | both | yes, with the "Dismiss prompt & send:" label | Dismiss prompt & send · Go to terminal · Peek · Done | pill "Question · 4m", pulse |
| Asked from another machine | flagged; the asker's terminal isn't on this Mac | options disabled, no box; hint "`<session>` runs on `<machine>`, not on this Mac. Answer in that terminal, then mark it done." | Done (secondary) | pill "Question · 11m", pulse |
| Agent gone | flagged; the recorded terminal no longer exists | options disabled, no box | Dismiss (secondary, `x`) | pill "Agent gone" (`hover`, `muted`), 1 px `border`, **no pulse**; Worker chip on `hover` with a `dim` dot; bar at 40 % |

**States of a question:**
- **Rest**: options enabled, empty box, send disabled.
- **Typed**: accent border, send solid. ↵ sends. Options stay enabled.
- **Sending** (typed text or a picked option): everything disabled, the spinner in the send button or in the picked option, "Typing into `<session>`…", Go to terminal disabled.
- **After Go to terminal**: the hint reads "You went to `<session>` 2m ago. Answered there?" and the buttons swap: **Done** solid first, "Go to terminal" plain. Options and the reply box stay. The time is shared (`setShared("herdr-gh-sync.jumped", { [issue]: at })`) and dropped when the flag clears.
- **Typed, but the hub didn't save it**: the box disabled with the text, options disabled, the hint in `blocked`: "Typed into `<session>`, but the hub didn't save the answer. It won't be typed again." One solid button, **Mark done**, which retries only the save.
- **At a permission prompt** (a permission-only notice, or a question whose terminal is blocked): **rest** (empty box, "Dismiss prompt & send" disabled, "Go to terminal" solid); **typed** ("Dismiss prompt & send" solid, ↵ does the same); **dismissing** (everything disabled, the spinner in the hint: "Dismissing the prompt in `<session>`…", up to 3 s); **it still waits** (the reply back in the box, options enabled again, the hint in `blocked`: "`<session>` still waits for permission; nothing was typed", "Go to terminal" solid again).
- **Hub unreachable**: options, the box and Done are disabled ("Can't reach the hub"); Go to terminal and Peek still work.

**What a reply does**, in order (the text is what was typed, or the picked option's words):
1. Check that the terminal (the asker's, or on a permission-only notice the claimed agent's) is in Herdr's live state on this Mac, that the hub answers, and that there is text. Otherwise the block is already in another variant.
2. Disable the block. **If the terminal is blocked on a permission prompt:** send Esc (`hc send <terminal> "\u001b"`), then wait until Herdr no longer reports the agent as blocked, with a deadline of about 3 s (a data timer, §15). On the deadline nothing is typed: the block goes to "it still waits" with the reply kept. In Claude Code, Esc at a permission prompt means "no, do this instead", so the reply becomes that instruction.
3. Run `hc send <terminal> "<reply>\n"`.
4. If that fails, nothing is saved: the hint says "Couldn't type into `<session>`. Your reply is kept." in `blocked`. If the terminal is gone, the block becomes Agent gone with the reply left in a disabled box so it can be copied.
5. If it worked, save the answer (`POST /issues/:id/answer` with the issue `version`, and the picked option when there was one). The flag clears, and the notice goes when the event arrives. A 409 means another copy answered first: refresh and show nothing. On a permission-only notice there is no question to answer: the reply is saved as a local note ("typed into `<session>`"), and the card leaves Needs you when the terminal stops being blocked.
6. If the save fails after the text was typed, show the "didn't save" state. **The pane never types the same reply twice.**

**Done** (and Dismiss) clears the flag through the hub and marks the open questions answered "in the terminal". The agent's `hgs resume <id>` does the same. Drafts live per copy and per issue, in memory.

**Dragged out.** Only a flagged Needs you card on the board can be dragged, and only out. While it moves, the card stays in place at 45 % opacity (no ghost, §15), its own Status column's well gets a 1.5 px `accent` outline and a first-item slot (h36, dashed 1 px `accent`, `arrow-down` 12 + "Release to clear the flag", 11.5 `accent`). Releasing anywhere outside Needs you clears the flag, and the card lands in its `status` column; releasing inside Needs you cancels. Less than 4 px of movement is a click. A permission-only card can't be dragged: it has no flag to clear, and it leaves when the terminal stops being blocked.

### Needs you everywhere else

- **Count.** One number: the cards in the Needs you column (flagged issues plus issues whose agent's terminal is blocked, each issue once). It is "live" when at least one isn't Agent gone.
- **Issues button** (`#artboard-V3Sync`): the §2 badge shows that count: the `blocked` pill when live, a quiet pill (`hover` bg, `muted` text) when only Agent gone cards remain, nothing at 0. Tooltip: "Issues · 2 need you: 1 question, 1 waiting for permission". The dots keep their rule (only without a count), with "GitHub fetch paused" in place of "GitHub sync paused". "My open" and "Nothing" stay as settings.
- **Table** (`#artboard-V3Table`): below.
- **My agents rows, the Agents popup and Herdr's Agents sidebar** keep v2.5/v2.6: the "Needs you" pill and status words.

### Issue view, read-only

`#artboard-V3Issue`. Nothing in the view edits GitHub.
- **Header**: back, the id, a spacer, **"Open on GitHub"** (secondary h24, `external-link` 12; key `g`), open beside, ⋯. No sync badge. "Start with agent" keeps its v2.5 place and rules. The ⋯ menu is: Open beside, Open on GitHub, Copy link, Start with agent.
- **Title**: text, no click. **Meta line**: the status pill (no caret), "@author opened 4d ago", "· fetched 2 min ago".
- **Notice**: the ask block when the issue is in Needs you (above): the whole question, its options, the reply box and the buttons. This is the only place to answer from the pane.
- **Two boxes** (the §8 Project box pattern: 1 px `border`, radius 8, padding 8/10, a header h20 in 11.5 medium sec, rows min_h 26 with a w72 `muted` 12 label and a 12.5 value; gap 10 between the boxes, `border_b` under them):
  1. **From GitHub**, with "fetched 15:12" (11 sec) at the header's right. Rows: **Status** (dot, name, "since Tue 14:20" in sec, from `status_changed_at`), **Assignees** (20 px avatar + login, each), **Labels** (pills, wrapping; "None" in `dim` when empty). Then, only when the issue has any, a 1 px `border` rule and the **relationships**, read-only, one row each with the kind as the label: **Parent** (status dot, id, title, the 22×3 progress + "2/9"), **Sub-issues** (the same row per sub-issue, up to 5, then "+n more"), **Blocked by**, **Blocks**, **Relates to**. A click pushes that issue. **A linked issue outside the scope** (not assigned to you, so not fetched) shows as its number only, in `muted` mono with `external-link` 11, and opens on github.com. There is no "Add …" anywhere.
  2. **Local**, with the local tag and "never sent to GitHub" at the right. Only the rows that have a value: **Agent** (the Worker chip + "claimed 3h ago"), **Progress** (an 88×4 bar + the step), **Reviews** (v2.5 chips), **Branch** (`git-branch` 12 + the name in mono), **Changes** (the §6d Local cell). The box is left out when it would be empty.
  - At ≥ 760 both boxes move to the 280 px sidebar, with the v2.6 **Agents** box under them.
- **Description**: §8a, read-only, no Edit button. Long content folds as in v2.2.
- **Timeline**: GitHub comments and local notes, mixed by time. Kicker "Timeline n".
  - **GitHub comment**: 20 px initials avatar, login, time, body. No tag.
  - **Local note**: the same shape, with the local tag after the name. An agent's note has the program icon in a 20 px `hover` tile (radius 5) instead of initials, and its name in mono.
  - **Question**: a block of radius 8, padding 8/10, margin 4 0. Open: `alpha(blocked, 10%)` bg and the pill "Waiting for you". Answered: `hover` bg and the pill "Answered". A question with options lists them under its text as quiet chips (h18, px6, radius 5, 1 px `border`, 11.5 `muted`); the picked one has a `check` 10, `foreground` medium text and an `input` border. The answer sits under it in the same block: `corner-down-right` 12 sec, the avatar, the name, the local tag, then how and when in sec ("typed into lead-12 · 2h", "picked, typed into lead-12 · 2h" with the choice as its text, "answered in the terminal, marked done · 4m", "issue closed · 15:02") and the reply text when there is one.
  - The v2.1 event lines are gone: the hub no longer records field changes.
- **Composer**, pinned at the bottom: it writes a **local note**. `TextareaState`, 1–8 rows, placeholder "Add a local note…" (flagged: "Add a local note (the agent won't see it)…"). Footer (11.5 sec): the local tag + "Stays in the hub. Never posted to GitHub." + the "Add note" button. `c` focuses it, ⌘↵ adds. The button is disabled when empty, solid when it has text, and secondary while the issue is flagged, because the view's one primary button is then the reply's send.

### Table

`#artboard-V3Table`.
- **Columns**: `#` 40, Title (flex, min 280), Local 200, Assignees 168, Status 132, Agent 240, Sub-issues 156, **Labels 200** (pills, then "+n"; shown by default). Gone: Linked PRs, the Priority / Size / Target date sort column, the "+" column and its picker (Labels was the only field left to pick). §6c's resize, move and sort stay for the columns that remain; a saved layout drops ids it no longer knows.
- **Width rules** on `T`: Labels drops under 1240, where Agent and Assignees also compact (88 and 48, as in §6d); Local compacts under 940; Sub-issues compacts under 800 and `#` drops under 680 (§6a).
- **Hierarchy stays as §6a has it**: the chevron slot, an 18 px indent per level, numbers on top-level rows only, the default folds, `→` / `←`, the blocked dot on the state glyph, the Sub-issues bar. Links are GitHub's and read-only. The tree is built from the issues that are in neither Needs you nor Archive; as with a filtered-out parent (§6a), a sub-issue whose parent isn't in the tree, or isn't in the scope at all, shows at the top level, and then says "sub-issue of #3" in 12 `muted` after its id. A parent's Sub-issues cell counts every sub-issue GitHub lists, shown or not.
- **Needs you rows** are ordinary 36 px rows **pinned above all others** under every sort, in the column's order, flat: no chevron and no indent, even when the issue has a parent or sub-issues (its Sub-issues cell still shows its totals). Each has the v2.5 border and pulse (Agent gone: none), and in the title cell after the id: the kind pill ("Question · 4m", "Permission · 2m", "Agent gone") the start of the question in 12 `muted`, truncating, and "3 options" (11 sec) after it when it has them. The last one's bottom rule is `input` instead of `border`. Their Status cell shows GitHub's Status.
- **Row actions**, 20×20 buttons at the end of the title cell on the hovered and the selected row: reply (`reply`), terminal, done on a question; reply, terminal and peek on a permission row; done on Agent gone. `r`, ↵ or a click opens the issue (the detail pane at ≥ 1100) with the reply box focused. The Table never draws a reply box.
- **Done rows** have the closed glyph, a `muted` title and "done today 11:40" in sec.
- **Archive** is the last row, in place of the "New issue" footer: h34, chevron 11, `archive` 13, "Archive", the count, and "done before today" at the right. Folded by default (the same saved choice as the Board). Unfolded: the local tag, then `muted` closed rows, flat, with "done 26 Nov", 10 at a time, then "Show N more".
- **Empty Project** now reads "No issues assigned to you" / "Issues assigned to you on GitHub show here within 5 minutes." with a secondary "Project on GitHub".

### Fetch: strip, banners, Settings

`#artboard-V3Sync`. Two facts only: when the board was last fetched, and when the next fetch is.
- **Cycle strip**: `[conn dot] Fetched 15:12 · next 3m`. No "waiting", no "errors". While a fetch runs: the spinner + "Fetching… · last 15:12". After a failed fetch: a `working` dot, "Fetch failed 15:17" in `working`, "· showing 15:12 · next 3m". The Board tab header says "Fetched 15:12 · next 15:17 (in 3m)", or "next 3m" under 1100.
- **Paused banner**: "GitHub fetch paused since 15:02" / "GitHub isn't answering. The board shows what it had at 15:02. Needs you and local notes still work." (or "GitHub budget is low; …").
- **Hub unreachable banner**: "Can't reach the hub" / "Showing the copy from 12:52. Replies, Done and notes are off until it answers. Go to terminal still works."
- **Settings**:
  - **Hub card**: its footer reads "`<repo>` · Project n · issues assigned to @me". "Change URL" stays.
  - **Fetch card** (was Sync): kicker "Fetch" + a pill: Healthy (`ansi2`), "Paused since 15:02" or "Last fetch failed" (`working`). The countdown reads "until the next fetch · 15:17"; paused, it shows "–:––" in `muted` and "waiting for GitHub · next try 15:22". Stats: **Last fetch** (time · duration), **Issues read** ("14 open"), **Changed** (issues whose details were read again). One line under them (11 sec): "The hub only reads: issues, comments and Status, every 5 minutes. It never writes to GitHub."
  - **Budget card**: unchanged; the spark's caption is "last 12 fetches".
  - **This pane**: "Fold Done by default" becomes "Fold Archive by default".

### Keys

| Key | Where | Does |
|---|---|---|
| ↵ / click | a selected Needs you card or row | Open the issue: the side detail pane in the Board tab and the Table (≥ 1100), in place in the panel |
| r | a selected Needs you card or row; the issue view | Open the issue with the reply box focused (question or permission); in the issue view, focus the box |
| t | the same | Go to the asker's terminal (`pane.focus`) |
| p | the same | Peek at that terminal (`terminal.peek`) |
| d | the same | Done, or Dismiss on Agent gone |
| 1–6 | the issue view or detail pane of a question with options, while the reply box isn't focused | Pick that option and send it |
| ⇧N | anywhere in the list, Board or Table | Select the first Needs you card |
| ↵ / Esc | in the reply box | Send (at a permission prompt: dismiss the prompt and send) / leave the box and keep the draft |
| c, ⌘↵ | issue view | Focus the local note composer / add the note |
| g | list, Board, Table, issue view | Open the issue on github.com (unchanged) |
| → / Space | a folded Archive header | Unfold (← folds) |

**Removed keys:** `n` (New issue), `s` / `a` / `l` / `p` / `z` / `i` as field pickers (`s` stays as "Start with agent" in the row menu; `p` is now Peek), `e` and `b` (edit title, edit body), `⇧G` (open the PR), and the digits inside the status picker (digits now pick an option, in the issue view only). Tooltips name the new keys.

### Motion

- **The pulse** is v2.5's, unchanged: a 1.5 px `blocked` border on an overlay, `.loop("opacity", { from: 1, to: 0.25, period: 1200 })`. It runs on Question, Permission and another-machine cards, panel rows and Table rows. Agent gone never pulses, the issue view's notice never pulses, and a selected card or row rests while it is selected (the overlay renders `opacity(0)`).
- **Needs you column** folding to and from 96 px, and Archive folding: `.transition("width", { duration: 180, easing: "ease-out" })`. Panel sections don't animate (§13).
- **A card entering or leaving Needs you** doesn't animate: it is there or not. The pulse replaces the live-update wash on the card that arrives; the wash still runs on its Status column's "n in Needs you" line.
- **Sending**: the §13 spinner (size 12, `muted`) in the send button or in the picked option; while a prompt is being dismissed, in the hint line.

### win98

The Needs you column is a white `input` well with the sunken edge. Cards are square with a 1 px `border`; a live card's border is `ansi1`. The Worker chip, the kind pill, the local tag and the timeline's option chips are square white wells with a 1 px `border`. In the issue view the notice is a white well with a 1 px `border`; its icons, head line and error hints use `ansi1`. Option buttons and the other buttons are raised bevels, and the solid one (a picked option included) has the extra `ring` outline. The reply box is a sunken field.

### What the pane needs from the hub

- Per issue: `status`, `status_changed_at` (or the time it entered Done), `closed_at`, the flag (`needs_you_at`, `needs_you_by`), the asker's terminal id and its machine, the number of open questions, the newest open question's first line and option count (for the compact card), and its links (parent, sub-issues, blocked by, blocks, relates to), each as an issue the hub holds or as a bare number.
- Per comment: `local`, `kind` (`note`, `question`, `answer`), the author (hub user or agent session), for a question its options (up to 6 strings), for an answer which question it answers, the picked option if any, and how (typed into which terminal, in the terminal, issue closed, dragged out).
- `GET /sync`: last fetch (time, duration, points, issues read, issues changed), next fetch, the paused flag with since and reason, whether the last fetch failed, the Project's URL.
- Events: `needs_you` and `note` (spec), so every copy and the Issues button update at once.

### Now obsolete

**Sections of this file:**
- §1 principle 3's Pending / Conflict / Error and principle 4's "retries".
- §2 the Issues button's old count (your Errors and lost Conflicts) and its tooltip.
- §3 "Sync state" (the glyphs and the badge), the P0–P2 and Size rows, linked PR state, the mention token.
- §6 the card contents and drop order that name priority, Size and the sync glyph; the "New issue" button in the Board tab header; "Done shows the newest 5"; the six key fields in the issue view.
- §6a the Linked PRs column, the `+` column and the column picker, the sync glyph in the title cell, the `L-n` id, the cell pickers on hover, the "New issue" footer, and those parts of the `tableView` contract (`prs`, `sync`, `pendingId`, `extra`). §6b's Priority, Size and Target date sort keys (the Sub-issues key stays). §6d's Linked PRs cell, PR open button and PR rules (the Local column, the Agent cell and the agent stack stay).
- §7 "the new-issue form is a dialog".
- §8 the board column's "+", the hub-born `L-<n>` rules, the Sync badge, the properties block's Type, Project fields other than Status, Milestone and Development's PRs (Relationships stays, read-only), "Show all fields", the ⋯ menu's "Add …" items, the v1 list's editing, "Add sub-issue", "Link" and linked PRs, the "via hub" and "pending" comment tags, the comment ⋯ menu, the Conflict and Error notices, the v2.1 event lines, the v2.2 Linked PRs rules, the Settings Sync card's Waiting and Errors, and "Fold Done by default".
- §9 Editors: all of it.
- §10 the field pickers, the row menu's Status, Assignees, Labels, Priority, "Open PR" and "Close issue" items, "Add milestone, parent, blocked by", New issue, "Delete own comment", and the toast for a failed write.
- §11 the keys listed under "Removed keys" above.
- §13 "Your own change" and "Pending glyph".
- §16 `sync_state`, pending and conflicted fields, failed changes, "via hub", the queue length and errors in `GET /sync`, assignable users, Project field metadata, the old Needs-you count.
- §17 questions 2 and 3 (answered here: Archive is the folded one; the badge counts Needs you cards).
- "Agent runs (v2.5)": the "Needs you first" toggle, and the pill's words "Needs you" on cards and rows (the kind pill replaces it; My agents rows and the Agents popup keep theirs).

**Artboards:** `#artboard-Editing`; the conflict and error views of `#artboard-Issue`; the `L-3` state of `#artboard-States`; the Needs you rows of `#artboard-V2Topbar`; the status and assignee pickers and the Linked PRs column of `#artboard-V2Table`, `#artboard-V2TableColumns` and `#artboard-V2TableDev`; the Sync card of `#artboard-V2Settings`; the editable properties of `#artboard-V2Issue` (its markdown half stays); the "Needs you first" toggle of `#artboard-V2AgentRuns`; `#artboard-V2SyncLog`, `#artboard-V2SyncLogIssue` and `#artboard-V2SyncLogRollback` (the sync-log branch stays unmerged). `#artboard-V2Panel` and `#artboard-V2BoardTab` are replaced by `#artboard-V3Board`.

### Open questions for the author

Decided by the author on 27 Nov: Needs you is first and folds when empty; a reply is one paragraph; links are read again, so the Table keeps its tree; at a permission prompt the reply box stays open with "Dismiss prompt & send"; cards, panel rows and Table rows are compact and the ask block lives only in the issue view; `hgs ask` takes options, drawn as buttons. Still open:

1. **"Needs you is the only drag target"** is read as: only flagged Needs you cards drag, and only out. Nothing drags into Needs you.
2. **Every fetched issue is assigned to you**, so the avatar on rows and cards, the Assignee filter and the Assignees column now say the same thing everywhere. They are kept for co-assignees; they could go.
3. **Labels is a default Table column**, since it is the one GitHub field left besides Status and the links.
4. **The parent stays where v2 drew it**: on wide rows' second line and in the issue view. Board cards never had one; they keep sub-issue progress only.
5. **A selected Needs you card rests its pulse** and takes the accent border, so the selection and the detail pane read as one thing. The designer's call.
6. **Options at a permission prompt keep their words** and get one "Dismiss prompt & send:" label before the row, instead of a longer label on every button.

## Per-repo hubs and GitHub usage (v4, 30 Nov)

One hub per GitHub repo, turned on per repo from the Herdr Spaces that are open. The pane follows the shown Space: its header names that Space's repo, and a Board tab belongs to its Space's repo. GitHub points are shown per repo and for the whole account, and a repo nobody uses goes to sleep. Design: canvas artboards `#artboard-V4ChooseRepos`, `#artboard-V4NewRepo`, `#artboard-V4Usage`, `#artboard-V4HubStates`, `#artboard-V4ProjectPicker` (graphite and paper; win98 for the dialog). There is no spec yet: this section is the design the spec starts from. Where it and an older section disagree, this one wins; "Now obsolete" at the end lists what goes.

### Words and tokens

| Element | Spec |
|---|---|
| Repo name | `owner/name`: the owner and the slash in sec regular, the name in the row's own weight. One `truncate()` on the whole. |
| Space chip | h16, px5, radius 4, 11, `hover` bg, `muted` text: a Space's name. Several chips on one repo mean those Spaces share its hub. win98: a square white well with a 1 px `border`. |
| State mark (in a 12 px box) | Live: 6 px `ansi2` dot. Asleep: `moon` 12, `muted`. Starting and Waking: the spinner 11, `muted`. Stopped: a 7 px square, 1.5 px `dim` outline, radius 2. Off: an 8 px ring, 1.5 px `dim`. Error: §3's "!" pill. |
| Words | "Asleep" for hibernating, with "wakes when you use Herdr"; "Waking now" as it wakes. "Turn on" and "off" for a repo. "hgs sync" for the feature. "points" for GitHub's rate-limit points. "fetch" for a cycle, as in v3. |
| Points note | `hover` bg, radius 8, padding 9/11, gap 9: `gauge` 14 `muted`, then text 12, line `"17px"`, `muted`, with "GitHub points" in `foreground` medium and the link in `accent`. The same block in the dialog and in the prompt. |
| Usage colours | Hubs: `accent`. Everything else: `muted` at 55 %. Left: the `input` track. Pause line: `working`. Keep marker: `foreground`. Past the marker: `working`. |
| Switch | §8's 28×16 switch. win98: a 13 px sunken check box with a black check. |

New icons in `docs/pane-icons/`: `moon` (asleep), `gauge` (points and pace), `power` (off). Already there: `key`, `unplug`, `circle-slash`, `pause-circle`, `board`, `issues`; `server` and the spinner come from `workspace-chrome`.

### Repos, Spaces and states

- **A Space's repo** is the GitHub `owner/name` of its folder's `origin` remote (`repoFromRemote`, which `startCandidates` already feeds). Spaces with the same repo share one hub, one store and one board. A folder with no GitHub remote is "not a GitHub repo". A Space whose `machine` isn't null is "on another machine".
- **A repo's answer** is one of: none yet (new), on, off, never. It is saved with the repo in the registry and holds for every Space of that repo.

| State | What the hub does | Where it rests |
|---|---|---|
| Off | No process. Its store is kept if it has one. | Pane, Settings |
| Starting | The process is up. First time: nothing to show until the first fetch. Otherwise the stored board is served while the first fetch runs. | Passes in seconds |
| Live | Fetches every 5 minutes (v3). | Pane, Settings |
| Asleep | The process runs and answers the pane and `hgs`, and makes no GitHub call. Needs you, notes and agent progress still work. | Pane, Settings |
| Waking | Something happened in the repo (below): it fetches at once, then every 5 minutes again. | Passes in seconds |
| Paused | v3's pause: the account has under 500 points left this hour. | Pane, Settings |
| Stopped | No Space has the repo open: no process, the store kept. | Settings only |
| Error | It can't read: no access, no `project` scope, `gh` not logged in, or the process didn't start. | Pane, Settings |

**What the pane does on its own:**
- On load, and whenever `spaces()` changes, it reads each Space's repo. For every repo that is on and has a Space open, it checks the registry and asks `hgs` to start the hub when it isn't running. When the last Space of a repo closes, `hgs` stops its hub; nothing is erased.
- The shown copy talks to the shown Space's hub (the registry gives its port and token). When the shown Space changes, the panel drops the old repo's list and shows the new one, from its stored board at once when that hub runs.
- **Stopped never rests in the pane.** The pane always belongs to an open Space, so a stopped repo is started the moment its Space shows: the strip says "Starting · showing Fri 18:02" over the stored board.

**What keeps a hub awake** (decided 30 Nov): **changes, not state.** A Space that just sits on screen, or a terminal that just has focus, keeps nothing awake. These count, for repo X:
- the shown Space changed to one of X's Spaces;
- focus moved to a pane or a terminal in one of X's Spaces (this stands in for typing there: Herdr gives mods no keystroke feed);
- X's pane was used: a click, a key or a scroll in its panel, Board tab or Settings;
- an agent is working in one of X's Spaces (`agents()` reports it as working);
- any `hgs` command for X, from you or from an agent (`hgs ask`, `hgs start`, a progress step).

**Nothing is sent per click or key**, so it costs next to nothing:
- On its existing 60 s timer the pane reads `focused()`, `spaces()` and `agents()` and compares them with what it saw at the last check. The pane's own handlers set one "used" flag, which the check reads and clears. For each repo where something counted, it sends that repo's hub one small "still here", at most once every 5 minutes per repo.
- The check also runs at once when the shown Space changes, when the pane loads (opening Herdr is using it), and when the pane is used while its hub is asleep, so a repo wakes the moment you come back to it.
- `hgs` commands touch the hub on their own.
- The pane's other reads (the event stream, Settings reading every hub's numbers) are status reads and never wake a hub, or Settings would wake them all.

**When a hub sleeps:**
- **Herdr open**: after "Sleep after" (30 minutes by default) with no "still here" and no `hgs` command. A Herdr left untouched overnight lets its repos sleep, the shown one included.
- **Herdr closed**: hubs keep running, because agents can still be working and calling `hgs`. A hub then sleeps after 10 minutes without an `hgs` command; this is fixed, not a setting. Any `hgs` command wakes it, and opening Herdr wakes the shown Space's repo.
- The process itself still stops only when no Space has the repo open, and nothing is erased.
- **Asleep rests in the pane**: the shown Space's repo can sleep too. Its strip then says "Asleep since 03:10 · wakes when you use Herdr", and the first thing that counts turns it to "Waking now".

### First run: Choose repos

`#artboard-V4ChooseRepos`. A modal dialog: `openOverlay({ mod, props: { dialog: "repos" }, kind: "dialog", modal: true, width: 600 })`.

- **When**: once, the first time the mod loads and finds no registry, if at least one open Space is a GitHub repo on this Mac. With none, nothing opens; the first GitHub Space later gets the New repo prompt.
- **Frame**: §5's dialog: header 48 ("Choose repos to sync" 15 semibold, line `"21px"`, then "from your open Spaces" 12 sec), body padding 16/18 with gap 12, footer 56. The height follows the content up to 720; the repo list scrolls after 5 rows.
- **Lead**: 12.5, line `"18px"`, `muted`: what hgs sync shows, how many repos it found in how many Spaces with "switch on the ones you want", and "Spaces in the same repo share one board."
- **Repo list**: one box, 1 px `border`, radius 8, on `background`; rows split by 1 px `border` lines. A row is padding 9/12, gap 12, 61 px with two lines:
  - the **switch**;
  - line 1 (h20): the repo name 13 medium, then one Space chip per Space in that repo;
  - line 2 (min_h 20, 12 `muted`, `board` 12): the Project. **One linked**: "Status columns from **`<name>`**" (the name in `foreground` medium) and its number in mono 11 sec. **Two to four**: "2 Projects:" and one button per Project (h20, px7, radius 5, 1 px `input`, 11.5 medium, its number 1–4 in mono 11 sec; picked: `solid` bg with `check` 10), then "or pick later in the pane". **Five or more**: "5 Projects: pick in the pane". **None**: "No Project: the board shows Open, Done and Archive";
  - the **estimate**, a right-aligned column w88: "≈ 60–120" in mono 12 over "points an hour" 10.5 sec; a repo that was synced before shows its measured number over "measured, an hour"; a row that is off shows the figure in `muted` over "if turned on" (its name stays `foreground`: off is a choice, not a disabled row).
- **Looking up**: the dialog opens at once with the repos found from the git remotes (local, free). It then asks GitHub once per repo whether the login can read it and which Projects are linked, about 1 point per repo. Until a row answers: its switch is disabled, line 2 is the spinner 11 + "Asking GitHub about this repo…", the estimate is "…". When it is done, the footer hint says what it cost ("The lookup used 5 points.").
- **Defaults** (decided 30 Nov): every repo starts **off**. The lookup still runs first, so each row shows its Project and its cost before anything is switched on, and nothing is spent on syncing until a switch is flipped.
- **A repo the login can't read** stays in the list: switch disabled at 40 %, line 2 in `blocked` with `key` 12: "@`<login>` can't read this repo on GitHub. Ask its owner for access."; the estimate is "–".
- **Spaces that can't sync**: a kicker (11.5 medium sec), then one line each (min_h 22, 12 `muted`): the Space chip + "isn't a GitHub repo: `<folder>` has no GitHub remote", or "runs on another machine (`<machine>`), so this Mac can't read its folder".
- **Points note** (the block above): "Each repo that is on reads your assigned issues from GitHub every 5 minutes. That spends GitHub points: about 60–120 an hour per repo, out of the 5,000 an hour your account gets. A repo nobody uses for 30 minutes goes to sleep and spends nothing. See what is used in Settings › GitHub usage". The link closes the dialog as "Not now" would and opens Settings on the GitHub usage tab.
- **Total**: one line (12 `muted`; the figure in mono 15 semibold `foreground`): "No repos on · 0 points an hour" with "0 % of your 5,000 an hour" at the right as it opens; after two switches, "2 repos on · ≈ 180–240 points an hour" and "4–5 % of your 5,000 an hour". Under it a bar h6, radius 3, on the `input` track, drawn against 5,000: the low end in `accent`, the rest up to the high end in `alpha(accent, 45%)`. It starts empty and follows the switches.
- **Estimate**: 12 fetches an hour at 5–10 points (10 measured on the sandbox; v3's "1 to 3 points" was too low). A repo with history shows its own average × 12.
- **Footer**: a two-line hint (11.5 sec, line `"15px"`): "Change this any time in Settings." and "The lookup used 5 points."; then the buttons. **With no repo on**: one button, "Skip for now" (secondary, h32), which ↵ and Esc also press. **With one or more on**: "Not now" (plain, h32) and "Turn on 2 repos" (primary, h32; "Turn on 1 repo"), with ↵ on the primary and Esc on "Not now". The button is secondary while it skips and solid once there is something to turn on, so the change itself says a choice was made.
- **The login lacks the `project` scope**: a `blocked` banner above the list (§3 banner): "Your GitHub login is missing the project scope" / "hgs sync needs it to read each issue's Status. Repos you turn on wait in Error until it is added." + "Add the scope" (secondary h24, `square-terminal` 12), which runs `run("terminal.open", { argv: ["gh", "auth", "refresh", "-s", "project"], place: "down" })`. The list re-reads when the terminal ends.

**Actions:**
- **Turn on n repos**: saves "on" for the repos switched on and "off" for the others, saves any Project picked in a row, starts a hub per repo switched on, closes. Each Space's pane goes to Starting.
- **Skip for now**, and **Not now** (also Esc): saves "off" for every listed repo and closes. Each Space's pane shows Off with its own "Turn on". The dialog doesn't come back; Settings › GitHub usage has the same switches.
- A switch only changes the row and the total. A Project button picks that Project for the row; a second click unpicks it.

### New repo in a Space

`#artboard-V4NewRepo`. A Space opens in a repo that has no answer yet. **The pane asks in place, and a toast points to it. It is not a modal**, for three reasons:
- A new Space is the start of other work. A dialog would take the keyboard just as you start typing in the new terminal: the next ↵ could turn syncing on by accident, or the dialog would eat the keys.
- Waiting costs nothing: off spends no points, and the pane of a repo that isn't synced has nothing else to show, so the question fills it and stays until it is answered.
- `notify()` has one click action and no buttons, so the toast can't carry the three answers; it carries the way to them.

**The prompt** is the pane's body (the §8 empty-state block, 28 px side padding, gap 10), under a header that reads "`<owner/name>` · not synced" with the gear and no Board button:
- `issues` 22 `dim`; "Turn on hgs sync for `<owner/name>`?" 13 semibold; "This Space is in a repo that isn't synced yet. Turn it on to see the issues assigned to you, here and in a Board tab." 12, line `"17px"`, `muted`.
- A facts box (1 px `border`, radius 8, padding 4/10; rows min_h 26 with a w56 `muted` 12 label and a 12.5 value): **Spaces** (chips) and **Project** ("`<name>`", "2 linked, you pick after the first fetch", or "none: Open, Done and Archive"). While GitHub is being asked, the Project row is the spinner + "asking GitHub…".
- The points note, shortened: "Syncing reads GitHub every 5 minutes and spends GitHub points: about 60–120 an hour, of the 5,000 an hour your account gets. See usage in Settings".
- Buttons: "Turn on" (primary h32, with a ↵ hint) and "Not now" (secondary h32) in a row with gap 8; under them "Never for this repo" (plain h24).

**The toast**, only when the Issues panel is hidden as the Space opens, once per repo per Herdr session: `notify({ title: "<owner/name> isn't synced", body: "Click to choose. hgs sync reads GitHub every 5 minutes and spends GitHub points.", level: "info", action: { name: "herdr-gh-sync.open", args: { prompt: repo } } })`. A click shows the Issues panel (`layout.select` + `layout.show`) on the prompt. The Issues button carries a 6 px `accent` dot until the repo has an answer.

**Actions:**
- **Turn on** (↵ while the pane has focus): saves "on", starts the hub; the pane goes to Starting.
- **Not now** (Esc while the pane has focus): saves "off". The pane shows Off; no toast again this session. The next new Space in this repo asks again.
- **Never for this repo**: saves "never". The pane shows the Never state; nothing asks again. The switch in Settings › GitHub usage undoes it.
- The pane never takes focus on its own, so no key reaches the prompt by accident.

**Off** (after "Not now", or turned off in Settings): header "`<owner/name>` · off"; `power` 22 `dim`; "hgs sync is off for this repo"; "Turn it on to see the issues assigned to you. It reads GitHub every 5 minutes: about 60–120 points an hour, of your 5,000."; one secondary h32 "Turn on". **Never**: the same head; "You chose never to be asked about `<owner/name>`. It can be turned on in Settings › GitHub usage."; one plain "Open Settings".

### Hub states in the pane

`#artboard-V4HubStates`. The header names the repo; the 28 px strip says what its hub is doing; banners are for trouble only.

- **Panel header**: the repo name as the title (the name 13 semibold, the owner in sec), then "· 14 open". While not synced the subtitle is "· not synced", "· off" or "· error" and the Board button is hidden. In a Space with no repo the title is "Issues".
- **Board tab header**, row 1: the repo name 15 semibold (owner in sec), then "`<Project name>` · 14 open" 12 sec ("No Project · 9 open"; "no Project yet · 9 open" while the picker waits), the Table | Board switch, the summary, and "Project on GitHub" ("Issues on GitHub" with no Project).

| State | Strip in the panel (11 px) | Board tab summary (11.5 px) | Body |
|---|---|---|---|
| Starting, nothing stored | spinner + "Starting · first fetch from GitHub…" | none: the tab can't exist yet | §13's skeleton rows |
| Starting, stored board (Stopped, reopened) | spinner + "Starting · showing Fri 18:02" | the same | the stored board |
| Live | v3: `ansi2` dot + "Fetched 15:32 · next 1m" | v3 | the board |
| Asleep | `moon` 11 `muted` + "Asleep since 15:14" in `muted` + "· wakes when you use Herdr" | "Asleep since 15:14 · showing 15:12 · wakes when you use Herdr"; under 1100: "Asleep since 15:14" | the board as it was at the last fetch, not dimmed |
| Waking | spinner + "Waking now · fetching… · last 15:12" | the same | the board |
| Paused | `working` dot + "Paused until 16:00" in `working` + "· showing 15:42" | the same | the paused banner, then the board |
| Error, stored board | `blocked` dot + "Can't fetch since 15:17" in `blocked` + "· showing 15:12" | the same | the error banner, then the board |
| Error, nothing stored | none | none | the centered error state |
| Off, new, not a repo, another machine | none | "off" as the subtitle, and the centered state, when a repo is turned off while its tab is open | the centered state |

- **Asleep is quiet**: no colour, no banner, no dimming. It rests for as long as nothing happens in the repo: after a night untouched the strip reads "Asleep since 03:10 · wakes when you use Herdr". To fit 368 px the panel's strip leaves the last fetch to its tooltip ("last fetch 03:08"); the Board tab shows it as "showing 03:08". The first thing that counts turns the strip to "Waking now".
- **Paused banner** (v3's, with numbers): "GitHub points are low: hubs paused until 16:00" / "@`<login>` has 480 of 5,000 left this hour. The board shows what it had at 15:42. Needs you and local notes still work." + the link "GitHub usage", which opens that Settings tab.
- **Errors.** With a stored board: a `blocked` banner (§3) over it with one button. With nothing stored: the centered state (icon 22 in `blocked`, heading, text, buttons h32). The pane tries again every 30 s on a data timer, and at once on "Try again".

| Cause | Icon | Heading | Text | Buttons |
|---|---|---|---|---|
| The login can't read the repo | `key` | "Can't read `<owner/name>`" | "GitHub says @`<login>` has no access to this repo. Ask its owner for access, or check which account gh uses." | Try again · `gh auth status` (plain, opens a terminal) |
| No `project` scope | `key` | "The GitHub login lacks the project scope" | "The hub needs it to read each issue's Status. The board shows the copy from 15:12 until it is added." | Add the scope (terminal: `gh auth refresh -s project`) |
| `gh` isn't logged in | `key` | "Not logged in to GitHub" | "The hub reads GitHub with your gh login." | `gh auth login` (terminal) |
| The process didn't start | `unplug` | "The hub for this repo didn't start" | hgs's own message, e.g. "port 7423 is already in use", then "Nothing was erased." | Try again · See the log |
| The process died (v3's "Can't reach the hub") | `unplug` | v3's banner | v3's text | none: the pane asks `hgs` to start it again after 3 failed reconnects |

- **Not a GitHub repo**: title "Issues"; `circle-slash` 22 `dim`; "This Space isn't a GitHub repo"; "hgs sync follows the Space's folder, and `<folder>` has no GitHub remote. There are no issues to show here." No button.
- **Another machine**: title "Issues"; `server` 22 `dim`; "This Space runs on `<machine>`"; "hgs sync reads Spaces on this Mac only. Open the repo in a Space here to see its issues." No button.

**Issues button** (§2). It follows the shown Space. A count always wins over a mark; marks sit where the dots did.

| State of the shown Space's repo | After the label | Tooltip |
|---|---|---|
| Live | the Needs you count, or nothing (v3) | v3 |
| Starting, Waking | the spinner 11 `muted` | "Issues · starting `<repo>`" / "Issues · `<repo>` is waking now" |
| Asleep | `moon` 11 `dim` | "Issues · `<repo>` is asleep since 15:14 · wakes when you use Herdr" |
| Paused | 6 px `working` dot (v3) | "Issues · hubs paused until 16:00 · 480 points left this hour" |
| Error | 6 px `blocked` dot | "Issues · can't read `<repo>` as @`<login>`" (the error's heading) |
| New, no answer yet | 6 px `accent` dot | "Issues · `<repo>` isn't synced yet · click to choose" |
| Off, Never | nothing; the icon and label in `dim` | "Issues · hgs sync is off for `<repo>`" |
| Not a GitHub repo, another machine | nothing; the icon and label in `dim` | "Issues · this Space isn't a GitHub repo" / "Issues · this Space runs on `<machine>`" |
| Needs you in another repo | "+1" (10.5 semibold `blocked`, no fill), after the count when there is one | "Issues · nothing waiting here · 1 question in `<repo>` (Space `<name>`)" |

**Needs you in another repo.** The count stays the shown repo's, so it matches the panel. A question from another repo's agent also posts a toast: `notify({ title: "<session> asks in <owner/name>", body: <first line>, level: "warning", action: { name: "herdr-gh-sync.open", args: { repo, issue } } })`, which switches to a Space of that repo and opens the issue. For this the Issues button listens to every running hub, not only the shown one.

### Settings: tabs, and GitHub usage

`#artboard-V4Usage`. Settings gets a segmented row under its header (padding 10 12 0; three equal segments h26, 12, 1 px `input`, radius 6; the selected one `hover` bg + `foreground` medium): **GitHub usage**, **This repo**, **This pane**. It opens on the tab used last, on GitHub usage the first time, and every "See usage in Settings" link opens GitHub usage. Cards keep v2's shape (padding 12/14, radius 10, 1 px `border`, gap 10).

**1. GitHub points this hour** (the whole account):
- Kicker "GitHub points this hour" with "@`<login>`" (11 sec) at the right.
- The figure: points left, mono 26 semibold, line `"30px"`; beside it two lines (12, line `"16px"`, `muted`): "left of 5,000" and "resets 16:00, in 24 min".
- **The hour bar**: h8, radius 4, `input` track, 0 to 5,000. First the hubs' points this hour in `accent`, then everything else in `muted` at 55 %; the track is what is left. A 1×14 `working` tick at 90 %, where hubs pause.
- Legend (11 `muted`, an 8 px swatch of radius 2, the value in mono 11 medium `foreground`, gap 10): "Hubs 144 · Everything else 1,528 · Left 3,328".
- A 1 px `border` rule, then **the pace**: "Pace" 12 medium, and at the right the pace now in mono 13 medium + "points an hour now" (12 `muted`).
- **The pace bar**: the same bar and scale, read as points an hour: the hubs' pace in `accent`, then everything else's. A 2×16 `foreground` marker at the pace you can keep. Under the bar (h16, 11 `muted`, the number in mono medium `foreground`): "keep under 5,000 an hour", right-aligned when the marker is at the end, else starting at the marker.
- **The sentence** (12, line `"17px"`): quiet case, `check` 12 in `ansi2` + `foreground` text: "At this pace you reach 16:00 with about 2,700 points left."
- A footnote (11, line `"16px"`, `muted`): "Hubs pause at the tick, when 500 are left, so they never take your last points. Everything else is whatever uses @`<login>`'s GitHub login besides the hubs: agents' gh commands and other tools."

**The numbers:**
- `limit`, `used`, `remaining` and `resetAt` are the newest `rateLimit` reading of any hub (each fetch takes one). The hour began at `resetAt` minus 60 minutes.
- **Hubs** = the points of every hub's fetches since the hour began (each hub counts its own). **Everything else** = `used` − hubs, never under 0. **Left** = `remaining`.
- **Pace now** = the growth of `used` over the last 15 minutes × 4 (with under 15 minutes of readings in this hour: `used` ÷ the hours since it began). The hubs' part is each awake hub's average fetch × 12.
- **Keep under** = (`remaining` − 500) ÷ the hours to `resetAt`, never above 5,000 (GitHub's own limit an hour) and never under 0.
- **Landing** = `remaining` − pace × the hours to `resetAt`, rounded to 100.
- **Too fast** (pace above keep): the part of the fill past the marker is `working`, the pace figure is `working`, and the sentence is `gauge` 12 + `working` text: "Too fast. At this pace hubs pause at 15:46 and your login runs out at 15:56, before the reset at 16:00." (the second half only when it runs out before the reset). The footnote then says the hubs' share: "Hubs are 216 of the 2,900. The rest is other tools on your login."
- **Paused**: the figure in `working`, a pill "Hubs paused until 16:00" (`working`, v2's pill) in the kicker, no pace rows, and `pause-circle` 12 + "Hubs stopped reading at 15:46 to leave you the last 500 points. They read again at 16:00."
- **No reading** (every hub asleep or stopped, so nothing has asked GitHub): no figure and no bars. `moon` 12 `muted` + "No fresh reading: every hub is asleep, so nothing has asked GitHub since 14:40. Then it was 3,912 left of 5,000." and "Open a synced repo's pane to wake its hub and read again." Opening Settings is using the pane, which wakes the shown Space's repo, so this shows only from a Space whose repo isn't synced.

**2. Repos** (one row per repo that was ever on, or is in an open Space):
- Kicker "Repos" with "4 on · 2 awake" (11 sec). A column header (h18, 10.5 sec): "points", then right-aligned cells: **this hour** w56, **today** w44, **a fetch** w44.
- **A row** is padding 8 0 with a `border_t`, three lines, about 74 px:
  - line 1 (h20): the state mark, the repo name 13 medium (truncates), the tag "this Space" (the local tag's shape) on the shown Space's repo, a spacer, the switch;
  - line 2 (min_h 16, indent 20, 11.5 `muted`): the state in words (below);
  - line 3 (h16, indent 20): a share bar (h4, radius 2, `input` track, `accent` fill = this hour ÷ the largest this hour of any repo), then the three cells in mono 11.5; 0 and "–" in `dim`.
- A totals row (h28, `border_t`): "All hubs" and the two sums in mono 11.5 semibold.
- **Order**: the shown Space's repo, then repos that are on by points this hour, then Stopped, then Off.

| State | Line 2 |
|---|---|
| Live | When it will sleep, or why it won't yet: "Fetched 15:32 · sleeps at 16:06 if left alone", or "Fetched 15:32 · awake: an agent is working" |
| Asleep | "Asleep since 15:14 · last fetch 15:12"; after Herdr was closed: "Asleep since 02:10 · slept while Herdr was closed" |
| Starting / Waking | "Starting · first fetch from GitHub…" / "Waking now · fetching… · last 15:12" |
| Paused | "Paused until 16:00 · last fetch 15:42" |
| Stopped | "Stopped · no Space open · last fetch Fri 18:02" |
| Error | the error's heading in `blocked`; for the `project` scope a second line with "Add the scope" (secondary h24) |
| Off | "Off · Space `<name>` is open", "Off · last fetch 12 Nov", or "Off · never asks · last fetch 12 Nov" |

- **The switch.** On → off: the hub stops now and its store is kept; the row goes Off and that repo's panes show Off. Off → on: the hub starts (Starting); it also clears "never". A repo with no Space open can be on: it stays Stopped until a Space opens.
- **Sleep after** (h28): the label, then a segmented control (h22, px6, 11.5): 10 min · 20 min · 30 min · 1 h · Never; 30 min by default; one setting for every repo. Under it two lines (11, line `"16px"`, `muted`): "A repo sleeps (stops reading GitHub) after 30 minutes in which nothing happened in it: you didn't switch to it or use it in Herdr, no agent worked in it and no hgs command ran. A Space just left on screen doesn't count. Using Herdr there wakes it, and it fetches at once." and "While Herdr is closed, hubs keep running for your agents and sleep after 10 minutes without an hgs command." The 10 minutes are fixed: one line, no control of its own.
- A last line in sec: "Not listed: notes (not a GitHub repo), vps-infra (on vps)."

**3. Hubs today** (hubs only: the part the hubs know exactly):
- Kicker "Hubs today" with "since 00:00". The figure: the hubs' points since local midnight, mono 26; beside it "points so far" and "about 2,500 by midnight".
- **The chart**: 24 bars for the 24 hours, gap 3, 44 px = the day's largest hour. Past hours in `muted` at 55 %; an hour with nothing is a 2 px `input` stub; the current hour is `accent`; the hours to come are outlined (1 px `input`, no fill) at the forecast. Under it "00 06 12 18 24" in mono 10.5 sec.
- **Forecast** = today's points ÷ the hours since midnight × the hours left, added to today's points and rounded to 100.
- Caption (11, line `"16px"`, `muted`): "By hour. The peak was 13:00 with 318 points, 6 % of that hour's 5,000. Outlined bars are the forecast at today's average, 105 an hour. GitHub has no daily limit: the limit is 5,000 every hour." There is no daily meter anywhere, because there is no daily limit.

**This repo** tab: v2's Hub card for the shown Space's repo (the tile and pill take the state: `ansi2` Live, `muted` Asleep with the `moon`, `working` Paused, `blocked` Error; the address is `127.0.0.1` and the hub's own port; Latency, Connected, Last event), with three rows under the stats (min_h 26, a w56 `muted` 12 label): **Spaces** (chips), **Project** (`board` 12, the name, its number in mono 11 sec, and a plain "Change"), **Issues** ("assigned to @`<login>`"). Then v3's Fetch card (while it wakes: "–:––" in `muted` and "waking now · fetching…"), and the GitHub login (the avatar, the login, "from gh · scopes repo, project"). "Change URL" is gone. **This pane** tab: "Start with agent" and the pane's own options, unchanged.

Nothing in Settings starts a fetch. Reading the numbers is a status read: the tab re-reads every running hub once a minute while it is shown, and wakes none.

### Project picker

`#artboard-V4ProjectPicker`. Which Project gives a board its Status columns.

- **One Project linked**: it is used; nothing is asked.
- **None**: the board has Needs you, **Open** (every open issue; an 8 px `ansi2` dot; newest first), **Done** (closed today) and **Archive**. Nothing is asked. The Board tab's button is "Issues on GitHub". A Project linked later is found at the next fetch: one is used, two or more show the picker.
- **Two or more, and no saved choice**: the picker shows right after the first fetch. Until a pick the board works as Open, Done and Archive.

**The picker card**, above the list in the panel (margin 8 8 0, padding 10, radius 8, gap 8, `alpha(accent, 10%)` bg, `alpha(accent, 35%)` border: a question, not a problem):
- Head: `board` 13 `accent` + "`<owner/name>` has 2 Projects" 12 semibold.
- Text (12, line `"17px"`, `muted`): "Pick the one whose Status gives this board its columns. You are asked once; change it later in Settings › This repo."
- One button per Project, most of your issues first (min_h 44, padding 7/10, radius 6, 1 px `input`, `background` bg): its number 1–9 in mono 11 sec; line 1: the name 13 medium, "#4" in mono 11 sec, and at the right "8 of your 9 issues" 11 `muted`; line 2: its Status options, each a 6 px dot in its own colour (§3) + the name, 11 `muted`, wrapping. Under the cursor or the key selection: an `accent` border. While the pick is saved: `solid` bg and the spinner in place of the number.
- A plain button: "Use no Project: Open, Done and Archive".
- More than four Projects: the buttons scroll inside the card after four.
- **Board tab**: the same card as one strip between the header and the columns (margin 0 12 10): the head, the text and "Use no Project" in a w268 block at the left, the Project buttons side by side after it.

**Actions:**
- **A pick** (click, its digit, or ↑↓ then ↵ with the pane focused) saves the Project with the repo, so every Space of that repo gets it. The card goes, the hub reads Status from that Project at once (one fetch), and the sections become its Status options.
- **Use no Project** saves "none": the card goes and the board stays Open, Done and Archive.
- **Change later**: Settings › This repo › Project › "Change" opens a popup, 300 wide (the filter menus' frame): a header h30 "Project for `<owner/name>`" 12 semibold; rows min_h 44 with a 14 px check column, the name 13 medium over "#4 · 8 of your 9 issues" 11.5 `muted`; a separator; "No Project" over "Open, Done and Archive". A pick re-reads Status at once.
- **The saved Project is unlinked or deleted**: the card comes back once, its first line "The Project this board used is gone".
- **In the first-run dialog** a repo with two to four Projects shows them as buttons in its row; a pick there is the same saved choice.

### Keys

| Key | Where | Does |
|---|---|---|
| ↵ / Esc | the Choose repos dialog | The button at the right ("Skip for now", or "Turn on n repos") / skip |
| ↑ ↓, Space | the dialog's list | Move the row cursor / flip that row's switch |
| 1–4 | a dialog row with Project buttons | Pick that Project for the row |
| ↵ / Esc | the New repo prompt, pane focused | Turn on / Not now |
| ↵ | the Off state, pane focused | Turn on |
| 1–9, or ↑ ↓ then ↵ | the Project picker card, pane focused | Pick that Project |
| ⌘, | anywhere in the pane | Settings, on the tab used last |
| ← → | Settings, on the tab row | Previous or next tab |

Digits pick a Project only in the list or the Board, and an ask option only in the issue view (v3), so they never collide.

### Motion

- **Asleep doesn't move**: no pulse, no fade. Starting and Waking use §13's spinner; a first Starting uses §13's skeleton rows.
- **Bars** (hour, pace, share, total): `.transition("width", { duration: 240, easing: "ease-out" })`; the chart's bars `.transition("height", 240)`.
- **The picker card and the banners** (paused, error, missing scope) come and go with §13's banner height transition (180 ms).
- **Data timers**: the 60 s tick re-renders "sleeps at", "in 24 min" and the pace, and runs the "still here" check; Settings › GitHub usage re-reads every running hub once a minute while shown; an Error retries every 30 s.

### win98

The dialog is the kit's window with a navy title bar and no subtitle; the repo list and the points note are white `input` wells with the sunken edge; switches are 13 px check boxes; Space chips and the Project buttons are square (chips as white wells with a 1 px `border`, buttons as raised bevels); "Turn on" is the default button with the extra `ring` outline; the high end of the total bar is a 1 px dither of `accent` on white. In the pane: `moon`, the Stopped square and the Off ring are `muted`; error text and marks use `ansi1`; the usage bars are sunken white wells with a navy fill, "everything else" in `border` grey, the tick and the too-fast part in `ansi3`; the picker card is a white well with a 1 px `border`, its head in `accent`.

### What the pane needs from the hub and hgs

- **The registry**, one file the pane reads with `readTextFile` and `hgs` writes: per repo its answer (on, off, never), its port and token, whether its process runs, the saved Project (or none), and `sleepAfterMin` (30 by default) once for all.
- **`hgs` commands** (names are the plan's to settle): scan a list of folders (repo, whether the login can read it, the linked Projects with number, name and Status options, and the points the lookup cost); set a repo's answer; start and stop a hub; set a repo's Project; set `sleepAfterMin`. `hgs` picks the hub from the git remote of the folder it runs in.
- **Per hub, `GET /sync` adds**: `state` (starting, live, asleep, waking, paused, error) with its `since`, and for an error its cause (`no_access`, `no_project_scope`, `not_logged_in`) and message; `lastActionAt` and `sleepsAt`; `account`: the newest `rateLimit` reading (`limit`, `used`, `remaining`, `resetAt`, and when it was taken); `points`: this hour, today, by hour today (24 numbers), the average of the last 12 fetches; the linked Projects, each with its Status options and how many held issues are in it.
- **A "still here" message** from the pane (`POST /activity`, or a line on `/events`), at most once every 5 minutes per repo: the only pane request that keeps a hub awake. Every `hgs` command counts by itself. The hub sleeps after `sleepAfterMin` without either while a pane is connected (Herdr open), and after 10 minutes without an `hgs` command when none is (Herdr closed).
- **Events**: `hub.state` on every change of state; v3's `needs_you` from every running hub.
- **The install script** sets up everything once (the tools, the `gh` login with the `project` scope, `hgs` on PATH, the mods and the layout) and no longer writes one repo's hub config: repos are turned on from the pane.

### Now obsolete

**Sections of this file:**
- §8 "Pane header": the title is the repo, not the Project's short name.
- §8 "Settings view (v2)": the single scroll (now three tabs), the Hub card's "Change URL", the GitHub budget card with its spark (the hour card replaces it), and the Token card's "hgs login" (each hub's token comes from the registry; the card shows the GitHub login).
- §8 "Empty and error states": "Not signed in to the hub" and "token refused". A repo is new, off or in Error instead.
- §13's poll of `config.json` while not signed in: the pane reads the registry.
- §8's and v3's shared keys by hub URL (`herdr-gh-sync.filters/<hub-url>/<user>`, `archiveFold/<hubUrl>/<me>`): they are keyed by `owner/name`, since a hub's port can change.
- v3 "Fetch: strip, banners, Settings": the paused banner's "GitHub budget is low; …" text, "Change URL stays", and "Budget card: unchanged".
- "Later (decided 19 Nov)", first item: it is this section.

**Artboards:** the Budget card and "Change URL" of `#artboard-V2Settings` and `#artboard-V3Sync`; the "no token" and "token refused" states of `#artboard-States`.

### Open questions for the author

Decided before this design: one hub process per repo, with its own port, store and token, listed in a registry; Spaces of one repo share its hub; the pane follows the shown Space; the hub never writes to GitHub; a hub stops only when no Space has its repo open, and nothing is erased; one linked Project is used, several are asked once, none means Open, Done and Archive.

Decided by the author on 30 Nov:
- **What keeps a hub awake**: changes, not state. Switching to one of the repo's Spaces, moving focus to its terminals (the stand-in for typing), using its pane, an agent working in it, and any `hgs` command. It is checked once a minute against the last check, with one "still here" per repo at most every 5 minutes, never per click or key. A Space that just sits on screen keeps nothing awake, so a Herdr left untouched overnight lets its repos sleep, and Asleep rests in the pane with "wakes when you use Herdr".
- **When Herdr quits, hubs keep running.** A hub then sleeps after 10 minutes without an `hgs` command. "Sleep after" applies while Herdr is open and defaults to 30 minutes.
- **Choose repos starts with every repo off.** The lookup still runs first and says what it cost. The one button is "Skip for now" until something is on.
- **"+1" for questions in other repos** stays, with its toast.
- **The New repo prompt** stays a card in the pane plus a toast.
- **Kept as designed**: a missing `project` scope is an Error with a one-button fix; off keeps the data; Spaces on another machine wait for later; one "Sleep after" for every repo; three Settings tabs; no "Change URL"; the pace is the last 15 minutes.

Still open:
1. **Today's forecast** carries today's average rate to midnight. It could be a range instead: from "everything sleeps now" to "everything stays awake".
2. **No "delete this repo's data"** exists anywhere; off keeps it.

## Later (decided 19 Nov)

- **Now designed: see "Per-repo hubs and GitHub usage (v4, 30 Nov)".** The note as it was decided on 19 Nov: **One board per Space, for several projects at once.** Each Space shows the issues of its own project. Because one hub syncs one Project (spec non-goal), this means one hub per project and a Space → hub map in `config.json` (for example by the Space folder's git remote), with the pane switching hubs as the focused Space changes. The v2 Board tab is already one per Space, so it carries over.
