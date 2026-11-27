# Read-only hub: GitHub is the truth, Needs you is local — design

Nov 27, 2026 · brainstormed with the author · status: draft for approval

## Intent

Until now the hub was the source of truth: it synced both ways with GitHub every 5 minutes and pushed every
edit made in the pane or by `hgs`. The author is changing that protocol:

- **GitHub is the source of truth.** The hub never writes to GitHub. Agents already know how to work with
  GitHub issues, and they keep doing it their way.
- **The hub becomes a window onto the author's own work**, one the author can see and control better than
  GitHub's board.
  - Every 5 minutes it fetches only the issues assigned to the author, plus their comments and Project Status.
    Nothing more.
  - The board shows, at a glance, who is running, which issues are being built, what's in the backlog, and
    what's waiting on the author.
- **Each issue has two properties:**
  - `status` mirrors GitHub's Project Status and tries to match it at all times.
  - A local **Needs you** flag moves the card to its own column. The flag means an agent has a question, or
    needs the author to do something by hand: run a command, log in, approve. It is only for the author to
    know there's something to do, and it has nothing to do with GitHub.

## Goals

- **The fetch.** Every 5 minutes the hub reads the author's assigned issues: title, body, open/closed,
  labels, assignees, comments, native links (parent, sub-issues, blocked-by, blocking, relates-to) and the
  Project Status. About 1–3 GitHub points per cycle.
- **Columns.** The Project's own Status options in the board's order (on the sandbox: Backlog, Ready, In
  progress, In review, Done), plus two local ones:
  - **Needs you:** issues flagged by an agent, or whose agent's terminal is blocked.
  - **Archive:** issues that reached Done before today. **Done** shows only today's.
- **A card's column is its `status`.** The exceptions are Needs you (the card goes there while flagged) and
  Archive (derived from Done). `status` changes only when GitHub's does; the hub never sets it.
- **Agents ask with `hgs ask <id> "<question or what to run>"`.** It flags the card and stores the text as a
  local note.
- **Answering.** The author can either:
  - reply from the pane, which types the reply into the agent's terminal and clears the flag; or
  - jump to the agent's terminal and answer there.
- **Local notes.** The author and agents can add notes that live only in the hub. They show in the issue's
  timeline with a "local" tag. Questions and answers are local notes too.
- **Kept as they are:** what the board shows today about agents: the claim and worker, the progress bar and
  steps, review chips, My agents, and the Local git column.

## Non-goals

- **Any GitHub write** (issues, fields, comments, links, Status, `Worker`, `Created by`), and any change to how
  agents use GitHub.
- **Local moves between Status columns.** Those happen on GitHub, and the board shows them within one cycle.
- **Creating or editing issues in the hub** (title, body, labels, assignees, fields). The pane shows them
  read-only, with "Open on GitHub".
- **Some reads stop.** Linked PRs and every Project field except Status are no longer read. Native links
  are still read (decided later on 27 Nov), read-only.
- **Other people's issues, or several logins.** The hub is the author's alone; a teammate would run their
  own.
- **Lifting the sandbox lock** (`src/sync/scope.ts`). That is a separate step with its own go.
- **Merging the `sync-log` branch.** It logs and rolls back GitHub writes. The branch is kept, unmerged.

## Anti-goals (a failure even if it technically works)

- Anything the hub does changing GitHub.
- A card in a different Status column than GitHub's for longer than one cycle.
- Needs you showing something that isn't waiting on the author: a question already answered, a closed
  issue, or an agent that's gone (shown as such, not as a live ask).
- A reply typed into the wrong terminal.
- A cycle that reads the whole board, or costs more than today's.

## Constraints

- Sandbox only, as before (`scope.ts`).
- Cost: GitHub reads only, about 1–3 points per cycle. Clients still never call GitHub.
- Module rules in `docs/project-structure.md` still hold: `mod/lib` stays pure, and `src/cli` reaches the hub
  only through the API.
- The Herdr platform facts in the handoff still hold: `afterRender`, `cx.notify()` in render, compare-and-swap
  `writeTextFile`, and quitting and reopening Herdr before testing commands.
- `hc send <terminal> "<text>"` types into a Herdr terminal (`~/.config/herdr-app/AGENTS.md`). That's how a pane
  reply reaches the agent.
- Tests never touch the network. The live check needs the author's go.

## Approaches

Picked on 27 Nov:

| | How | Trade-off |
| --- | --- | --- |
| **A. Strip in place (picked)** | Delete the write path from `main`. The cycle becomes read → apply → broadcast. Add the Needs you flag, `hgs ask`, local notes and Archive. | Less code and fewer tests to keep alive, matching the read-only decision. Bringing writes back would mean digging them out of git history. |
| B. Read-only switch | Keep the push path dormant behind a flag. | Easy to undo, but ~850 tests keep covering dead code, and every change respects both modes. |
| C. A new slim hub | Start over. | The store, API, events, pane and `hgs` are still the right base. Not worth it. |

## What gets removed

- **Hub, writing:**
  - the push queue (`changes`) and coalescing (`coalesce.ts`);
  - the three-way diff and its base (`diff.ts`, `base`, `link_base`), and the link merge (`links.ts`). Links
    are now simply GitHub's set on each details read;
  - conflicts, markers (`markers.ts`) and the guard (`guard.ts`);
  - hub-born `L-<n>` issues and `via hub` comments;
  - the `--force` and `--dry-run` of `sync run`.
- **Hub, reading:** the whole-board items scan, the incremental windows (`seen`, the `updated:>=` overlap),
  the nightly reconcile, the PR status refresh, and the PRs and other Project fields in the details read.
- **Hub, scope:** the `assignees` config (a list or `"all"`). The scope is the hub's own login.
- **API:** `POST /issues`, `PATCH /issues/:id`, comment edit and delete, the links endpoints, and every
  picker's write path.
- **Pane:**
  - the per-issue sync state (Synced, Pending, Conflict, Error);
  - the New issue dialog, inline editors and pickers, and drag between Status columns;
  - the Linked PRs cell and popup;
  - the Table columns and sort keys of removed fields (Priority, Size, Estimate, Iteration, dates, PRs).
- **`hgs`:** `new`, `edit`, `comment` and `link`.

## The design

### Status and the board

- **`status`.** Each issue's `status` is the Status of its item on the configured Project, read every cycle.
  It is read-only in the hub. `status_changed_at` records when the hub saw it change (the column exists
  today). The Status options are read at start (`ProjectFields`), and again when a value matches no known
  option.
- **Column.**
  - Flagged (or its agent's terminal is blocked) → **Needs you**.
  - Otherwise → its `status`. No Status, or not on the Project → the first option (Backlog).
  - Shown in Done and entered Done before today's local midnight → **Archive**.
  - "Entered Done" is `status_changed_at`. For issues the hub first meets already in Done, it's their
    `closedAt`, else the import time.
- **Archive is derived in the pane**, so nothing runs at midnight.
- **Leaving the scope.** An issue that drops out of the fetched list (unassigned, transferred or deleted)
  leaves the board, unless it's claimed, as today.

### Fetch (each cycle)

1. **List.** One GraphQL search, `repo:<repo> is:issue is:open assignee:<hub login>`, paged at 100. For each
   issue it selects only: id, number, `updatedAt`, `closedAt`, state, and the Status of its item on the
   configured Project. About 1 point.
2. **Closed since last time.** A second search, `… is:closed assignee:<hub login> closed:>=<last cycle minus
   10 min>`, with the same fields. About 1 point. Closed issues the hub already holds stay until they age
   out of Archive's window (see My calls).
3. **Details.** The full read (title, body, labels, assignees, comments with pages past 100, and native
   links) runs only for:
   - issues new to the hub, and
   - issues whose `updatedAt` moved since the last read.

   It's batched by node id, as today. Status and state come from step 1, so a Status change needs no
   details read. The links from a details read replace the stored set for that issue. A linked issue
   outside the scope isn't fetched and shows as `#number` (24 Nov decision). The pane keeps the Table's
   sub-issue nesting, the Sub-issues column, the blocked dot, sub-issue progress, parent chips and a
   read-only Relationships section.
4. **Apply, then broadcast.** Store writes are one transaction per issue. The events are the kinds the pane
   already handles, plus `needs_you` (reused with a new meaning) and `note`.

Reading the Status of every open issue every cycle sidesteps the unverified question of whether a Status
change bumps an issue's `updatedAt`.

**First import.** It reads every open assigned issue, plus those closed in the last 30 days, so Archive
starts with recent history.

### Needs you

- **`hgs ask <id> "<text>"`.**
  - It stores the text as a local note of kind `question`, sets the issue's flag, and records the asker's
    terminal (`$HC_TERMINAL_ID` first, else the claim's).
  - Asking again while flagged adds another question.
  - **Options.** `hgs ask <id> "<text>" --option "<choice>" [--option …]` attaches up to 6 choices to the
    question. Each choice is 1–200 characters, and they must be unique. They're stored with the question
    note. The pane shows them as buttons. Clicking one sends that choice as the reply, through the same
    path as a typed reply, including "Dismiss prompt & send". A free-text reply stays possible.
  - **Later, not in this plan:** capturing Claude Code's own question picker through a hook, so its
    questions and options reach the hub without `hgs ask`.
  - The launch prompt (`DEFAULT_START_PROMPT` in `src/shared/agent-runs.ts`) loses its "use hgs, not gh,
    for every issue action" line, along with the `hgs edit --status` and `hgs comment` uses. It gains two
    lines (plus one on `--option`): use `hgs ask` when you need the author to answer or do something, and
    `hgs note` for progress
    notes. Nothing else about how agents work with GitHub changes.
- **Blocked terminal.** When the claimed agent's Herdr terminal is blocked (a permission prompt), the pane
  shows the card in Needs you with "waiting for permission".
  - This is derived in the pane from Herdr's live agent state (`mod/lib/agents.js`), not stored in the hub,
    because only the pane's machine knows it.
  - It clears by itself when the terminal stops being blocked.
- **Clearing the flag.**
  - **Reply from the pane.** The pane runs `hc send <terminal> "<reply>\n"`, and only when that terminal is
    on this machine. It then posts the reply as a local note of kind `answer` (`POST /issues/:id/answer`),
    which clears the flag. A reply is one paragraph: line breaks become spaces.
  - **Reply at a permission prompt.** When the terminal is blocked, the reply box stays open, on a flagged
    card and on a permission-only card alike. Its button becomes **"Dismiss prompt & send"**:
    1. The pane sends Esc (`hc send <terminal> "\u001b"`).
    2. It waits, at most about 3 s, until Herdr no longer reports the agent as blocked. On a timeout
       nothing is typed, and the hint says so.
    3. It types the reply.

    In Claude Code, Esc at a permission prompt means "no, do this instead", so the reply becomes that
    instruction. On a permission-only card there's no question to answer, so the reply is saved as a local
    note ("typed into `<session>`").
  - **The pane never types the same reply twice.** If the save fails after the text was typed, only "Mark
    done" remains.
  - **Jump to the terminal.** This focuses the terminal (`pane.focus`, as the Agent cell does today). The flag
    stays until the author clicks "Done" on the card, or the agent runs `hgs resume <id>`.
  - **Dragged out of Needs you.** The flag clears, and the card goes back to its `status` column. Needs you is
    the only drag target.
  - **The issue closes on GitHub.** The flag clears, and its open questions are marked answered with "issue
    closed".
- **Agent gone.** If the recorded terminal no longer exists, the card keeps its question but shows "agent
  gone", and the reply box is hidden.
- **Compact cards.** Board cards and panel rows never hold the reply box or the buttons. A Needs you card
  shows the pulse, a kind pill ("Question · 4m", "Permission · 2m", "Agent gone") and the question's first
  line. Clicking it opens the issue: in the Board tab's side pane (as the Table does), or in place in the
  368 px panel. The question, its options, the reply box and the buttons sit at the top of the issue view,
  following the 960 px issue design (`#artboard-V3Issue`). The keys `r` (open with the reply box focused),
  `t` (terminal) and `d` (done) also work on a selected card.
- **Visible everywhere.** The existing pulse and Needs you pill keep working, and the Issues button counts
  Needs-you cards. The old Needs you count, which counted sync errors and conflicts, goes away with them.

### Local notes

- **Storage.** Rows in `comments` with `local = 1`, a `kind` (`note`, `question` or `answer`), and the hub
  user or agent as author. A cycle never deletes or changes them.
- **Writing.** `hgs note <id> "<text>"` (with `--json`), or a "Local note" box in the issue view.
- **Timeline.** GitHub comments and local notes are mixed by time. Local ones carry a "local" tag, and a
  question is drawn as a question.

### Who is running

No new mechanism.
- `hgs start` claims the issue and still requires `status` Ready. It no longer moves the card or pushes
  `Worker`; the agent moves the issue on GitHub as it already does.
- The claim, progress steps, review chips, Agent cell, My agents and Herdr's Agents sidebar bar stay as they
  are.

### Store

- **Schema v3.**
  - Adds to `issues` the flag (`needs_you_at` and `needs_you_by`) and the asker's terminal. Adds `local` and
    `kind` to `comments`.
  - Drops `changes`, `conflicts`, `base`, `link_base`, `seen` and `items`, plus the `prs` and `matched_at`
    columns. `links` stays.
  - Every Project field except Status leaves `fields`.
- **Migration.**
  - It works from v1 or v2. It drops every unpushed thing: pending or failed changes, pending comments,
    `L-<n>` issues and open conflicts. It prints and logs a summary first (counts and ids per kind).
  - Each held issue's `status` is reset to its last GitHub-confirmed value (`base`), and the first cycle
    corrects it anyway.
  - Hub comments already posted stay as ordinary GitHub comments.
- **The issue `version` and its 409 stay**, for the flag and the answer, so two clients never answer twice.

## Decided while brainstorming (the author, 27 Nov)

- Fully read-only: nothing reaches GitHub, and how agents use GitHub doesn't change. At most, agents learn
  how to ask through `hgs`.
- The hub serves one login: the author's.
- Columns are GitHub's Status options, plus Archive (Done before today) and Needs you (local, for the author
  only).
- `status` always matches GitHub. The only local placement is Needs you.
- Into Needs you: `hgs ask`, and a blocked terminal.
- Answering: either a reply from the pane, or a jump to the terminal.
- Fetch: issue, comments and Status. Later the same day: native links are read again, so the Table keeps its
  hierarchy.
- Needs you is the first column, and it folds when empty. Replies are one paragraph.
- At a permission prompt the reply box stays open, and its button becomes "Dismiss prompt & send".
- Local notes: yes, tagged local.
- Unpushed data at the switch: dropped, with a summary logged.
- Approach A: strip in place. `sync-log` stays unmerged.

- Later on 27 Nov: board cards and panel rows are compact, and the reply lives in the issue view, opened at
  the side. `hgs ask` takes `--option` choices, shown as buttons. Capturing Claude Code's native question
  picker is for later.

## My calls (correct any)

- **Archive** is derived, with the cutoff at local midnight. "Entered Done" is when the hub saw the Status
  change, or `closedAt` for issues met already done.
- **A closed issue** clears its Needs you flag. On the board it sits where its Status says. (GitHub's own
  workflow sets Done on close; the hub doesn't add a rule of its own.)
- **The blocked-terminal Needs you** is derived in the pane, not stored. A pane reply goes only to a terminal
  on this machine.
- **"Done" on the card** (or `hgs resume`) clears the flag after an answer given in the terminal.
- **Archive keeps closed issues for 30 days** after they close. Older ones leave the store. The first import
  uses the same 30 days.
- **The `assignees` key** in `hub.json` is ignored, with a log line, instead of refused, so an old config still
  starts.

## Left to the builder

- The visuals. They are now in `docs/pane-design.md` "Read-only hub (v3, 27 Nov)" and the `#artboard-V3*`
  artboards in the design canvas (`DPzadWx9ZWaexxdyV2VdLU`).
- The exact GraphQL documents and their recorded fixtures (re-record with `scripts/record-fixtures.ts`,
  read-only).
- Which existing tests are deleted with the code they cover, and which are rewritten.
- The new rules (the column of an issue, Archive, the flag's transitions, the migration's drop summary) are
  pure functions with exhaustive unit tests, in the spirit of today's `src/sync` pure rules.
- What `hgs resume` prints, and how `hgs show` lists notes and the flag.
