# Table: local changes, PR state, open in browser, agents in an issue (design)

23 Nov 2026. Status: **waiting for the author's approval.** It builds on the Table view (pane-design.md §6a), table columns (`2026-11-20-table-columns-design.md`) and agent runs (`2026-11-20-agent-runs-design.md`), all on `pane-mod`.

Visual design: canvas artboard `#artboard-V2TableDev` (https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU), "v2.6 · Table: local changes, PR state, open in browser, agents in an issue". The author has seen it and said it looks very good. Where this spec and the artboard disagree, this spec wins and the artboard gets fixed.

## Intent
The author runs several issues at once, each on its own branch and worktree, often with agents working in them. From the Board tab's Table they want to see, per issue and without opening anything:
- **what is sitting on this Mac**: uncommitted changes first, then commits ahead of and behind the base branch. This is the most important part. Branch names start with the issue number, so the match is easy;
- **the linked PR and where it stands**: state, review, checks;
- **which agents are running in the issue** and whether one needs them, with a way to jump to that exact terminal;
- and a visible button to **open the issue or the PR in the browser**.

## Decided by the author (23 Nov)
1. **Local changes are counts only**: files changed, lines added and removed, ahead and behind. No file list and no diff viewer.
2. **PR state includes review and checks**: the state word, the review result, **how many reviews since the last commit**, and **how many checks failed**.
3. **Browser**: the macOS default browser. The open buttons show on hover.
4. **Local means this Mac only.**
5. **Fetch**: the pane fetches the base branch every few minutes, so "behind" stays current.
6. **Panel rows and board cards** get the collapsed agent stack too.
7. **Agents**: show how many and which agents run in an issue. With little space, show the provider icon (Claude, for example) with a small status indicator, for each agent or one for all. A click lists the session names; a click on one opens that exact terminal.

## Goals
- A **Local** column in the Table that shows each issue's local branch state.
- A **Linked PRs** cell that says state, review and checks.
- **Open buttons** for the issue and its PR on the hovered and the selected row.
- An **Agent** cell that starts with the agents running in the issue, and an **Agents popup** that lists them by session name and takes you to a terminal.
- The same agents, collapsed, on **panel rows and board cards**, with the same popup one click away.
- The detail pane and the issue view say the same things in words.

## Non-goals
- A list of changed files, or any diff view.
- Any git command that changes a working tree, the index or a local branch. The only write is the fetch of the base branch (§1), which updates one remote-tracking ref.
- Local state from other machines.
- A browser picker in Settings.
- Local changes or PR state on panel rows and board cards. Only the agent stack goes there.
- Starting, stopping or messaging an agent from the popup.

## Anti-goals
- A git call that takes the index lock or otherwise disturbs an agent working in that worktree.
- A git call from `render`, or one that blocks it (see the platform facts in `docs/HANDOFF.md`).
- PR review and check state that goes stale because the issue itself didn't change.
- A fetch that asks for a password, hangs, or shows an error when the Mac is offline.
- A row that claims "clean" or "0 behind" when the pane could not read git. Unknown must look unknown (an empty cell).
- A click on an agent that lands on the wrong terminal.

## Approaches considered
| | Approach | Trade-off | |
|---|---|---|---|
| A | **Two columns plus a richer Agent cell:** a new Local column; Linked PRs and Agent keep their columns and gain content | Fits the existing column system (move, resize, sort, narrow rules). Each fact has one home | **Picked** |
| B | One "Development" column that holds branch, PR and agents | One wide cell with three unrelated facts; nothing sorts or drops on its own | Rejected |
| C | Local and agents as chips in the title cell, like the old Worker chip | The title cell is already full (id, open button, sync glyph); counts would truncate the title | Rejected |

Where the data comes from:
| | Approach | Trade-off | |
|---|---|---|---|
| A | **The pane reads git; the hub reads PR state** | Local state is per machine and the hub may run elsewhere, so only the pane can read it. PR state is GitHub data, so it belongs in the hub with everything else | **Picked** |
| B | The pane calls `gh` for PR state | A second GitHub client with its own token and budget, outside the hub's cycle and pause rules | Rejected |
| C | The hub reads git | Wrong machine | Rejected |

## Behavior

### 1. Local column
**Which branch belongs to an issue.** A local branch belongs to issue `n` when its short name starts with `n` followed by a non-digit or the end (`10-cli-parse-arguments`, `10_fix`, `10`; not `100-x`, not `feature/10-x`). Hub-born `L-n` issues have no number and never match.

**Which checkout.** The project checkout on this Mac, found the way Start with agent finds it (`startCandidates` + `isCheckoutOf`, `mod/lib/runs.js`). No checkout open in any Space: every Local cell is empty and the header tooltip says "Open <project> in Herdr to see local changes".

**What is read** (all read-only, all through `exec`, never from `render`):
- the branches and their worktrees (`git worktree list --porcelain`, `git for-each-ref refs/heads`);
- per matching branch, commits ahead of and behind the base. The base is `launch.base` (default `origin/HEAD`);
- per matching worktree, the uncommitted state: `git --no-optional-locks status --porcelain` for the file count and `git --no-optional-locks diff --numstat HEAD` for the lines. **`--no-optional-locks` is required** (anti-goal 1);
- the age of the last fetch (the modification time of `FETCH_HEAD`), for the tooltip.

**Fetch.** The pane keeps the base fresh with `git fetch --quiet --no-tags --no-auto-maintenance --no-recurse-submodules <remote> <branch>` in the main worktree (review fixes 9 and 19, 23 Nov). Remote and branch come from the base (`origin/HEAD` resolves to `origin/main`).
- **Every 5 minutes** while Local is being read (the "When" rule below). It is skipped when `FETCH_HEAD` is younger than 5 minutes, because the author or an agent has just fetched.
- **Only the base branch.** It updates `refs/remotes/<remote>/<branch>` and nothing else. Worktrees share the repository, so one fetch serves them all.
- **It never prompts.** It runs with `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never` and `GIT_SSH_COMMAND="ssh -o BatchMode=yes"` (through `env`, because `exec` takes no environment), with a 20 s timeout.
- **Failure is quiet.** No toast. The tooltip then says "couldn't fetch · last fetched 2 h ago", and the next try is at the next interval.
- A base that is not a remote-tracking branch (a local `main`, a local `release/1.0`) is not fetched: the fetch runs only when `refs/remotes/<base>` exists.
- **No `origin/HEAD`** (a clone made without it, like this repo): the reader tries `origin/main`, then `origin/master`. When no base resolves, the column is empty, nothing is fetched, and the Local header's tooltip says "Can't find the base branch (<base>). Set launch.base in Settings › Start." (review fix 5, 23 Nov).
- **Settings › This pane** gets a switch "Fetch the base branch every 5 minutes", on by default.
- This doesn't break principle 4 of pane-design.md ("the pane never starts a sync"): that rule is about the hub's GitHub cycle. A git fetch uses no GitHub API points.

**When.** Every 15 s while the Board tab's Table is shown, or while a shown copy (panel or Board columns) is sorted by Local; once when either becomes true; and right after Start with agent returns. Never while hidden. One read at a time per copy: a read that is still running when the next is due is not started twice. "Shown" is decided from Herdr's state (the copy's tab is the active tab of the active Space; the panel is shown on Issues), not from renders (review fix 3, 23 Nov).

**Cell** (states on the artboard, "Local cell"):
| State | Shows |
|---|---|
| Uncommitted changes | a 7 px `working` dot, "3 files" (12 `foreground`), "+42" (`ansi2`) "−7" (`ansi1`) in mono 11.5, then `↑1 ↓0` |
| Only untracked files | the dot and "2 files", no line counts |
| Clean | a 12 px `dim` check, "clean" in `muted`, then `↑2 ↓0` |
| Branch without a worktree | a 12 px `dim` branch icon, "not checked out" in `muted`, then `↑1 ↓0` |
| No matching branch, or git unreadable | empty |

- **Files** counts modified, staged and untracked files. **+/−** count lines in tracked files against `HEAD` (staged and unstaged together).
- **↑ ↓** are commits ahead of and behind the base: mono 11.5 with a 10 px arrow, `foreground` when non-zero and `dim` when zero.
- Counts from 1,000 shorten to "1.2k". If the cell is still too tight, the +/− pair goes first.
- **Two or more branches for one issue:** the one with uncommitted changes wins, then the newest commit. "+1" follows the arrows, and the tooltip lists every branch.
- **Tooltip:** the branch (mono), the worktree path, "2 modified · 1 untracked · 1 ahead of origin/main, 0 behind · fetched 2 min ago".
- **Compact** (table under 940 px): the dot, the file count as a bare number, and the arrows. Width 104.

**Sort.** A new shared sort key `local`, "Local changes", default "Most changes first": by files changed, then by commits ahead; an issue without a branch goes last. A click on the Local header sets it, like the other headers. Until the first read has come back, the order is board order.

### 2. Linked PRs cell
**The hub stores more per PR.** `GhPr` gains:
| Field | Meaning |
|---|---|
| `id` | the PR's node id (for the refresh below) |
| `draft` | boolean |
| `review` | `"APPROVED"`, `"CHANGES_REQUESTED"`, `"REVIEW_REQUIRED"` or `null` (GitHub's `reviewDecision`) |
| `reviewsOnHead` | how many submitted reviews are on the PR's newest commit, not counting the PR's author |
| `deciders` | logins whose most recent approve / request-changes review matches the decision (across all reviews read), newest first. Replaces `reviewers` (review fix 7, 23 Nov) |
| `decidedOnHead` | true when a non-author review **on the head commit** has the state that matches the decision |
| `headOid`, `headAt` | the newest commit and its time |
| `checks` | `{ passed, failed, running, total }`, or `null` when the commit has no checks |
| `failedChecks` | up to 5 names of failed checks (for the tooltip and the detail pane) |
| `branch` | the head branch name |

The `prs` column is JSON text, so the store needs no migration. A PR saved before this change has none of these fields; the pane then shows the state only, as today.

**"Reviews since the last commit"** means reviews whose commit is the PR's head commit (`review.commit.oid === headRefOid`), in any submitted state, by anyone but the PR's author (`author { login }` is selected; a reply to a review is a review on GitHub). This is exact; comparing times is not. (Review fix 7, 23 Nov: author reviews never count; `deciders` and `decidedOnHead` replace `reviewers`.)

**PR state must refresh on its own.** Reviews and checks change without touching the issue, and the hub's incremental pull follows issue changes. So each cycle the hub also re-reads the status of **every open linked PR** in one batched query (by node id), and publishes `issue.updated` for an issue whose PR data changed. Merged and closed PRs are not re-read.

**Cell** (states on the artboard, "Linked PRs cell"): the PR icon (13 px) and "#33" (mono 12), then:
| Part | Shows |
|---|---|
| State word | "Draft" (`muted`, the draft icon), "Open" (`ansi2`), "Merged" (`ansi5`, the merge icon), "Closed" (`ansi1`, the closed icon). 11.5 medium |
| Review | a 13 px person icon and the `reviewsOnHead` count. Approved: person-check in `ansi2`. Changes requested: person-x in `blocked`. No decision: plain person in `dim`. The icon is `dim` unless the decision was made on the newest commit (`decidedOnHead`); the number is `dim` only when it is 0. So "approved on an old commit, one comment since" is a grey person-check and a "1" |
| Checks | a 13 px circle icon and a count. Failed: circle-x and the failed count in `blocked`, then "/5" in `sec`. Running: clock in `working`, finished/total. All passed: circle-check and the total, both `muted`. No checks: nothing |
| More PRs | "+1" in `sec` |

- Merged and closed PRs show only the icon, number and state word.
- Review icons are people and check icons are circles, so the two never read alike.
- **The cell picks its form from its own width:** 360 px or wider adds words ("Changes requested", "2 of 5 failed"); 200 to 359 is the form above; under 200 is **compact**: no state word, and no check total.
- **Tooltip:** "#33 CLI: parse arguments (#10) · Open · Changes requested by @jma · 1 review since the last commit (879ea7d, 14 min ago) · 2 of 5 checks failed: lint, test".

### 3. Open in browser
- The **hovered** row and the **selected** row show a 20×20 open button (the external-link icon, 12 px, `muted`; `hover` fill and `foreground` on hover):
  - after the issue id in the title cell. Not on an `L-n` issue;
  - at the right end of the Linked PRs cell, when the issue has a PR. It opens the first PR.
- Both run `exec("open", [url])`, as "Open on github.com" does today: the macOS default browser.
- **Keys** on the selected row (Board tab and panel): `g` opens the issue, `⇧G` its first PR. Both are free in `mod/lib/keys.js`.
- **Row menu:** "Open on github.com" becomes "Open issue on github.com" (key hint `g`), followed by "Open PR #33 on github.com" (`⇧G`) when there is a PR.
- The detail pane header and the issue view header get the same button for the issue; each PR row in Development gets one for that PR.

### 4. Agents in an issue
**Which agents count**, in this order of discovery:
1. **The lead:** the agent matched to the issue's claim (`matchAgent`, as today).
2. **Reviewers:** terminals named `review-<who>-<id>[-r<n>]` (`reviewChips`, as today), live or finished.
3. **Others:** any other Herdr agent pane (`panes()` with a status) whose git branch belongs to the issue by the rule of §1 **and whose folder is inside this checkout** (the main worktree or a linked one), such as one the author started by hand in the worktree. With no checkout known, none (review fix 6, 23 Nov).

**Status** per agent:
| Status | From | Dot |
|---|---|---|
| Needs you | Herdr `blocked` | solid `blocked`, and the icon sits on an `alpha(blocked, 22%)` tint |
| Working | Herdr `working`; a live reviewer | solid `working` |
| Idle | Herdr `idle` or `done` | hollow, 1.5 px `muted` ring |
| Finished | a reviewer terminal that exited | none; the icon at 45 % opacity |

Display order everywhere: needs you, working, idle, finished.

**Icon.** The program's icon from Herdr's program table (`icon(p)`), 14 px in an 18×18 slot with radius 5. A program Herdr doesn't know gets `icons/agent.svg`. The 6 px dot sits at the bottom right, ringed 1.5 px in the row surface.

**Agent cell** (states on the artboard, "Agent cell"):
- **Full** (240 px): up to 3 icons (gap 3), "+n" for the rest, then the v2.5 step count, bar (48 px) and step name. No claim and no step: icons only.
- **Compact** (88 px, table under 1240 px): icons only. Up to 3; with more, 2 and "+n".
- **Collapsed**: on panel rows and board cards, below.
- No agents: as v2.5 (empty, or the Start button on a Ready row).
- The v2.5 Needs you pulse, pill and "Needs you first" are unchanged.

**Agents popup.** A click anywhere in the Agent cell, or `⇧A` on the selected row, opens "Agents on #10" (popup 380 wide):
- Header h30: "Agents on #10" 12 semibold and the count.
- One row per agent, min h46: the icon with its dot; line 1 the **session name** in mono 12.5 and a role tag ("Lead", "Reviewer", none for others); line 2 (11.5 `muted`) the status in words and the step or round: "Needs you · asked 4 min ago · 9/11 Review", "Reviewing · round 1 · started 6 min ago", "Idle for 12 min · codex · started by hand in the worktree"; then an eye button.
- The first row (the most urgent) is selected on open. ↑↓ move, Esc closes.
- **A click on a row, or ↵, goes to that terminal:** `run("pane.focus", { pane })`, which switches to its Space and tab and focuses it. The popup closes.
- **The eye button, or Space, peeks:** `run("terminal.peek", { terminal })`, over the board.
- **An agent without a pane of its own** (a reviewer runs as a child terminal) can't be focused: its row click peeks instead, and the peek's own "keep as tab" does the rest.
- **A finished reviewer** has no live terminal: its row opens the saved output, as its chip does today (`hc read`).
- **Session name:** the terminal's name from `terminals()` (`lead-10`, `review-claude-10`); without one, the tab name.

**Panel rows and board cards** (artboard, "Issues panel" and "Board cards"):
- The **collapsed stack**: a 16 px high button (radius 5, `hover` fill, padding 0 5 0 1) holding the lead's icon (12 px in a 16 px slot), **one dot for the most urgent status of all the issue's agents**, and the number of agents (mono 11) when there is more than one. When an agent needs the author, the fill is `alpha(blocked, 18%)`.
- It **takes the Worker chip's place** on line 2 of a panel row and of a card, whenever Herdr sees at least one of the issue's agents here. A claim with no live agent here (another person's, or another machine) keeps the Worker chip and the dimmed bar, as in v2.5.
- A click on it opens the Agents popup, anchored at the stack. `⇧A` does the same for the selected row. Its tooltip lists the sessions: "lead-10 needs you · review-claude-10 working · fix-lint idle".
- **Narrow panel** (under 300 px, one-line rows): the 5 px dot before the title takes the colour of the most urgent status; there is no icon.
- The Needs you pill, the pulse, the step bar and the review chips are unchanged.
- In the width-driven drop order (§6 of pane-design.md) the stack takes the Worker chip's slot: it is the last thing before the avatar to go, and it becomes the dot.

**This replaces** the v2.5 rule that a click on the Agent cell acts on the first review chip. The optional Reviews column and its chips are unchanged.

### 5. Detail pane and issue view
- **Agents** section (only when there are agents), above Development: kicker "Agents" and the count; one row per agent, min h28: icon with dot, session name (mono 12), role tag, the status in words on the right, and a terminal button that goes to it (same rules as the popup).
- **Development**, per PR: the existing row gains the state word and the open button, then one line each for review ("Changes requested by @jma · 1 review since the last commit" when decided on the newest commit; "Approved by @jma before the last commit · 1 review since" when not; "No review yet" with no decision and no review) and checks ("2 of 5 checks failed · lint, test (bun)"). Lines without data are left out.
- **Development**, local branch (only when one matches): the branch icon, the branch in mono, "on this Mac"; then "3 files changed +42 −7 · 1 ahead, 0 behind main".

### 6. Columns and widths
| Column | Default | Narrow rules |
|---|---|---|
| Local (new, id `local`) | 200 | compact 104 when `T < 940`. **Never drops** |
| Linked PRs | **236** (was 120) | compact 156 when `T < 1240`; drops when `T < 800` (was 940) |
| Agent | **240** (was 200) | compact 88 when `T < 1240` (was 96 under 800) |
| Assignees | 168 | avatar only (48, "Who") when `T < 1240` (was 680) |
| `#`, Status, Sub-issues, sort column | unchanged | unchanged |

- **Default order:** Title, sort column, **Local**, Assignees, Status, Agent, Linked PRs, Sub-issues. Local is first so it stays in view when the table scrolls sideways.
- **A saved layout that has no `local`** gets it inserted first among the movable columns, not appended at the end.
- Local moves, resizes (60 to 480) and sorts like the other columns.
- **Check at the design widths:** at 1500 px without the detail pane (`T` ≈ 1498) every column is full and Title gets 290. With the detail pane (`T` ≈ 1018): 40 + 280 + 200 + 48 + 132 + 88 + 156 = 944, so everything but Sub-issues is in view.

### 7. Colour
Only what asks something of the author is coloured: the dot for uncommitted changes, changes requested, failed and running checks, an agent that needs them or is working. A clean tree, passing checks, zero counts and idle agents are grey. win98 follows §12 (square, `foreground` text, `ansi1` for `blocked` text and `ansi3` for `working` text on the `input` well).

## Structure
**Hub (`src/`)**
- `src/shared/types.ts`: the new `GhPr` fields, all optional.
- `src/sync/queries.ts`: the PR selection in `ISSUE_FRAGMENT` grows; a new `PullStatus` query re-reads open PRs by node id.
- `src/sync/graphql.ts`: parse the new fields into `GhPr` (one function, used by both queries).
- `src/sync/cycle.ts`: the open-PR refresh step, after the pull; it writes `prs` and publishes `issue.updated` only when something changed.
- Recorded fixtures for both queries under `test/fixtures/github/`.

**Pane (`mod/`)**
- **New `mod/lib/local.js`** (pure): `branchIssue(name)`, `parseWorktrees(text)`, `parseStatus(text)`, `parseNumstat(text)`, `pickBranch(branches)`, `localFor(issue, snapshot)`, `localCell(local, mode)` and `shortCount(n)`.
- **New `mod/lib/issue-agents.js`** (pure): `issueAgents(issue, { agents, panes, terminals, hostnames, reviewTerms })` → the ordered list; `agentStack(list, mode)` → `{ icons, more, count }` for `"full" | "compact" | "one"`; `agentAction(row, how)` → `{ kind: "focus", pane } | { kind: "peek", terminal } | { kind: "read", address }`.
- `mod/lib/columns.js`: `local` in `MOVABLE`, the new widths and rules, and the insert-first rule in `parseLayout`.
- `mod/lib/sort.js`: the `local` key; `OWN_COLUMN` and `HEADER_KEY` gain `local`.
- `mod/lib/table.js`: rows gain `local`, `agents`, and a fuller `prs` (`{ first: { number, state, draft, review, reviewsOnHead, checks }, more }`).
- `mod/lib/nav.js`: the two "Open … on github.com" menu items. `mod/lib/keys.js`: `g`, `⇧G`, `⇧A`. `mod/lib/issue-page.js`: the Agents section and the fuller Development section.
- `mod/ui/table.js`: the Local cell, the new PR and Agent cells, the open buttons. `mod/ui/fields.js`: the detail sections. A new popup kind `agents` in the overlay copy.
- `mod/lib/view.js`, `mod/ui/row.js`, `mod/ui/card.js`: the collapsed stack in place of the Worker chip.
- `mod/lib/settings.js`: the fetch switch in `parsePrefs`.
- `mod/boardtab.js` / `mod/main.js`: the git reader and the fetch (spawned, timed, one at a time) and the wiring.
- `mod/lib/local.js` also holds `fetchDue(now, fetchedAt, lastTry, prefs)` and `fetchArgv(base)`.

**Acceptance criteria → tests** (the plan writes these first; unit tests never touch the network or a real repo):
| # | Criterion | Test |
|---|---|---|
| 1 | `branchIssue`: `10-x`, `10_x`, `10` → 10; `100-x` is not 10; `feature/10-x` and `x-10` → none | `local.test.js` › "branch to issue" |
| 2 | Worktree, status and numstat output parse to files, untracked, added, removed; a branch without a worktree has no working-tree state | `local.test.js` › "parses git output" |
| 3 | Two branches for one issue: dirty wins, then newest; `more` is 1 | `local.test.js` › "picks the branch" |
| 4 | `localCell`: each state of the table in §1, the 1.2k shortening, compact mode, and empty when git was unreadable | `local.test.js` › "cell states" |
| 5 | Every git call the reader makes that touches a worktree carries `--no-optional-locks`, and none is a writing command | `local.test.js` › "reads only" (asserts on the argv list the reader builds) |
| 6 | The new PR fields parse from a recorded response; `reviewsOnHead` counts only reviews on the head commit; `checks` is null without a rollup | `graphql-parse.test.ts` › "pull request status" |
| 7 | A cycle re-reads open linked PRs, leaves merged and closed ones alone, and publishes `issue.updated` only on a change | `test/integration` › "pr status refresh" (fake GitHub) |
| 8 | The PR cell view: each state on the artboard, the stale-approval case (count 0, dim), and the form chosen from the width (360 / 200) | `table.test.js` › "linked pr cell" |
| 9 | A PR saved without the new fields shows the state only and never throws | `table.test.js` › "old pr rows" |
| 10 | `issueAgents`: lead, reviewers and branch-matched others, with no agent listed twice; order needs you, working, idle, finished | `issue-agents.test.js` › "who counts" |
| 11 | `agentStack`: full (3 + n), compact (3, or 2 + n), one (lead icon, count, most urgent status) | `issue-agents.test.js` › "stack" |
| 12 | `agentAction`: a pane → focus; no pane → peek; finished → read; the eye → peek | `issue-agents.test.js` › "click" |
| 13 | Default layout, the new widths and rules at `T` = 1498, 1018, 900 and 760, and Local never dropping | `columns.test.js` › "v2.6 layout" |
| 14 | A saved layout without `local` gets it first; other saved widths and order are kept | `columns.test.js` › "adds local first" |
| 15 | The `local` sort key orders by files, then ahead, with no branch last | `sort.test.js` › "orders by local" |
| 16 | `g`, `⇧G`, `⇧A` map to their actions; the row menu has the PR item only when there is a PR, and no github items on `L-n` | `keys.test.js`, `nav.test.js` |
| 17 | `fetchDue`: due after 5 minutes, not when `FETCH_HEAD` is younger, not when the switch is off, not while one is running. `fetchArgv`: only the base's remote and branch, with `--no-tags --no-auto-maintenance`, under `env GIT_TERMINAL_PROMPT=0`; none for a local base | `local.test.js` › "fetch" |
| 18 | Panel rows and cards: the collapsed stack replaces the Worker chip when there is a live agent here, and the chip stays when there is none; the count shows only above one; the dot is the most urgent status | `view.test.js` › "agent stack on rows and cards" |
| 19 | `bun run check` green, including `herdr-app check` with the new cells and the agents popup in the gallery | `bun run check` |

## Risks to check early
- **The GraphQL fields.** `reviewDecision`, `isDraft`, `reviews { commit { oid } }` and the check counts on `statusCheckRollup` must be confirmed against the live schema with one recorded call on the sandbox (permission needed: `test/live`). Record what was found in the plan's Deviations.
- **Cost.** A cycle costs 2 to 4 points today. Measure it again with the wider PR selection and the refresh query, and report the number. If it grows a lot, narrow the selection in the issue fragment and let the refresh carry the detail.
- **`pane.focus` across Spaces and tabs.** `mod-agents` already goes to an agent this way; confirm it also switches Space when the terminal is in another one. If it doesn't, select the Space and tab first.
- **Session names.** Confirm what `terminals()` reports as the name for a lead started by `hgs launch` and for a hand-started agent.
- **The fetch flags.** `--no-auto-maintenance` needs a recent git; check the Mac's version and fall back to `-c gc.auto=0` if it is missing. Confirm the fetch can't prompt through a credential helper or the keychain.
- **`exec` cost every 15 s.** Time one full read on the sandbox with three worktrees. If it is slow, read only the worktrees whose issues are in the table.

## Left to the builder
- How copies share the git snapshot. The panel and the Board columns must order correctly when the sort is `local`; publishing the snapshot to shared state with a time, as runs do (`RUNS_KEY`, fresh for 90 s), is the suggested way.
- The exact git commands, as long as they are read-only and lock-free. `for-each-ref` can report ahead and behind in one call on recent git.
- New icons in `mod/icons/` and `docs/pane-icons/`, Lucide style: external-link, git-branch, the draft, closed and merged PR icons, user, user-check, user-x, circle-x, square-terminal, eye.
- Updating `docs/pane-design.md` (§6a columns, §8 Development, §10 overlays, §11 keys, a "v2.6" entry) and `docs/HANDOFF.md`.

## My calls (please check)
- The fetch runs every 5 minutes, only for the base branch, only while Local is being read, and has an off switch in Settings.
- On panel rows and cards the stack replaces the Worker chip instead of sitting beside it, so the claim's name moves to the tooltip and the popup.
- The branch rule: the number must be at the very start of the branch name.
- Git is re-read every 15 s, only while the Table is shown.
- "Reviews since the last commit" counts reviews on the head commit, of any kind (approve, request changes, comment).
- An approval from before the last commit shows grey with a count of 0.
- Passing checks and clean trees are grey.
- Keys: `g`, `⇧G`, `⇧A`.
- A row click in the popup goes to the terminal; the eye peeks. A reviewer without its own pane peeks either way.
- Herdr's `done` (finished a turn you haven't looked at) shows as Idle.
- "Others" are matched by the pane's git branch, so an agent started by hand in the worktree counts.
- The wider Agent column (240), Assignees going avatar-only under 1240 px, and Linked PRs dropping under 800 instead of 940.
- The Local sort key and the local-branch line under Development, which weren't asked for.

## Waiting on the author
1. Approval of this spec.
