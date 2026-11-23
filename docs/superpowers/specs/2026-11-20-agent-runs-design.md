# Agent runs: start an issue with an agent, see its progress — design

Nov 20, 2026 · brainstormed with the author · status: draft for approval

## Intent

The team is moving to one loop per issue: the `factory-lead` skill from
syncroPro/syncropro-one PR #1825. A lead agent takes one issue from Ready to a
merged PR in 11 steps: intake, design, plan, issue tree, assign, implement, PR,
verify, review, merge queue, close. Verify-and-fix repeats until the read-only
`verifier` passes. The author wants three things:

1. **Start an issue with an agent in one action**, from the pane or from another
   agent's command. The prompt and the agent come from settings.
2. **See every running agent at a glance** on the pane's board, table and list,
   and in Herdr's own Agents sidebar on the left (§7b): which step it is on, as a
   progress bar, and where the review stands once it reaches In review. For
   now the reviewer is Claude only (the author's call on 20 Nov: "it's what I
   have for now"). Codex and Grok come later.
3. **Never miss an agent waiting for input.** It pulses in Herdr's "Needs you"
   red, and a toggle pulls those issues to the top.

The loop itself (the skill and the agents) is the author's boss's work and is
not built here. This design is the plumbing and the display around it.

## What exists today

- `hgs start <id> [--agent <name>]` claims an issue. It sets Worker to
  `<owner>/<agent>` and Status to In progress, and records host plus
  `$HC_TERMINAL_ID` (`src/hub/api.ts` `POST /issues/:id/start`). It accepts any
  Status.
- The claim is a hub-only column on `issues` (`Claim` in `src/shared/types.ts`).
  It is not a `FieldName`, so the sync never sees it.
- `mod/lib/agents.js` `matchAgent` maps a claim to Herdr's live agent. The Worker
  chip and My agents show Herdr's state: working, blocked ("Needs you"), done or
  idle.
- The hub's `needs_you` event and the Issues button's "Needs you" pill count
  something different: your sync errors and conflicts.
- The hub mirrors every item on the configured Project, which is the sandbox
  only (`src/sync/scope.ts`).
- Herdr: `tab.new {name, space, argv, task, focus}` starts an agent with a first
  message. `hc run` takes `--parent`, `--outlive-parent`, `--label k=v`,
  `--name` and `--bg`. `hc label` sets labels later. A finished terminal stays
  listed, with its exit code and screen, until `hc rm` (checked on 20 Nov:
  `hc get` showed `state: finished, exit_code: 3`, and `hc read` printed its
  output). `hc ls` hides finished terminals unless given `--all`. gpui-kit has
  a native `loop()` pulse and a `blocked` theme token.

## Goals

- **Only issues assigned to you** are mirrored while testing: an assignee list in
  the hub config, `["Tiago-0liveira"]` to start.
- `hgs launch <id>` and a Start button in the pane open a new Herdr tab running
  your configured agent with your configured prompt, filled in for that issue.
- Starting requires Status **Ready**. The agent's first command is `hgs start`,
  which moves the issue to **In progress**. After the PR it moves the issue to
  **In review** with `hgs`.
- Every issue has a hub-only **progress** property: the loop step, its position
  in the step list, and a round count for verify-and-fix. The lead reports each
  step with `hgs step`.
- `hgs review <id>` starts a headless Claude reviewer (`claude -p`) as a child
  terminal of the lead that outlives it, tagged with the issue.
- The pane shows the progress bar, the reviewers' state, and a pulsing red
  border with a "Needs you" pill on the board, table, sidebar list, issue view
  and My agents. It also has a "Needs you first" toggle.

## Non-goals

- Building or changing the loop, the `factory-lead` skill or the agents.
- Syncing progress to GitHub. It lives only in the hub: no GitHub writes per
  step, and no new Project field.
- Showing reviewers' verdicts parsed from their output. The pane shows whether
  each reviewer is reviewing, done or failed, and you open its terminal to read
  the result.
- Codex and Grok reviewers, and any reviewer besides Claude. The code keeps a
  `reviewers` list in the settings so they can be added later as entries, but
  nothing in the pane edits it yet.
- Teammates' agents' "Needs you" state. Herdr knows it only for agents on this
  computer and the machines Herdr is connected to.
- Writing to `syncroPro/syncropro-one`. Everything runs against the sandbox.

## Anti-goals (a failure even if it technically works)

- A pane that pulses or nags for something that isn't waiting on you: another
  person's agent, a working agent, or a finished reviewer.
- Two agents on one issue because a second start slipped past the Ready check.
- A progress bar that lies: one stuck on a step after its agent is gone, with no
  sign that the agent is gone.
- Extra GitHub API cost per step or per review.

## Constraints

- Sandbox only. `scope.ts` keeps refusing every other repo and Project.
- Cost: no new GitHub reads or writes except the Status moves the loop already
  makes. Reviewers and agent state come from Herdr, which is free.
- Per-person settings in `~/.config/herdr-gh-sync/config.json`, shared by the
  pane and `hgs`. The mod saves them through `hgs config set`, because a mod
  can write files only under `~/.config/herdr-app`.
- Module rules in `docs/project-structure.md` still hold: `mod/lib` stays pure,
  and `src/cli` reaches the hub only through the API.
- Herdr facts from the handoff still hold: work started from render goes through
  `afterRender`, `cx.notify()` throws in render, and `writeTextFile` is
  compare-and-swap.

## Approaches

Where the loop step lives:

| | How | Trade-off |
| --- | --- | --- |
| A | A label on the lead's Herdr terminal (`hgs.step=verify`) | Cheapest and live, but visible on this machine only, and gone with the terminal |
| **B (picked)** | **A hub property on every issue** | Every pane sees it, and it survives the agent. Costs an endpoint, a store column, an event and tests. Still nothing on GitHub |
| C | Both | Twice the work now |

The author's call: "the progress should be one different property every issue
has", and hub-only rather than a GitHub Project field, because that is cheapest
and the real board later needs no new field.

Where the start logic lives: **in `hgs`**, so agents and the pane share one path.
The pane's Start button runs `hgs launch`. A mod command
(`herdr-app do herdr-gh-sync.<cmd>`) was ruled out, because it reaches only pane
copies that are on screen.

Who reports the step: **the lead only**, prompted by the start prompt. Only the
lead knows where the loop is, and it costs about 11 short commands per issue.
Helper agents never report. Claude Code hooks would cost no tokens, but they see
only some of the steps.

## Design

### 1. Assignee scope (hub)

- `hub.json` gains `assignees: string[]`. When it is absent, everything is
  mirrored as before.
- An issue is in scope when its assignees overlap the list. When an issue falls
  out of scope (unassigned on GitHub or in the hub), it is hidden from the
  clients (see "Decided while building"), and it comes back if reassigned.
- **Two exceptions** (my call, after the builder check):
  - A claimed issue stays in scope until `hgs stop`, so a running lead never
    loses its issue mid-loop.
  - Pending pushes still go out after an issue leaves scope: the store keeps
    the issue, and only the view hides it.
- **Init and the nightly reconcile** add `assignee:<login>` to the items query
  where GitHub's filter allows it, so they read less.
- **Incremental cycles** filter in the hub after the pull, so an unassignment is
  seen in the same cycle.
- Hub-born issues (`hgs new`) get the creator as assignee by default when the
  list is set, so they stay in view. One that would still be out of scope (the
  creator isn't in the list and no listed assignee is given) is refused with 422.

### 2. Progress property (hub)

- **Shape.** A hub-only column next to `claim`, never a `FieldName`, so it never
  enters the diff, the queue or GitHub:
  `progress: { step: string, index: number, total: number, round: number, at: string, by: string } | null`.
- **The step list.** `hub.json` `steps`, an ordered list of `{id, label}`. The
  default is the 11 factory-lead steps: `intake` Intake, `design` Design,
  `plan` Plan, `tree` Issue tree, `assign` Assign, `implement` Implement, `pr` PR,
  `verify` Verify, `review` Review, `merge` Merge queue, `close` Close. `index` is
  1-based, `total` is the list's length, and `GET /meta` (or the existing options
  endpoint) serves the list.
- **API.** `POST /issues/:id/step {step, round?}` (role write). It refuses an
  unknown step (400, with the valid ids) or an issue with no claim (409, "start
  it first"). It bumps the version, writes `history` (field `progress`), and
  publishes `issue.updated`.
- **Rounds.** Repeating the current step adds one to `round`; a new step resets
  it to 1. `--round n` sets it outright.
- **CLI.** `hgs step <id> <step> [--round n] [--json]`.
- **Lifetime.** `hgs stop` keeps the property. It is the last known step, shown
  in the issue view's fields. A new `hgs start` resets it to `intake`.
- **Closing the issue** (Done, or a merge that closes it) touches neither the
  claim nor the progress, because the hub never couples fields. `hgs step` and
  `hgs stop` work on closed issues, so the prompt's order holds even when the
  merge closes the issue first. This is my call.

### 3. Start settings (per person, `config.json`)

```json
{
  "launch": {
    "program": "claude",
    "argv": ["claude"],
    "name": "lead-{n}",
    "prompt": "…the start prompt, see §6…"
  },
  "reviewers": [
    { "name": "Claude", "argv": ["claude", "-p", "{prompt}"] }
  ],
  "reviewPrompt": "Review PR {pr} for issue #{n}: …"
}
```

- `program` is a key from Herdr's `knownAgents()`. `knownAgents()` exists only
  inside a mod, so when you pick an agent in Settings the pane saves that
  entry's `run` argv as `launch.argv`. `hgs launch` runs `launch.argv` and never
  resolves programs itself. This is my call.
- Launching is for this computer only. Agents on other Herdr machines are out of
  scope for now.
- `name` is the claim name, so Worker becomes `tiago/lead-24`. `{n}` keeps two
  leads apart in My agents. It is lowercased to fit the agent-name pattern
  (`L-3` → `lead-l-3`). This is my call.
- Placeholders: `{n}` number (or `L-3`), `{title}`, `{url}`, and `{pr}` for
  reviews (from `hgs review --pr`, §5).
- `hgs config set launch.prompt …` and similar commands write the file. The pane
  reads it with `readTextFile`.

### 4. `hgs launch <id> [--focus]`

1. Load the issue. Refuse unless Status is Ready and it isn't claimed (exit
   code and message, `--json` error).
2. Fill the prompt and the claim name.
3. Find the Space. With `$HC_TERMINAL_ID` set (an agent calling it), use that
   terminal's `herdr.space` label (`hc get`). Otherwise leave `space` out, and
   Herdr picks the focused Space. This is the author's "current Space".
4. Make the lead's worktree (the author's call: one worktree per issue).
   - **Repo:** the checkout `hgs launch` runs in, `--cwd <path>` or its working
     directory. The pane passes the focused Space's folder (its focused pane's
     `cwd`), because a mod's `exec` has no useful working directory.
   - **Command:** `git fetch origin`, then
     `git worktree add worktrees/<n>-<slug> -b <n>-<slug> <base>`. The base is
     `launch.base` in settings, default `origin/HEAD`. The slug comes from the
     title: lowercase, a–z 0–9 and `-`, at most about 30 characters. The branch
     starts with the issue number, as github-sop expects.
   - **A re-launch** of the same issue reuses the existing worktree and branch.
   - **The lead's own worker worktrees** (factory-lead step 5,
     `worktrees/<slug>`) then sit inside the lead's worktree. So `worktrees/`
     must be in the repo's `.gitignore`. `hgs launch` refuses with a clear
     message when it isn't.
5. Run `herdr-app do tab.new '{"name":"#{n} {title}","space":…,"folder":"<worktree>","argv":[…],"task":"<prompt>","focus":<bool>}'`.
   The tab name is cut to about 40 characters.
6. Print the tab and the worktree, and `--json` returns both.

- **Cleanup.** `hgs stop <id> --clean` removes the lead's worktree
  (`git worktree remove`, which refuses uncommitted changes) and deletes the
  local branch once it is merged. Plain `hgs stop` leaves both. The start
  prompt's last step uses `--clean`. This is my call.

- **Focus.** The pane's Start button passes `--focus`, because the loop's design
  step starts with a conversation with you. An agent's call doesn't. This is my
  call.
- **No claim yet.** `hgs launch` itself writes nothing to the hub. The claim comes
  when the agent runs `hgs start`. Until then the pane shows the issue as
  "starting…" for up to 2 minutes, tracked locally after a click. After that it
  falls back to plain Ready.

### 5. `hgs start` requires Ready, `hgs review` starts reviewers

- `POST /issues/:id/start` refuses (409, with the current Status) unless Status
  is Ready, or the issue is already claimed by the same worker name from the
  same host and terminal (a re-run in the same terminal). A second lead in
  another terminal is refused, even with the same claim name. This is my call.
  `hgs start --force` (role admin) skips the check.
- The Ready rule applies to every `hgs start`, not only to leads. Sub-issues
  from the loop's issue tree are created as Ready (github-sop), so helpers that
  claim them still pass. This is my call.
- `hgs review <id> --pr <n>` needs `$HC_TERMINAL_ID` (it runs inside the lead's
  terminal). `--pr` is required: the lead has just opened the PR and knows its
  number, while the hub learns about PRs only at the next cycle. This is my call.
  When `reviewers` is missing, it uses the one Claude entry shown in §3. For
  each reviewer (today only Claude) it runs:
  `hc run --bg --parent $HC_TERMINAL_ID --outlive-parent --no-notify --label hgs.issue=<id> --label hgs.review=<Name> --name <name>-<n>[-r<round>] -- <argv with {prompt} filled>`.
  Terminal names must be unique among live ones. A re-review appends the round.
  `--no-notify` keeps notes out of the lead's terminal; whether the lead wants
  them is left to the builder.
- It writes nothing to the hub or GitHub.

### 6. The default start prompt (a template you can edit)

```
You are the lead for issue #{n} "{title}" ({url}) on this repo's board.
Use hgs, not gh, for every issue action (show, edit, comment, link, status).
1. Run `hgs start {n} --agent {name}` first. It moves the issue to In progress.
2. Follow the factory-lead loop. When you begin each step, report it:
   `hgs step {n} <intake|design|plan|tree|assign|implement|pr|verify|review|merge|close>`.
   Report a repeated verify or fix pass by running the same step again.
3. When the PR is open, run `hgs edit {n} --status "In review"`, then `hgs review {n} --pr <its number>`.
4. When the loop closes the issue, run `hgs step {n} close`, then `hgs stop {n} --clean`.
```

### 7. The pane

- **Which issues show agent run UI.** Those with a claim. The bar's strength
  follows Herdr. When the lead matches a live agent, it is drawn normally. With a
  claim but no agent Herdr can see (another person's, or one that died), it is
  dim with "no live agent" in its tooltip (the "bar that lies" anti-goal).
- **Progress bar.** A thin bar of `total` segments, the first `index` filled in
  `working`, with "6/11 Implement" (and "· round 2" when round > 1). Where it
  goes:
  - **Board card:** a third line with a 3 px bar and the step.
  - **Panel list row:** the row stays 52 px. A 2 px bar lies along its bottom
    edge, in the 7 px padding, from the title's left edge to the right padding.
    Line 2 gets the step after the Worker chip ("2/11 Design").
  - **Table:** a new movable, resizable, sortable column **Agent** (id `agent`;
    `progress` is already the Sub-issues column in `mod/lib/columns.js`). Default
    width 200: "6/11", 11 segments 4 px high and 66 px wide, then the step name.
    It sorts by index, then round. On a Ready, unclaimed row, the cell holds a
    quiet "Start" button, shown on hover and on the selected row.
  - **Issue view:** a "Progress" row in the fields, read-only, with who set it
    and when. After the agent has stopped it shows "Stopped at 8/11 Verify · no
    live agent", dimmed.
  - **My agents:** each row adds the step label.
  - **Colour:** agent steps use `working` (amber), so they never look like the
    Sub-issues bar (purple, `ansi5`).
- **Needs you (local).** When `matchAgent` gives `status === "blocked"` for an
  issue's lead:
  - The card or row gets a 1.5 px `blocked` border pulsing with `loop()`
    (opacity 100 → 25 → 100 % every 1.2 s, held at 100 % with reduced motion)
    and a "Needs you" pill, the same element as the `agents` mod's. The bar and
    the Worker chip turn `blocked` too.
  - Only your own agents pulse.
  - It stops the moment Herdr's state changes.
- **"Needs you first."** A toggle in the filter row, saved in the pane prefs
  (`mod/lib/settings.js`), with the count on it. It puts blocked issues at the
  top of each board column and the table, keeping the chosen sort below them.
  In the panel list they get their own "Needs you" section above the Status
  sections.
  - **My call:** the Issues button's "Needs you" count adds these agents to the
    sync errors it already counts, since both mean "you are needed".
- **Reviewers.** From Herdr's terminals with label `hgs.issue=<id>` and
  `hgs.review=<Name>`. One chip per reviewer, today only Claude: "Claude ●
  reviewing", "Claude ✓ done", "Claude ✕ failed (exit 1)":
  - **Reviewing:** live.
  - **Done:** finished with exit code 0.
  - **Failed:** a non-zero exit.
  - **Click:** a live terminal opens with `terminal.peek`. A finished one opens
    its `hc read` output in a popup. When a review has several rounds, the latest
    is shown.
  - **Where:** on line 2 of the panel row, under the progress line on board
    cards, in the issue view's "Reviews" row (round, PR, finish time), and in an
    optional "Reviews" table column (off by default, added from +).
  - **Finished terminals:** `terminals()` may list only live ones (it mirrors
    `hc ls --json`). If so, the pane reads finished reviewers with
    `exec("hc", ["ls", "--all", "--json"])`, and only while some claimed issue
    is In review. The builder checks which.
- **Start button.**
  - **Where:** on Ready, unclaimed issues: the issue view header ("Start with
    agent", the solid button), the row menu (first item, key `s`, with a
    subtitle "claude · lead-7 · new tab, this Space"), and the Table's Agent
    cell.
  - **Click:** runs `hgs launch <id> --focus`. An error shows as a toast.
  - **Hidden:** when settings have no `launch.program`; the menu item links to
    Settings instead.
- **Settings view.** A new "Start with agent" section:
  - an agent picker (from `knownAgents()`, installed ones);
  - a claim name field;
  - the start prompt (a multi-line editor, with "Reset to default");
  - the review prompt. There is no reviewer list editor while Claude is the only
    reviewer.
  - Each is saved through `hgs config set`.
  - The pane options gain "Show issue progress in Herdr's Agents sidebar", on by
    default (§7b). This one is a pane pref in shared state, not `config.json`.

### 7b. Herdr's Agents sidebar (the author's addition at approval)

A slim progress bar under the agent's name in Herdr's left Agents list. It shows
only for an agent that is really working on an issue: a live Herdr agent
matched to a claim.

- **Rows keep their height.** A row is 30 px with 13 px text, so a 2 px bar sits
  3 px under the name inside those 30 px, spanning the name column. The same
  `index`/`total` segments as §7: `working` fill, a faint track, and `blocked`
  fill while the agent needs you. The tooltip reads
  "#24 Add slugify · 6/11 Implement · round 2". The author picked this (option A
  on the canvas) over 34 px rows on 20 Nov.
- **A copy of the `agents` mod.** Herdr's shipped mods are read-only, so this is
  a copy, as `hgs-pane` copies `pane`:
  - `mod-agents/`, cloned with `mod.clone` and installed as `mods/hgs-agents`
    by `scripts/link-mod.sh`;
  - swapped into the personal layout `main-issues` by
    `scripts/install-layout.ts`, with a restore option like `--restore-header`;
  - Herdr's code unchanged except the row's name column and the tooltip.
- **Data through shared state.** The copy can't import from `mod/`, so the pane
  publishes `setShared("herdr-gh-sync.runs", { at: <ISO publish time>, runs: { "<agent address>": { issue, title, step,
  label, index, total, round } } })` for its own claims that match a live agent, again at least every 30 s
  while it has runs. Readers ignore a value without `at` or older than 90 s (no pane running).
  It publishes outside render (after a live event or a claim change, from a
  `cx.spawn` that first does `await sleep(0)`), because a write during render caused the picker bug.
  `test/mod-agents` checks the key name and shape against `mod/lib`, the way
  `test/mod-header` does.
- **With no pane running,** the key is stale or missing. The copy then shows no
  bars, and the pane clears the key when it closes.
- **A toggle, on by default** (the author's call on 20 Nov). It is a switch in
  our pane's Settings view, "Show issue progress in Herdr's Agents sidebar".
  Herdr's own Settings window can't hold mod options: its sections are fixed,
  and `settings()` only carries Herdr's keys.
  - It is stored as `sidebarProgress` (default `true`) in the pane prefs
    (`parsePrefs` in `mod/lib/settings.js`, shared key `herdr-gh-sync.prefs`).
  - The `hgs-agents` copy reads that same key live. Off means no bars, and rows
    exactly as Herdr draws them.

### 8. Design canvas

Two artboards in the existing canvas
(https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU), under v2.4:

- `#artboard-V2AgentSidebar`: Herdr's Agents sidebar, comparing 30 px and
  34 px rows, the paper theme, and a row's anatomy at 3×.
- `#artboard-V2AgentRuns`: the panel rows, the row menu, the pulse, board cards,
  the Agent column, the issue view and the settings section.

## Decided while building (20 Nov)

These changed how a part is built, or settled something the spec left open.

- **Out of scope means hidden, not `gone`.** The store keeps an unassigned
  issue. `Store.view()` gives clients `gone: "not assigned to <list>"` and
  `listIssues` leaves it out. Pushes keep working, because `isGone` reads only
  the real column. This replaces the §1 note about waiting for pending pushes.
- **An empty `assignees` list means no scope.** An empty scope would hide every
  unclaimed issue.
- **A hub-born issue whose creator can't be assigned** is hidden at once under a
  scope.
- **The shared key is `herdr-gh-sync.runs`**, like the other `herdr-gh-sync.*`
  keys (the spec first wrote `hgs.runs`).
- **Runs are published from a `cx.spawn`, not `afterRender`.** The spawn does
  `await sleep(0)` first, so the write happens after its first await, outside
  render. A `cx.spawn` body runs at once in the caller's phase until that await.
  `afterRender` ends with a notify, which would re-render and loop.
- **Reviewers are matched by terminal name**, `review-<reviewer>-<id>[-r<round>]`.
  `hc ls --all --json` has no labels or exit codes, so the pane reads a finished
  reviewer's exit code once with `hc get`. The labels are still set.
- **Errors.** An unknown step is a 422 (a `ValidationError`). "Not Ready" and
  "start it first" are a `StateError`, 409.
- **The Reviews table column is deferred.** The Table has no column menu yet
  ("+" opens nothing). It was off by default, so nothing changes visibly.
  Review state shows in the Agent cell's tooltip.
- **No reduced-motion check.** Herdr exposes no such setting, so the pulse
  always runs.
- **"Needs you first" is on by default**, and its row in the panel is drawn only
  while someone needs you.
- **`slugify`** cuts at the last whole word within 30 characters. A single
  longer word is cut at 30.
- **`blockedIds`** counts only the viewer's own agents.
- **A claim without progress** (made before this feature) shows "claimed".
- **An old saved table layout** gets Agent appended at the end. The default
  layout puts it after Status.
- **Start uses the focused Space's folder.** With none, a toast says "Open a
  terminal in this Space first". While a start is running the button reads
  "starting…" and a second click does nothing.
- **Reviewer rows** fall back to the live terminals when no review is pending.
- **The check gallery dropped two shots** (a 340x250 panel and win98 issue #12)
  so it stays under `herdr-app check`'s first-render limit.
- **`mod-agents` is a read-only copy** of Herdr's shipped agents mod (0.1.16),
  with `cloned_from` set by hand. It was not made with `mod.clone`, so nothing
  is written into Herdr's config.

## Acceptance criteria

- [ ] With `assignees: ["Tiago-0liveira"]`, the hub holds exactly the sandbox
      issues assigned to that login. Unassigning one on GitHub removes it within
      one cycle, and reassigning brings it back.
- [ ] `hgs launch <id>` on a Ready, unclaimed issue creates
      `worktrees/<n>-<slug>` on branch `<n>-<slug>` and opens one new tab in the
      caller's Space, in that worktree, running the configured program with the
      filled prompt. On any other Status it exits non-zero and creates nothing.
      A second launch of the same issue reuses the worktree.
- [ ] `hgs stop <id> --clean` removes the lead's worktree, and refuses while it
      has uncommitted changes.
- [ ] `hgs start` refuses a non-Ready issue with 409 unless the same worker
      already holds it, or `--force` is given by an admin.
- [ ] `hgs step <id> verify` on a claimed issue sets progress
      `{step: verify, index: 8, total: 11, round: 1}`, and every connected pane
      shows "8/11 Verify" within 2 seconds. Repeating it gives round 2. An
      unknown step is refused with the valid list.
- [ ] Progress never reaches GitHub: a cycle after any number of `hgs step`
      calls pushes nothing for them.
- [ ] `hgs review <id> --pr <n>` from the lead's terminal starts one terminal,
      running `claude -p` with the filled review prompt, with parent = the lead,
      labels `hgs.issue` and `hgs.review=Claude`, and `--outlive-parent`. Ending the lead leaves them running or finished, and
      still listed.
- [ ] The pane shows each reviewer as reviewing, done or failed from Herdr
      alone, with no hub or GitHub call.
- [ ] When the lead's Herdr status turns blocked, its card or row pulses with the
      `blocked` border and the "Needs you" pill. It stops when the status
      changes, and never pulses for another person's agent.
- [ ] "Needs you first" puts blocked issues first in each board column, the table
      and the sidebar list, and keeps the chosen sort below them.
- [ ] The Table's Agent column sorts by step, then round, and can be moved
      and resized like the others.
- [ ] In Herdr's Agents sidebar (the `hgs-agents` copy), a lead working on a
      claimed issue shows the slim bar under its name within 2 seconds of
      `hgs step`. Agents without a claim show none, and row height is unchanged
      from Herdr's. Turning "Show issue progress in Herdr's Agents sidebar" off
      in the pane's Settings removes every bar at once. It is on in a fresh
      install.

## Left to the builder

- How the Ready check reads Status: by option name ("Ready") or by id from the
  board's options.
- Where the step list is served (`GET /meta` or the existing options response),
  and how the mod caches it.
- Whether `terminals()` includes finished terminals and carries `labels`
  (§7 Reviewers; the handoff notes `hc ls --json` doesn't show labels, while
  `hc get` does), and the polling interval if `hc ls --all` or `hc get` is needed.
- The exact pulse values and bar metrics, set in the canvas artboards.
- Whether `hgs review` keeps `--no-notify`.
- Store migration details for the `progress` column.
