# herdr-gh-sync handoff (end of 19 Nov 2026)

Start here in a new session. It replaces the very long 19 Nov session.

## Open first
1. **The picker bug:** `docs/bugs/2026-11-19-pickers-dont-apply.md`. Root cause found on 20 Nov: `write()` called `cx.notify()` in the render phase (see the doc). Fixed and verified live (picks reached GitHub at 09:11); not committed yet.
2. **Decisions waiting for the author** (below). Ask before acting on them.

## What exists
- **Repo:** `~/Projects/herdr-gh-sync`, git only (no remote). `main` holds the hub, `hgs` and the sync. **`pane-mod`** (57 commits ahead of `main`) holds the Herdr pane v1 and v2, the header copy and all fixes; it isn't merged into `main` yet.
- **Agent runs (20 Nov):** merged into `pane-mod` at `93880b1` (the `agent-runs` branch and worktree are gone). The build ledger with every ruling is in `.superpowers/sdd/2026-11-20-agent-runs/progress.md` (ignored by git). Spec `docs/superpowers/specs/2026-11-20-agent-runs-design.md` (its "Decided while building" section lists the rulings), plan `docs/superpowers/plans/2026-11-20-agent-runs.md`, design `docs/pane-design.md` "Agent runs (v2.5)", artboards `#artboard-V2AgentSidebar` and `#artboard-V2AgentRuns`. Built: the assignee scope, the progress property and steps, `hgs step | launch | review | stop --clean | config`, the pane's progress bars, Needs you pulse, review chips, Start with agent and Settings, and `mod-agents` (`hgs-agents`). The live check (plan Task 13 Step 3) has not run.
  - **`hub.json`:** `assignees: [logins]` limits the mirror to issues assigned to them (absent or empty means everything; a claimed issue stays until `hgs stop`). Optional `steps: [{id, label}]` replaces the 11 default steps (ids match `^[a-z][a-z0-9-]{0,20}$`).
  - **New `hgs` commands:** `hgs step <id> <step> [--round <n>]` (the lead reports its step); `hgs launch <id> [--focus] [--cwd <path>]` (worktree, branch and agent tab); `hgs review <id> --pr <n>` (from the lead's terminal; starts the reviewers as children); `hgs stop <id> --clean` (also removes the worktree, keeps an unmerged branch); `hgs config get|set|unset <key> [value]` for `hubUrl`, `token`, `launch.program|argv|name|prompt|base` and `reviewPrompt`. `launch.argv` is a JSON list, e.g. `'["claude"]'`. `hgs start` now needs Ready status.
  - **`hgs-agents`:** `mod-agents/`, a read-only copy of Herdr's `agents` mod (0.1.16) that draws the slim progress bar. `scripts/link-mod.sh` installs it and `bun scripts/install-layout.ts` swaps it into `main-issues`. To get Herdr's stock Agents sidebar back: `bun scripts/install-layout.ts --restore-agents`.
- **Sort options (20 Nov):** spec `docs/superpowers/specs/2026-11-20-sort-options-design.md`, plan `docs/superpowers/plans/2026-11-20-sort-options.md` (Tasks 1-6 Step 2 built; the live check, Task 6 Step 3, waits for the author's go), design artboard `#artboard-V2Sort` in the canvas.
- **Table columns (20 Nov):** spec `docs/superpowers/specs/2026-11-20-table-columns-design.md`, plan `docs/superpowers/plans/2026-11-20-table-columns.md` (Tasks 1-6 Step 2 built; the live check, Task 6 Step 3, waits for the author's go). Resize, move and click-to-sort from the Table headers; `mod/lib/columns.js` holds the layout and the drag state machine.
- **Table local, PR state, agents (23 Nov):** spec `docs/superpowers/specs/2026-11-23-table-local-pr-agents-design.md`, plan `docs/superpowers/plans/2026-11-23-table-local-pr-agents.md` (Tasks 1-10 built; its `## Deviations` lists every difference), design `#artboard-V2TableDev`, branch `table-local-pr-agents` in `.worktrees/table-local-pr-agents` (cut from `pane-mod`; not merged, not installed into Herdr).
  - **Built:** the hub stores draft, review (on the head commit), checks and the head branch per linked PR and re-reads open linked PRs each cycle (`PullStatus`, one batched query); the pane's Local column from git on this Mac (read-only, `--no-optional-locks`, a 5-minute fetch of the base branch with a Settings switch), the richer Linked PRs cell, open-in-browser buttons and `g` / `⇧G`, the agents in each issue (Agent cell, Agents popup, `⇧A`, the collapsed stack on panel rows and cards, the Agents and Development sections), the `local` sort key and the v2.6 widths. `bun run check` is green. A whole-branch review's fixes (23 Nov) are in, listed under "Review fixes" in the plan's Deviations.
  - **Waits for the author's live check:** the GitHub cost of a cycle with the wider PR selection and the refresh query (it was 2-4 points); `pane.focus` across Spaces and tabs; what `terminals()` names a lead started by `hgs launch` and a hand-started agent; one timed git read on the sandbox with three worktrees; confirming the fetch can't prompt through a credential helper; whether a permanent error on the Details query (it now carries the wider PR selection) shows up.
- **Docs map:**

  | Doc | Holds |
  | --- | --- |
  | `docs/herdr-gh-sync-spec.md` | Product spec |
  | `docs/spec-changes-2026-11-19.md` | The decisions taken |
  | `docs/project-structure.md` | Layout, module rules, tools, scripts |
  | `docs/pane-design.md` | The design source of truth. v1, then a "v2 (19 Nov)" changelog, §6a Table view, §8 issue layout and timeline, "Long content (v2.2)" (uncommitted, see below), §17 open questions, and "Later" (one board per Space) |
  | Design canvas (private) | https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU. The v1 artboards are in the left column; the v2/v2.1 artboards are in the right column |
  | `docs/superpowers/plans/` | `2026-11-19-hub-sync-cli.md` (done; Task 18 live run passed), `2026-11-19-pane-mod.md` (done), `2026-11-19-pane-v2.md` (done). Each ends with `## Deviations`, which record platform facts; read them |
  | `sandbox/README.md`, `sandbox/state.json` | The test repo and Project ids |
- **Stack:**
  - The hub, `hgs` and scripts are TypeScript on Bun (`Bun.serve`, `bun:sqlite`, `fetch` to GitHub GraphQL), with no frameworks.
  - The pane (`mod/`) and the header copy (`mod-header/`) are plain JS on Herdr's gpui-kit/gpui-base plus the `herdr` module.
  - The sandbox scripts are Python 3 (stdlib, calling `gh`).
- **Tests:** `bun run check` runs tsc, 743 tests, and `herdr-app check` on `mod`, `mod-header` and `mod-agents`. Everything was green at `93880b1`.

## Running right now
- **The hub:** a Herdr terminal labelled `app=herdr-gh-sync-hub` (it was `t2d` at handoff), started detached from the repo.
  - **Restart:** `hc kill <t>`, then `hc run --bg --no-parent --cwd ~/Projects/herdr-gh-sync --label app=herdr-gh-sync-hub -- scripts/run-hub.sh serve`.
  - `hc ls --json` doesn't show labels; use `hc get <t>`.
  - **Config:** `~/.config/herdr-gh-sync/hub.json` (sandbox repo/Project, port 7417, 5-minute cycle). The token comes from `gh auth token` via `run-hub.sh`, and the store is `~/.local/share/herdr-gh-sync/hub.sqlite`.
  - A cycle costs about 2–4 GitHub points.
- **`hgs`:** on PATH (`~/.local/bin/hgs` → `bin/hgs`), logged in as `Tiago-0liveira` (admin) to `http://127.0.0.1:7417` (`~/.config/herdr-gh-sync/config.json`).
- **Herdr:**
  - The window uses the author's **personal layout `main-issues`**, a clone of `main`.
  - The pane is a third child of the right panel's `panel-body` stack, and there's an Issues button block beside the tab bar. Panes are framed by **`hgs-pane`**, our copy of Herdr's `pane` header.
  - **Install:** `scripts/link-mod.sh`, which **copies** `mod/` and `mod-header/` (Herdr's hot reload doesn't follow symlinks).
  - **Layout:** `bun scripts/install-layout.ts`, which backs up first. `--restore-header` puts Herdr's header back, and `herdr-app do layout.switch '{"name":"main"}'` returns to stock.
- **Other session:** a separate Claude session runs in the "PR linkage brainstorm" tab, in the herdr-gh-sync Space. It's brainstorming PR linkage, apparently a PR list and a PR view. It will write `docs/pr-linkage.md`; read that if it exists.

## Waiting on the author
0. **Agent runs:** the live check (plan Task 13 Step 3, sandbox only: it starts real agents, installs into Herdr, and the hub migrates its store to schema v2 on its next start). Needs the author's go.
1. **Realistic sandbox content.**
   - `sandbox/seed-v2.json` holds longer bodies, 41 comments, 6 labels and 7 PRs (3 merged, which close #6, #20, #22 and #29), modeled on the real board's style without copying it.
   - `sandbox/apply-v2.py` applies it: 113 paced writes, resumable, with `--dry-run`.
   - **Not run; it needs the author's go.**
2. **Sandbox issue #20:** at 17:51 the hub pulled an edit made directly on GitHub. #20's body now contains what looks like a **real Syncro issue** (a "GSE (ground support equipment) module", with a PO ruling and internal paths). Not from us. Ask who made it, and whether to restore the original body (in `sandbox/seed.py`).
3. **Wide issue page:** the title spans both columns (GitHub style). The chosen artboard "Wide issue · 960 px" has it inside the left column. Ask which.
4. **Top-bar gap:** Changes→Issues is 10 px, against 3 px between Files and Changes. 10 px is Herdr's tab-bar padding; equal gaps need a copy of Herdr's `tabs` mod.
5. **Pane options in Settings** ("fold Done by default", "highlight live changes", what the Issues button counts) are saved but not wired up. They live in `parsePrefs(shared(PREFS_KEY))` in `mod/lib/settings.js`.
6. **Finish the branch:** one whole-branch review (no fresh review has run yet), then merge `pane-mod` into `main`.

## How the author works (keep to it)
- Opus 5.5 at **high** effort for design and **medium** for implementation. Use subagents only when asked; parallel implementers get their own git worktree, their own files, and only one of them installs into Herdr.
- **Before implementing:** plan the structure and write a test-first plan with exact assertions (superpowers writing-plans and TDD). Don't go overboard; keep it modular.
- **Cost-conscious:**
  - Few agents.
  - Dry-run, then pace GitHub writes.
  - Unit and integration tests never touch the network; `test/live` only with permission.
  - **Never write to `syncroPro/syncropro-one`.** Mentions use only `@Tiago-0liveira`.
- Only the six themes that ship with Herdr. Labels use GitHub colors, by the author's choice.
- The author is actively using the Herdr window. If you switch a theme or layout for a screenshot, restore it right after. Don't type into terminals you didn't start.

## Platform facts learned the hard way
- Herdr's shipped layouts and mods are read-only. Clone to change structure (`layout.clone`, `mod.clone`).
- New mod folders dock only into personal layouts. Hot reload doesn't follow symlinks, and after a live reload the copies stop handling commands. Quit and reopen Herdr before testing commands.
- Overlay and split props come from `props()`, not `init`'s argument.
- `line_height` takes px strings (`"21px"`); a bare number multiplies the font size.
- `h_flex` centers its children, so a column inside it needs `h_full()`, or its scroll area collapses to 0.
- `on_size_change` reports device px with zoom applied; use `logicalSize`.
- `writeTextFile` is compare-and-swap (pass `expected`).
- A `cx.spawn` body runs at once, in the caller's phase, until its first `await`, and `cx.notify()` throws in `render`. Work started from `render` goes through `afterRender` (`mod/lib/nav.js`).
- `herdr-app check` has a first-render time limit, so keep the check gallery small.
- `herdr-app do <cmd> '<json>'` runs a command, and `<mod>.<cmd>` reaches only copies that are shown.
- A tab can hold a mod (`tab.new {mod, props}`), and a mod pane always gets the layout's pane header.
