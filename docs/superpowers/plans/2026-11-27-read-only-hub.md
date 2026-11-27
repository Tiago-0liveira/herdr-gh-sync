# Read-only hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The hub stops writing to GitHub. Each cycle reads only the author's assigned issues (their comments, native links and Project Status), and the board adds a local Needs you column, local notes and a derived Archive.

**Architecture:** Strip in place (spec approach A). The write path is deleted first. Then the read path is replaced (two assigned-issue searches plus details only for new or changed issues), the store moves to schema v3, and Needs you and local notes are added to the hub and `hgs`. Then the pane loses its editing surfaces and gains the new columns and answering. Every new rule is a pure function with an exhaustive unit test: `src/sync/plan.ts`, `src/sync/needs.ts`, `src/store/drops.ts`, `mod/lib/placement.js` and `mod/lib/asks.js`.

**Tech Stack:** TypeScript on Bun (`bun:sqlite`, `Bun.serve`, GitHub GraphQL through `fetch`) for the hub and `hgs`; plain JS on Herdr's gpui-kit for the pane; `bun test`.

**Spec:** `docs/superpowers/specs/2026-11-27-read-only-hub-design.md`. Read it first; its "My calls" are accepted. Pane visuals: `docs/pane-design.md` section "Read-only hub (v3, 27 Nov)" and the V3 artboards in the design canvas `DPzadWx9ZWaexxdyV2VdLU` (a design agent is writing both in parallel). This plan doesn't repeat geometry or tokens; that section owns them.

## Global Constraints

- **No GitHub writes of any kind.** Not from the hub, the tests, the scripts or the implementer. Never touch `acme/production-repo`. The sandbox lock stays: `SANDBOX` and `checkScope` in `src/sync/scope.ts` don't change.
- **No network in tests.** Use `FakeGitHub`, recorded fixtures and an injected `fetch`. Don't run `bun run test:live` or `scripts/record-fixtures.ts`; both are Task 11 steps that need the author's go.
- **Don't touch the `sync-log` branch.** Don't merge it, rebase onto it or delete it.
- **Hands off the author's running setup.** Don't run `scripts/link-mod.sh`, `scripts/install-layout.ts`, `scripts/start.sh` or `scripts/stop.sh`, don't restart the hub, and don't type into Herdr. Restarting the hub migrates the real store, which drops unpushed data, so only Task 11 does it, with the author's go. `herdr-app check` inside `bun run check` is allowed.
- **Leave the author's uncommitted files alone:** `README.md`, `.gitignore`, `docs/reports/`, `scripts/{batch-probe,read-probe}.ts` and `scripts/{common,setup,start,stop}.sh`. Task 11 updates `README.md` on top of the author's edits.
- **Keep the module rules** in `docs/project-structure.md`: `mod/lib` stays pure, and `src/cli` reaches the hub only through the API. Change a path in that doc before changing it in code (Task 1 does this for the whole plan).
- **Herdr platform facts still hold.** No `exec`, `run` or other work from `render`; it goes through `afterRender` (`mod/lib/nav.js`). `cx.notify()` throws in render. Use compare-and-swap `writeTextFile`. Quit and reopen Herdr before testing commands.
- **Exact copy:**
  - Column names: `Needs you`, `Archive`.
  - Timeline tag: `local`.
  - Needs you card: `agent gone`, `waiting for permission`.
  - Buttons: `Done`, `Open on GitHub`.
  - Answer note written when an issue closes: `issue closed`, authored by `hub`.
  - Reply button while the terminal is at a permission prompt: `Dismiss prompt & send`. Its timeout hint: `The prompt is still open; nothing was typed`.
  - Note written after a reply on a permission-only card: `typed into <session>: <reply>`.
  - Needs you card pill: `Question · <age>`, `Permission · <age>`, `Agent gone` (ages from `short()`, e.g. `Question · 4m`). Options hint: `<N> options` (`1 option`). After a typed reply whose save failed, the ask block's only button is `Mark done`.
  - `hgs show` options line: `  options: <a> · <b>`.
- **Numbers:**
  - Archive keeps closed issues for 30 days (`ARCHIVE_DAYS = 30`), and the first import goes back the same 30 days.
  - The closed-issues search overlaps the last cycle by 10 minutes (`CLOSED_OVERLAP_MS = 600_000`).
  - The open search pages at 100.
  - Details are batched by 10 node ids, as today.
  - Question options: at most 6 per question, each 1–200 characters after trim, unique after trim (`MAX_OPTIONS = 6`, `MAX_OPTION_LEN = 200`).
  - Dismissing a permission prompt waits at most 3 s for Herdr to stop reporting the agent blocked, polling every 250 ms (`DISMISS_WAIT_MS = 3000`, `DISMISS_POLL_MS = 250`).
  - A cycle costs about 1–3 points. On the fake, a quiet cycle is 2 points.
- **Workflow:** test first in every task. Run each new test and see it fail for the stated reason, then implement, then run it green. Finish every task with `bun run check` green (tsc, all tests, and `herdr-app check` on `mod`, `mod-header` and `mod-agents`), then one commit ending with the session's `Co-Authored-By` line.
- **Old tests:** when a test covers deleted code, delete it. When it covers kept behavior whose expectation changed, rewrite it. Never delete a test only to make a run pass.
- **Deviations:** record anything that differs from this plan or the spec under `## Deviations` at the end of this file.

## Acceptance criteria

1. **Nothing reaches GitHub.**
   - `src/sync/queries.ts` holds no `mutation` document.
   - `GraphQLGitHub`, `ScopedGitHub` and `FakeGitHub` have no method named `create*|update*|delete*|add*|remove*|close*|reopen*|set*`.
   - `GraphQLGitHub` refuses a mutation document without calling `fetch`.
   - A cycle, an init, and every API route make only read calls.
2. **One cycle reads exactly these, and nothing else:**
   - `repo:<repo> is:issue is:open assignee:<hub login>`, paged at 100;
   - `repo:<repo> is:issue is:closed assignee:<hub login> closed:>=<last cycle − 10 min>`;
   - details only for issues that are new to the hub or whose `updatedAt` moved since the last read.

   A quiet cycle makes no details call and costs 2 fake points.
3. **Status follows GitHub within one cycle.** A Status change that doesn't bump `updatedAt` still lands in the next cycle, with no details read. `statusChangedAt` is set to that cycle's time. The hub never sets Status itself.
4. **Unknown Status options.** A Status value that matches no known option re-reads `ProjectFields` once in that cycle.
5. **Columns.** The Project's Status options in board order, plus Needs you and Archive.
   - Flagged, or its agent's terminal is blocked → Needs you.
   - Otherwise its Status. No Status, not on the Project, or an unknown value → the first option.
   - Shown in Done and entered Done before today's local midnight → Archive.
6. **"Entered Done"** is `statusChangedAt`. For an issue first met already in Done, it's `closedAt`, else the import time.
7. **Leaving the scope.** An issue missing from both lists (unassigned, transferred or deleted) leaves the board, unless it's claimed.
8. **Closed issues.** They stay for 30 days after they close, then leave the store, and the pane drops them. The first import reads every open assigned issue plus the ones closed in the last 30 days.
9. **`hgs ask <id> "<text>"`.**
   - It stores a local `question` note and sets the flag with the asker's host and terminal: `$HC_TERMINAL_ID` first, else the claim's.
   - Asking again adds another question.
   - It's refused on a closed issue.
10. **Pane reply.** The pane runs `hc send <terminal> "<reply>\n"` only when the recorded terminal is on this machine and still exists. A reply is one paragraph. The pane then posts `POST /issues/:id/answer`, which stores an `answer` note and clears the flag.
    - A stale version answers 409, and the pane retries only if the same question is still waiting.
    - Answering an issue with no flag answers 409.
11. **Jump.** It focuses the recorded terminal. The flag stays until the author clicks Done or the agent runs `hgs resume <id>`.
12. **Drag.** Dragging a card out of Needs you clears the flag, and the card goes back to its Status column. Needs you is the only column a card can be dragged out of.
13. **Close on GitHub.** The flag clears, and an `answer` note "issue closed" by `hub` is added.
14. **Agent gone.** When the recorded terminal no longer exists, the card keeps its questions, says "agent gone" and hides the reply box.
15. **Blocked terminal.** When the agent of the author's claim on an open issue is blocked, the card goes to Needs you with "waiting for permission". It leaves by itself when the terminal unblocks. This isn't stored in the hub. The reply box stays open on this card (AC 25).
16. **Issues button.** It counts Needs-you cards: the distinct union of flagged open issues and blocked ones. Sync errors and conflicts no longer count.
17. **Local notes.**
    - `hgs note` and the pane's Local note box add them.
    - They're stored with `local = 1` and a `kind`. A cycle never deletes or changes them.
    - The timeline mixes them with GitHub comments by time, tagged "local". A question is drawn as a question.
18. **Agent features unchanged.** Claims, the Agent cell, progress steps, review chips, My agents, the Agents sidebar bar and the Local git column work as before, and their existing tests pass unchanged. `hgs start` still requires Ready but no longer changes Status or `Worker`.
19. **Removed surfaces are gone.**
    - Routes: `POST /issues`, `PATCH /issues/:id`, `POST /issues/:id/comments`, `PATCH|DELETE /comments/:id` and `POST|DELETE /issues/:id/links` answer 404 or 405.
    - `hgs new|edit|comment|link` exit 2. `sync run` takes no flags.
    - The pane has no sync glyph or state, no pickers or inline editors, no link editing, no New issue, no Linked PRs, and no Priority, Size, Estimate, Iteration, date or PR columns or sort keys.
20. **Migration to schema v3.**
    - It works from v1 and v2, and opening a v3 store again changes nothing.
    - It drops pending and failed changes, pending comments, `L-<n>` issues and conflicts, and it logs a summary with counts and ids per kind.
    - Each held issue's fields go back to their `base`. Posted hub comments stay.
    - It drops `changes`, `conflicts`, `base`, `link_base`, `seen`, `items`, `issues.prs` and `issues.matched_at`. The `links` table stays.
    - The hub copies the store to `backups/hub-pre-v3.sqlite` before migrating.
21. **Old config.** An `assignees` key in `hub.json` is ignored with a log line, and the hub starts.
22. **Launch prompt.** It loses the "use hgs, not gh" line and the `hgs edit --status` use. It gains `hgs ask` and `hgs note` lines. The pane's mirror stays byte-equal.
23. **Sandbox lock.** The lock still refuses any other repo or Project. Details and search results from another repo are dropped, and a search query that doesn't start with `repo:<configured repo>` is refused.
24. **Native links, read-only.**
    - Every details read takes GitHub's links for that issue (parent, sub-issues, blocked-by, blocking, relates-to) and replaces the stored set touching it. GitHub wins: there's no `link_base`, no three-way merge, no link write.
    - A link removed on GitHub disappears after the next details read of either end.
    - A link to an issue outside the scope is kept, carries that issue's number, and renders as `#<n>` (the 24 Nov decision).
    - Sub-issue progress, parent chips, Table nesting and folds by parent, the blocked dot and the issue view's Relationships section keep working, read-only.
25. **Reply at a permission prompt.**
    - When the reply target's agent is blocked, on a flagged card and on a permission-only card alike, the reply box stays open and its button reads "Dismiss prompt & send".
    - The pane first sends Esc (`hc send <terminal> "\u001b"`), then waits up to 3 s until Herdr no longer reports the agent blocked. On timeout nothing is typed and the hint says "The prompt is still open; nothing was typed".
    - Then it types the reply plus a newline. A flagged issue posts the answer as in AC 10. A permission-only card has no question to answer, so it posts a local `note` "typed into <session>: <reply>" and clears nothing.

26. **Compact cards.**
    - Board cards and panel rows never hold the reply box, the option buttons or the Needs you buttons.
    - A Needs you card shows the pulse, a kind pill (`Question · 4m`, `Permission · 2m`, `Agent gone`), the open question's first line, and an `N options` hint when it has options.
    - Clicking it opens the issue: in the Board tab's side detail pane (as the Table does), or in place in the panel. The ask block (questions, options, reply box, send or dismiss & send, terminal, peek, done) lives only in the issue view.
    - On a selected Needs you card, `r` opens the issue with the reply box focused, `t` jumps to the terminal, `d` is Done and `p` peeks. On other cards they do nothing.
    - The pane never types the same reply twice: when the save fails after the text was typed, the ask block keeps only `Mark done`.
27. **Question options.**
    - `hgs ask <id> "<text>" --option "<choice>" …` attaches up to 6 choices, each 1–200 characters after trim and unique. They're stored with the question note (`comments.options`, JSON) and returned as `HubComment.options`.
    - `POST /issues/:id/ask` answers 422 for more than 6, an empty one, one over 200, or duplicates.
    - `hgs show` prints them. The launch prompt tells the agent to add `--option` for each choice when the answer is one of a few.
    - The issue view's ask block shows them as buttons. A click sends the choice as the reply through the same `sendReply` path, including dismiss first. Keys `1`–`6` pick an option when the reply box isn't focused. The answer note's body is the chosen text. A free-text reply stays possible.

## Traceability

| AC | Tests (task) |
| --- | --- |
| 1 | `readonly.test.ts` all (T2); "a cycle makes only read calls" `cycle.test.ts` (T4); "init makes only reads" `init.test.ts` (T4); "every route makes no GitHub call" `api.test.ts` (T2) |
| 2 | `plan.test.ts` assignedQuery, closedSince, detailsWanted (T1); "quiet cycle" C1, "title edit details one issue" C3, "pages the open search" C11 `cycle.test.ts` (T4) |
| 3 | "Status change without updatedAt" C2 (T4); `plan.test.ts` statusSince (T1); `api.test.ts` "start keeps Status" (T2) |
| 4 | `plan.test.ts` optionsStale (T1); C8, C9 (T4) |
| 5 | `placement.test.js` columnOf, boardColumns (T9); `table.test.js` "groups by column" (T9) |
| 6 | `plan.test.ts` statusSince (T1); "init: Done issue enters Done at closedAt" `init.test.ts` (T4) |
| 7 | `plan.test.ts` leavers (T1); C5, C13 (T4) |
| 8 | `plan.test.ts` closedSince, expired (T1); C6, C7, C10 (T4); `init.test.ts` "imports open + closed in 30 days" (T4); `model.test.js` "an issue.updated with gone drops it" (T9) |
| 9 | `needs.test.ts` ask rows (T1); `store-needs.test.ts` ask (T6); `needs-api.test.ts` ask (T6); `hgs.test.ts` ask (T7) |
| 10 | `asks.test.js` askTarget, replyArgs, sendReply, answerRetry (T10); `needs.test.ts` answer rows (T1); `needs-api.test.ts` answer 409s (T6) |
| 11 | `asks.test.js` askView canJump (T10); `hgs.test.ts` resume (T7); `needs-api.test.ts` clear (T6) |
| 12 | `placement.test.js` dropAction (T9); `needs-api.test.ts` clear how drag (T6) |
| 13 | `needs.test.ts` closed rows (T1); "flagged issue closed on GitHub" C16 (T6) |
| 14 | `asks.test.js` askView gone (T10) |
| 15 | `asks.test.js` askView permission and permission + blocked rows (T10); `runs.test.js` "blockedIds skips closed issues" (T9); `placement.test.js` blocked → Needs you (T9) |
| 16 | `board-tab.test.js` buttonStatus union (T9); `needs-api.test.ts` "/meta me.needsYou" (T6) |
| 17 | `store-needs.test.ts` notes and "a cycle never touches local notes" (T6); `timeline.test` rows in `view.test.js` (T10); `hgs.test.ts` note (T7) |
| 18 | unchanged `runs.test.js`, `issue-agents.test.js`, `local.test.js`, `agents.test.js`, `store-runs.test.ts`, `runs-api.test.ts` (start/stop rows rewritten in T2) |
| 19 | `api.test.ts` "removed routes", including the link routes (T2); `hgs.test.ts` "removed commands exit 2", including `hgs link` (T2); pane rewrites in T8 (`sort.test.js`, `columns.test.js`, `nav.test.js`, `view.test.js`, `issue-page.test.js`) |
| 20 | `drops.test.ts`, `migrate.test.ts` (T5) |
| 21 | `config.test.ts` "assignees is ignored" (T4) |
| 22 | `agent-runs.test.ts` prompt rows (T7); `contract.test.js` mirror (unchanged, T7) |
| 23 | `scope.test.ts` unit rows (T3) |
| 24 | `graphql-parse.test.ts` "details of #1 parse with 4 sub-issue links" and "link ends carry numbers" (T4); C17 "a removed sub-issue disappears", C18 "an out-of-scope link is kept" `cycle.test.ts` (T4); `migrate.test.ts` "links kept" (T5); `model.test.js` "an out-of-scope link renders as #n" and the kept links rows (T8); `table.test.js` nesting rows (T8) |
| 25 | `asks.test.js` askView dismissFirst rows, sendReply rows, replyPost rows (T10) |
| 26 | `asks.test.js` askCard rows, "Mark done after a failed save" (T10); `view.test.js` "cards carry no ask controls" (T10); `keys.test.js` r/t/d/p rows (T10) |
| 27 | `needs.test.ts` checkOptions rows (T6); `store-needs.test.ts` "ask with options" (T6); `needs-api.test.ts` "ask options validation" (T6); `migrate.test.ts` options column (T5); `hgs.test.ts` "ask with options", "show prints options" (T7); `agent-runs.test.ts` `--option` row (T7); `asks.test.js` optionReply and "an option goes through sendReply" (T10); `keys.test.js` digit rows (T10) |

## Non-goals (don't build these)

- **No GitHub writes**: issues, fields, comments, links, Status, `Worker`, `Created by`. No change to how agents use GitHub.
- **No local moves between Status columns.** They happen on GitHub. Needs you is the only local placement.
- **No creating or editing issues in the hub**: title, body, labels, assignees, fields. The pane shows them read-only, with "Open on GitHub".
- **No longer read**: linked PRs, every Project field but Status, milestone and issue type. Native links (parent, sub-issues, blocked-by, relates-to) are still read, read-only, as GitHub's set (the author, 27 Nov).
- **No link writes**: no link routes, no `hgs link`, no pane link editing, no link merge.
- **No other people's issues and no several logins.** The hub serves its own login only.
- **The sandbox lock stays.** Lifting it is a separate step with its own go.
- **The `sync-log` branch stays unmerged.**
- **No "read-only switch".** Approach B was not picked, so the write path is deleted, not kept dormant.
- **Later, not in this plan: capturing Claude Code's native question picker through a hook**, so its questions and options reach the hub without `hgs ask`. Agents ask only through `hgs ask`.

## Review Focus

1. **More than 100 assigned open issues.** The open search pages until `endCursor` is null, and every issue is read. If only the first page were read, the issues past 100 would be marked as having left the scope. (T4 test C11.)
2. **The hub was down for days.** The closed search starts at the last *successful* cycle minus 10 minutes, not one interval back. An issue closed while the hub was down still clears its flag and moves to Archive. (T4 test C10.)
3. **A Status value GitHub renamed, or that matches no option even after a re-read.** The cycle doesn't throw and re-reads `ProjectFields` at most once. The pane puts the card in the first option, never in an invisible column. (T4 C9, T9 `columnOf` "unknown status".)
4. **Local midnight.** Done at 23:59:59.999 yesterday is Archive, and Done at 00:00 today is Done. A Done issue with a null `statusChangedAt` is Archive. Daylight-saving days use local `Date` arithmetic, not `now - 86_400_000`. (T9 `localMidnight` and `columnOf` rows.)
5. **Reply text that looks like shell or an option**: quotes, a leading `-`, `$(…)`, pasted newlines. The reply goes to `exec("hc", […])` as one argv element, newlines collapse to spaces (one paragraph), and blank replies send nothing. (T10 `replyArgs`.) T10 also checks `hc send --help` for a `--` separator and uses it if `hc` supports one.

---

## Project structure changes

Task 1 Step 1 writes these into `docs/project-structure.md` before any code moves.

**Deleted:**
- `src/sync/coalesce.ts`, `diff.ts`, `links.ts` (the three-way merge; `canonLink` and `linkKey` move to `fields.ts`), `markers.ts`, `guard.ts`, `reconcile.ts`
- `mod/lib/pr.js`, `mod/ui/editors.js`
- `test/unit/coalesce.test.ts`, `diff.test.ts`, `links.test.ts`, `markers.test.ts`, `guard.test.ts`
- `test/integration/reconcile.test.ts`, `test/integration/scope.test.ts` (its assignee-scope cases end with the scope; the fetch cases move into the rewritten `cycle.test.ts`)
- `test/mod/edit.test.js`, `test/mod/pr.test.js`
- `test/fixtures/github/Items.json`, `Search.json`, `PullStatus.json`

**Added:**
- `src/sync/plan.ts`, pure: the cycle's queries, what to detail, who left, what expired, and when Status changed.
- `src/sync/needs.ts`, pure: the Needs you flag's transitions.
- `src/store/drops.ts`, pure: the v3 migration's drop summary.
- `mod/lib/placement.js`, pure: an issue's column (Needs you, Status, Archive) and the card drop.
- `mod/lib/asks.js`, pure: the Needs you card's view, the reply target, the `hc send` args and the 409 retry.
- Tests: `test/unit/plan.test.ts`, `needs.test.ts`, `readonly.test.ts`, `drops.test.ts`, `migrate.test.ts`, `store-needs.test.ts`; `test/integration/needs-api.test.ts`; `test/mod/placement.test.js`, `asks.test.js`.
- Fixtures: `test/fixtures/store/v2.sql` (today's DDL, verbatim, for migration tests) and `test/fixtures/github/Assigned.json` (hand-written in the recorded shape until Task 11 re-records it).

**Changed:**
- `src/shared/types.ts`, `config.ts`, `agent-runs.ts`
- `src/store/schema.ts`, `store.ts`
- `src/sync/fields.ts`, `github.ts`, `graphql.ts`, `queries.ts`, `scope.ts`, `cycle.ts`, `init.ts`
- `src/hub/api.ts`, `server.ts`, `main.ts`, `options.ts`
- `src/cli/*`
- `test/fakes/*`, `scripts/dev-hub.ts`, `scripts/record-fixtures.ts`, `test/live/acceptance.test.ts`
- `mod/lib/{api,model,view,nav,keys,format,tokens,sort,columns,table,issue-page,timeline,runs,board-tab,settings,layout,sample}.js`
- `mod/actions.js`, `mod/main.js`, `mod/boardtab.js`
- `mod/ui/{card,row,columns,board,table,issue,fields,popup,header,comments,settings}.js`

**Module rules, one change:** `src/store` may import `src/shared`, the `src/sync` pure rules (`fields.ts`, `needs.ts`) and `bun:sqlite`. It already imported `fields.ts`, `links.ts` and `markers.ts`, so the doc now says what's true. `fields.ts` also holds `canonLink` and `linkKey` from now on. Also new in the doc: "Nothing in `src/` sends a GraphQL mutation; `test/unit/readonly.test.ts` checks it." The `cycle.ts, init.ts, reconcile.ts` row becomes `cycle.ts, init.ts`.

## Order and parallelism

`T1 → T2 → (A: T3 → T4 → T5 → T6 → T7) ∥ (B: T8 → T9) → T10 → T11`

- **Before T2, run nothing in parallel.** T2 changes the contract between hub and pane.
- **After T2 lands on `main`, two worktrees at most:**
  - **Worktree A** (`.worktrees/hub-v3`) runs T3–T7. It owns `src/**`, `test/unit`, `test/integration`, `test/fakes`, `test/fixtures`, `scripts/` and `test/live`.
  - **Worktree B** (`.worktrees/pane-v3`) runs T8–T9. It owns `mod/**` and `test/mod/**`.
  - The only shared file is `mod/lib/runs.js`. T7 changes only its `DEFAULT_START_PROMPT` constant, and B changes other functions, so the merge is line-local.
  - B's test fixtures use the HubIssue shape from T4's and T5's Interfaces blocks, not the running hub.
- **T10 starts after both merge into `main`.** It needs T6's routes and T9's columns.
- **T11 runs in the main checkout.** It is the only task that installs into Herdr or restarts the hub, and only with the author's go.
- **Before merging A into the main checkout:** the author's untracked `scripts/read-probe.ts` imports `PR_FIELDS`, `itemsQuery` and `searchSince`. T3 and T4 remove those. Worktrees don't carry untracked files, so A stays green. In the main checkout, `tsc` would fail. Ask the author whether to delete that file, move it outside `scripts/`, or exclude it in `tsconfig.json`. Don't edit it unasked.

---

### Task 1: Paths first, and the pure hub rules

**Files:**
- Modify: `docs/project-structure.md` (the whole plan's layout, as in "Project structure changes" above).
- Create: `src/sync/plan.ts`, `src/sync/needs.ts`.
- Modify: `src/shared/types.ts`. This is additive only: `ListedIssue`, `NeedsYou`.
- Test: `test/unit/plan.test.ts`, `test/unit/needs.test.ts`.

**Interfaces (Produces):**
```ts
// src/shared/types.ts (added)
export interface ListedIssue { nodeId: string; number: number; updatedAt: string; closedAt: string | null;
  state: "OPEN" | "CLOSED"; status: string | null; onProject: boolean; repo: string }
export interface NeedsYou { at: string; by: string; host: string | null; terminal: string | null }

// src/sync/plan.ts — imports src/shared only
export const ARCHIVE_DAYS = 30;
export const CLOSED_OVERLAP_MS = 600_000;
export interface HeldRef { id: string; nodeId: string; state: "OPEN" | "CLOSED"; closedAt: string | null;
  ghUpdatedAt: string | null; claimed: boolean; gone: boolean }
export function assignedQuery(repo: string, login: string, q: { state: "open" } | { state: "closed"; since: string }): string;
export function closedSince(lastCycleIso: string | null, now: Date): string;      // whole seconds, "Z"
export function detailsWanted(listed: ListedIssue[], held: Map<string, HeldRef>): string[];  // node ids, list order, no duplicates
export function leavers(held: HeldRef[], open: Set<string>, closed: Set<string>): string[];  // hub ids
export function expired(held: HeldRef[], now: Date, days?: number): string[];      // hub ids
export function statusSince(o: { isNew: boolean; before: string | null; after: string | null;
  createdAt: string; closedAt: string | null; now: string }): string | null;
export function optionsStale(statuses: (string | null)[], options: string[]): boolean;

// src/sync/needs.ts — imports src/shared only
export const HUB_AUTHOR = "hub";
export const CLOSED_ANSWER = "issue closed";
export type FlagEvent =
  | { kind: "ask"; at: string; by: string; host: string | null; terminal: string | null; text: string }
  | { kind: "answer"; at: string; by: string; text: string }
  | { kind: "clear"; at: string; by: string; how: "done" | "resume" | "drag" }
  | { kind: "closed"; at: string };
export interface FlagStep { flag: NeedsYou | null; changed: boolean;
  note: { kind: "question" | "answer"; author: string; body: string; at: string } | null }
export function nextFlag(s: { flag: NeedsYou | null; closed: boolean }, ev: FlagEvent): FlagStep; // throws StateError
```

- [ ] **Step 1: Update `docs/project-structure.md`.** Apply the deleted, added and changed lists, the store module-rule change and the read-only rule line above. Describe `plan.ts` and `needs.ts` under the pure rules bracket, `drops.ts` under `src/store`, and `placement.js` and `asks.js` under `mod/lib`. Remove `pr.js` and `reconcile.ts`. The `hub/server.ts` line becomes "cycle scheduling + nightly backup".

- [ ] **Step 2: Write the failing tests.** In the tables below, `now` = `2026-11-27T10:00:00Z`.

  **`test/unit/plan.test.ts`**

  | Test | Input → expected |
  | --- | --- |
  | assignedQuery open | `("o/r","me",{state:"open"})` → `"repo:o/r is:issue is:open assignee:me"` |
  | assignedQuery closed | `("o/r","me",{state:"closed",since:"2026-11-27T09:50:00Z"})` → `"repo:o/r is:issue is:closed assignee:me closed:>=2026-11-27T09:50:00Z"` |
  | closedSince after a cycle | `("2026-11-27T10:00:00.000Z", now)` → `"2026-11-27T09:50:00Z"` |
  | closedSince first time | `(null, now)` → `"2026-10-28T10:00:00Z"` |
  | detailsWanted | listed `A`(not held), `B`(held, same `updatedAt`), `C`(held, `updatedAt` moved), `D`(held, `ghUpdatedAt` null), `A` again → `["A","C","D"]` |
  | leavers | held: `1` OPEN in open; `2` OPEN in closed; `3` OPEN in neither; `4` OPEN in neither, claimed; `5` CLOSED in neither; `6` OPEN in neither, gone → `["3"]` |
  | expired | CLOSED `closedAt` `2026-10-28T09:59:59Z` → in; `2026-10-28T10:00:00Z` → out (exactly 30 days); CLOSED and claimed, old → out; CLOSED with `closedAt` null → out; OPEN → out |
  | statusSince new | `isNew` with after `Done`, `closedAt` X → X; after `Done`, `closedAt` null → now; after `Ready` → `createdAt` |
  | statusSince held | `Ready→Ready` → `null`; `Ready→Done` → now; `null→Backlog` → now; `Backlog→null` → now |
  | optionsStale | `(["Ready",null],["Backlog","Ready"])` → false; `(["Shipped"],["Backlog"])` → true; `([],[])` → false |

  **`test/unit/needs.test.ts`.** `F` = `{at:"T0",by:"mbp",host:"mac",terminal:"t3"}`.

  | Test | State, event → `{ flag, changed, note }` |
  | --- | --- |
  | ask sets the flag | open unflagged, ask(T1, mbp, mac, t4, "Run gh auth login") → `{at:"T1",by:"mbp",host:"mac",terminal:"t4"}`, true, question by mbp "Run gh auth login" at T1 |
  | ask again keeps `at`, takes the new terminal | open flagged `F`, ask(T1, mbp2, vps, t9, "And this?") → `{at:"T0",by:"mbp2",host:"vps",terminal:"t9"}`, true, question |
  | ask on a closed issue | closed, ask → throws `StateError` with message `"the issue is closed"` |
  | answer clears | flagged `F`, answer(T2, tiago, "done") → `null`, true, answer by tiago "done" |
  | answer with no flag | unflagged, answer → throws `StateError` `"nothing is waiting on an answer"` |
  | clear (done, resume and drag alike) | flagged `F`, clear → `null`, true, note `null` |
  | clear is idempotent | unflagged, clear → `null`, false, `null` |
  | closed clears with a note | flagged `F`, closed(T3) → `null`, true, answer by `"hub"` `"issue closed"` at T3 |
  | closed with no flag | unflagged, closed → `null`, false, `null` |

- [ ] **Step 3: Run the new tests and check they fail for the right reason.** `bun test test/unit/plan.test.ts test/unit/needs.test.ts` fails because the modules don't exist yet.
- [ ] **Step 4: Implement `plan.ts` and `needs.ts`, and add the types.** `expired` uses `Date.parse(closedAt) < now - days * 86_400_000`. This is closed-issue retention, where UTC days are fine. Archive's local-midnight rule is the pane's (T9).
- [ ] **Step 5:** `bun run check`, which must pass. Commit: `feat(sync): pure rules for the read-only cycle and the Needs you flag`.

### Task 2: Delete the write path

**Files:**
- Delete:
  - `src/sync/coalesce.ts`, `diff.ts`, `links.ts`, `guard.ts`, `markers.ts`, `reconcile.ts`
  - their unit tests, and `test/integration/reconcile.test.ts`
- Modify:
  - `src/sync/github.ts` (drop every write method, plus `recentIssues` and `createTextField`); `graphql.ts` (drop the write methods and the `M` import, and add the mutation guard); `queries.ts` (delete `M` and `RecentIssues`); `scope.ts` (drop the write wrappers and the `Known` parameter)
  - `src/sync/cycle.ts` (no push phase; pulls take GitHub's value); `init.ts` (`refreshBoardMeta(store, gh)` without `createMissing` or `HUB_TEXT_FIELDS`)
  - `src/sync/fields.ts` (no `stripMarkers`, no `fullFieldMap`; gains `canonLink` and `linkKey`, moved from the deleted `links.ts`, with their tests moved into `fields.test.ts`)
  - `src/store/store.ts` (delete `editIssue`, `createIssue`, `deleteLocal`, `addComment`, `editComment`, `deleteComment`, `markCommentPosted`, `setLinks`, `queue`, `pendingChanges`, `queueLength`, `failedChanges`, `markChanges`, `failPending`, `recordConflicts`, `touchAllMatched`, `touchMatched`, `syncState`, `syncOf`, `needsYou`, `needsYouAll`, `hubCommentText`, `workerOf`, and the marker logic in `syncComments`)
  - `src/shared/types.ts` (delete `Change`, `ChangeKind`, `ChangeState`, `SyncState`, `IssueSync`; `HubIssue` loses `sync`; `HubComment` loses `hubUser`, `viaHub`, `state`; `CycleReport` becomes `{ startedAt, finishedAt, pulled, points, paused? }`; `SyncStatus` loses `queueLength`, `errors` and `recent[].pushed`, and its `lastCycle` loses `pushed`)
  - `src/hub/api.ts` (delete the write routes, `validateFields`, `linkFor`, `sameLink`, `READ_ONLY`, `DATE_FIELDS` and `STATE_REASONS`; `start` and `stop` only claim and unclaim; `/sync/run` takes no body; `/meta` `me.needsYou` is `[]` until T6)
  - `src/hub/server.ts` (no `publishNeedsYou`; the nightly run is the backup only; `runNow()` takes no options; the paused banner reads `GitHub reads paused since <since>`)
  - `src/hub/main.ts` (`sync run` without flags; `github()` without `Known`)
  - `src/cli/commands.ts`, `client.ts`, `main.ts` (delete `new`, `edit`, `comment`, `link`, `FIELD_FLAGS`, `fieldsFrom`, `--force`, `--dry-run` and `--remove`; `sync run` prints `pulled N, P points[, paused (reason)]`)
  - `test/fakes/fake-github.ts` (drop the write methods and `mutations`), `test/integration/cycle-helpers.ts`, `helpers.ts`, `scripts/dev-hub.ts`
  - `mod/lib/api.js`: `ROUTES_USED` and the methods lose `PATCH /issues/:id`, `POST /issues`, `POST /issues/:id/comments`, `PATCH /comments/:id`, `DELETE /comments/:id`, `POST /issues/:id/links` and `DELETE /issues/:id/links`. This keeps `contract.test.js` green. The pane's callers in `mod/actions.js` break at runtime until T8; nothing installs before T11.
- Test: `test/unit/readonly.test.ts` (new). Rewrite `test/integration/cycle.test.ts`, `api.test.ts`, `hgs.test.ts`, `runs-api.test.ts`, `server.test.ts` and `init.test.ts`, plus `test/unit/store.test.ts`, `scope.test.ts`, `fake-github.test.ts`, `fields.test.ts` and `graphql-parse.test.ts`. Rewrite `test/mod/api.test.js` for the removed methods.

**Interfaces:**
- Produces: `GitHubClient` = `rateLimit`, `viewerLogin`, `projectFields`, `assignableUsers`, `repoMeta`, `listItems`, `searchIssues`, `issueDetails`, `pullStatus`, `moreComments`, `pointsUsed`. `T3` and `T4` narrow it further.
- `SyncControl.runNow(): Promise<CycleReport>`.
- `refreshBoardMeta(store, gh): Promise<void>`.
- `pullOne(...)` applies `ghFieldMap(s)` through `store.applyPull` (GitHub wins every field). Links become GitHub's set through `store.putLinks(node, G)`; `link_base` is no longer written or read, and `mergeLinks` is gone. `syncComments` takes GitHub's comments as they are.

- [ ] **Step 1: Write the failing tests.**

  | Test (file) | Asserts |
  | --- | --- |
  | no mutation documents (`readonly.test.ts`) | `"M" in await import("src/sync/queries.ts")` is false; no value of `Q` matches `/^\s*mutation/` |
  | no write methods (`readonly.test.ts`) | for `GraphQLGitHub`, `ScopedGitHub` and `FakeGitHub` prototypes, no own method name matches `/^(create\|update\|delete\|add\|remove\|close\|reopen\|set)[A-Z]/` (FakeGitHub's test controls end in `OnGitHub`, such as `editOnGitHub`, or are `fail*`, `crash*`, `setRemaining`, `setOptions` or, from T3, `addIssues`; whitelist those names explicitly) |
  | GraphQLGitHub refuses a mutation (`readonly.test.ts`) | `(gh as any).gql("mutation X { a }")` rejects with `GitHubError` whose message contains `"read-only"`; the injected `fetch` was called 0 times |
  | a cycle makes only read calls (`cycle.test.ts`) | after `editOnGitHub(8,{title:"T"})` and `commentOnGitHub(8,…)` and one run, every `fake.calls[i].op` is in `["rateLimit","listItems","searchIssues","issueDetails","pullStatus","moreComments","repoMeta","projectFields"]` |
  | GitHub wins a field (`cycle.test.ts`) | `editOnGitHub(8,{title:"New"})`, run → `getIssue("8").fields.title === "New"`; version +1 |
  | removed routes (`api.test.ts`) | `POST /issues` → 405; `PATCH /issues/12` → 405; `POST /issues/12/comments` → 404; `PATCH /comments/1` → 404; `DELETE /comments/1` → 404; `POST /issues/12/links` → 404; `DELETE /issues/12/links` → 404; none are in `ROUTES` |
  | start keeps Status (`api.test.ts`) | mbp `POST /issues/12/start {agent:"claude-1"}` → 200, `claim.worker === "mbp/claude-1"`, `fields.Status === "Ready"`, `store.history("12")` has no row with `field` `Status` or `Worker` |
  | stop keeps Status (`api.test.ts`) | after start, `POST /issues/12/stop` → `claim === null`, `fields.Status === "Ready"` |
  | sync run takes no flags (`api.test.ts`) | `POST /sync/run {force:true}` as admin → 200; `ran` equals `[undefined]`, so `runNow` was called with no arguments |
  | GET /sync shape (`api.test.ts`) | body has no `queueLength` or `errors` keys |
  | removed commands (`hgs.test.ts`) | `hgs new --title x`, `hgs edit 12 --title x`, `hgs comment 12 hi`, `hgs link 12 --parent 7` each exit 2 with stderr containing `unknown command`; `hgs sync run --dry-run` exits 2 |
  | HubIssue has no sync (`store.test.ts`) | `Object.keys(store.getIssue("8")!)` doesn't contain `"sync"` |
  | ScopedGitHub (`scope.test.ts`) | the mutation and link rows are deleted; "details from another repo are dropped" and "checkScope refuses" stay |

  Delete every test whose subject is gone: push, guard, conflict comment, marker dedupe, hub-born `L-<n>`, `--dry-run` plan, comment edit and delete, links merge, reconcile, the nightly reconcile in `server.test.ts`, `createMissing`, and `needs_you` from push errors.
- [ ] **Step 2: Run them.** `bun test test/unit/readonly.test.ts test/integration/api.test.ts` fails, because the write methods and routes still exist.
- [ ] **Step 3: Delete the code as listed.** The guard in `gql` goes first: `if (/^\s*mutation/.test(doc)) throw new GitHubError("the hub is read-only: no mutations", true)`.
- [ ] **Step 4:** `bun run check`, which must pass. `tsc` catches every caller of a deleted symbol, including `scripts/dev-hub.ts` and `test/live/acceptance.test.ts`. Rewrite the live test's cases into read-only checks that don't run: "init counts" and "a quiet cycle ≤ 3 points".
- [ ] **Step 5:** Commit `refactor: delete the write path (no pushes, no write routes, no hgs new/edit/comment/link)`.

### Task 3: Read the assigned list

**Files:**
- Modify: `src/sync/queries.ts` (add `Q.Assigned`), `src/sync/github.ts` (`searchAssigned`), `src/sync/graphql.ts` (`searchAssigned`, `parseListed`), `src/sync/scope.ts`, `test/fakes/fake-github.ts`.
- Create: `test/fixtures/github/Assigned.json`.
- Test: `test/unit/graphql-parse.test.ts`, `test/unit/scope.test.ts`, `test/unit/fake-github.test.ts`.

**Interfaces:**
- Consumes: `ListedIssue` and `assignedQuery` (T1).
- Produces:
  ```ts
  // Q.Assigned
  query Assigned($query: String!, $after: String) { rateLimit {…}
    search(type: ISSUE, first: 100, after: $after, query: $query) { pageInfo { hasNextPage endCursor }
      nodes { ... on Issue { id number updatedAt closedAt state repository { nameWithOwner }
        projectItems(first: 10, includeArchived: true) { nodes { project { id }
          fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } } } }
  GitHubClient.searchAssigned(query: string, after?: string | null): Promise<{ items: ListedIssue[]; endCursor: string | null }>
  export function parseListed(n: any, projectId: string): ListedIssue   // graphql.ts, module level
  FakeGitHub.searchAssigned(query, after)       // parses is:open|is:closed, assignee:<login>, closed:>=<iso>; throws Error unless the query starts with `repo:${this.repo} `
  FakeGitHub.setStatusOnGitHub(number: number, status: string | null): void   // does NOT bump updatedAt
  FakeGitHub.closeOnGitHub(number: number): void        // state CLOSED, closedAt = now, bumps updatedAt
  FakeGitHub.assignOnGitHub(number: number, logins: string[]): void          // bumps updatedAt
  FakeGitHub.addIssues(n: number, over?: Partial<GhIssue>): void            // bulk seed for paging
  ```
- `ScopedGitHub.searchAssigned` refuses (`ScopeError`, inner not called) a query that doesn't start with `repo:<scope.repo> `. It drops items whose `repo` isn't the scope's repo, with a warn log, as `issueDetails` does.
- In the fake, seeded CLOSED issues without `closedAt` get `closedAt = updatedAt`. Every page costs 1 point.

- [ ] **Step 1: Write the fixture and the failing tests.**
  - **Fixture.** `Assigned.json` uses the recorded shape `{ request, response: { data: { rateLimit, search } } }`. Write it by hand with three nodes:
    - #3: OPEN, item on the sandbox Project with Status `In progress`.
    - #9: OPEN, with a single item on another project `PVT_other`.
    - #26: CLOSED, `closedAt` `2026-11-20T10:00:00Z`, Status `Done`.

    `pageInfo` is `{hasNextPage:true,endCursor:"c1"}`.
  - **Tests:**

  | Test (file) | Asserts |
  | --- | --- |
  | assigned page parses (`graphql-parse.test.ts`) | items: `#3 {state:"OPEN",status:"In progress",onProject:true,closedAt:null}`, `#9 {status:null,onProject:false}`, `#26 {state:"CLOSED",closedAt:"2026-11-20T10:00:00Z",status:"Done"}`; `endCursor:"c1"`; each item's `repo` is the sandbox repo |
  | the document (`graphql-parse.test.ts`) | `Q.Assigned` contains `first: 100` and `fieldValueByName(name: "Status")` |
  | search refuses another repo (`scope.test.ts`) | `searchAssigned("repo:other/repo is:issue is:open assignee:x")` → `ScopeError`; inner spy calls 0 |
  | search drops another repo's items (`scope.test.ts`) | inner returns an item with `repo:"other/repo"` → result lacks it; one warn log |
  | fake open/closed (`fake-github.test.ts`) | seeded: open query for `HUB_LOGIN` → 9 items, all OPEN; closed query since `2000-01-01T00:00:00Z` → 1; closed since `2099-01-01T00:00:00Z` → 0 |
  | fake pages (`fake-github.test.ts`) | `addIssues(130,{assignees:[HUB_LOGIN]})` → page 1 has 100 items and an `endCursor`; page 2 has 39 (130 + the seed's 9) and `endCursor:null`; points +2 |
  | fake Status change (`fake-github.test.ts`) | `setStatusOnGitHub(3,"Done")` → next open search shows `status:"Done"` and the same `updatedAt` |
  | fake checks the repo (`fake-github.test.ts`) | a query for another repo throws |
- [ ] **Step 2:** `bun test test/unit/graphql-parse.test.ts test/unit/scope.test.ts test/unit/fake-github.test.ts` fails because `searchAssigned` is missing.
- [ ] **Step 3: Implement.** This task adds the new path and leaves `listItems`, `searchIssues` and `pullStatus` in place; T4 removes them.
- [ ] **Step 4:** `bun run check`, which must pass. Commit `feat(sync): read the assigned issues with their Project Status in one search`.

### Task 4: The cycle — read, apply, broadcast

**Files:**
- Modify:
  - `src/sync/cycle.ts` (rewritten), `init.ts` (rewritten)
  - `github.ts`, `graphql.ts`, `queries.ts`, `scope.ts` (remove `listItems`, `searchIssues`, `pullStatus`, `itemsQuery`, `searchSince`, `SEARCH_OVERLAP_MS`, `ItemRef`, `SearchHit`, `Q.Items`, `Q.Search`, `Q.PullStatus`, `PR_FIELDS` and `parsePr`; trim `ISSUE_FRAGMENT`)
  - `fields.ts`
  - `src/shared/types.ts`, `config.ts`
  - `src/store/store.ts` and `schema.ts` (add the `closed_at` column with the same additive `ALTER` pattern as `progress`; T5 folds it into v3)
  - `src/hub/main.ts`, `server.ts`, `options.ts`
  - `test/fakes/fake-github.ts`, `factory.ts`, `test/integration/cycle-helpers.ts`, `helpers.ts`, `scripts/dev-hub.ts`, `scripts/record-fixtures.ts` (records `Assigned`, open and closed, instead of `Items`, `Search` and `PullStatus`; it isn't run here)
  - `test/live/acceptance.test.ts`
- Delete: `test/fixtures/github/Items.json`, `Search.json`, `PullStatus.json`, `test/integration/scope.test.ts`.
- Test: rewrite `test/integration/cycle.test.ts`, `init.test.ts`, `test/unit/store.test.ts`, `config.test.ts` and `graphql-parse.test.ts` (the Details rows).

**Interfaces:**
- Consumes: T1's `plan.ts` and T3's `searchAssigned`.
- Produces:
  ```ts
  // types.ts
  export const ISSUE_FIELDS = ["title", "body", "state", "stateReason", "labels", "assignees"] as const;
  export const PROJECT_FIELDS = ["Status"] as const;
  export interface GhIssue { nodeId; number; repo; title; body; state: "OPEN" | "CLOSED"; stateReason: string | null;
    author; createdAt; updatedAt; closedAt: string | null; labels: string[]; assignees: string[]; links: Link[];
    comments: GhComment[]; commentsEndCursor: string | null }        // no status: Status comes from the list
  export interface Link { kind: LinkKind; from: string; to: string; fromNumber?: number; toNumber?: number } // numbers let an out-of-scope end render as #n
  export interface HubIssue { id; nodeId; number; version; fields; comments; author; createdAt; updatedAt;
    closedAt: string | null; statusChangedAt: string | null; claim; progress; links: Link[]; gone? }  // no prs, itemId
  export interface CycleReport { startedAt; finishedAt; pulled: number; gone: number; expired: number; points: number; paused?: "budget" | "unreachable" }
  // delete GhPr, PrChecks; Link and LinkKind stay
  // config.ts
  export interface HubConfig { repo; repoId; projectId; port; dbPath; intervalMs; steps: Step[] | null; ignoredKeys: string[] }
  // store.ts
  Store.upsertFromGitHub(gh: GhIssue, row: ListedIssue): { issue: HubIssue; created: boolean; changed: boolean; comments: CommentSyncResult } // one tx
  Store.applyListed(row: ListedIssue): { issue: HubIssue; changed: boolean } | null      // held issues only; status, state, closedAt, clears gone
  Store.heldRefs(): HeldRef[]
  Store.purge(id: IssueId): void       // the issue and its fields, comments, history, and the links touching its node
  Store.putLinks(node: string, links: Link[]): void   // kept: replaces every stored link touching node with GitHub's set
  Store.getLinks(id: IssueId): Link[]                 // kept
  // cycle.ts
  export interface CycleDeps { store; gh; events; clock; hubLogin: string; repo: string; log? }
  export async function runCycle(deps: CycleDeps): Promise<CycleReport>
  // init.ts
  export async function initHub(deps: { store; gh; repo: string }): Promise<{ issues: number; comments: number }>
  ```
- **Cycle order:**
  1. Budget, as today.
  2. Every page of the open search.
  3. Every page of the closed search with `closedSince(meta "lastCycleAt", now)`.
  4. If `optionsStale(statuses, fieldDefs Status options)`, re-read `projectFields` once and save `fieldDefs`.
  5. `detailsWanted` → `issueDetails` + `moreComments`.
  6. Apply each listed row: upsert when detailed (its links replace the stored set through `putLinks`, in the same transaction), else `applyListed`. Publish `issue.created`, `issue.updated` and `comment.*` with `{ issue, by: null }`.
  7. `leavers` → `markGone(id, "left the scope")` + `issue.updated`.
  8. `expired` → publish `issue.updated` with `gone: "older than 30 days"`, then `purge`.
  9. Set meta `lastCycleAt` = `startedAt`, `lastCycle` and `recentCycles`.

  A transient `GitHubError` anywhere in steps 2–5 pauses before anything is applied.
- **Init:**
  - Reads `viewerLogin`, `projectFields`, `assignableUsers` and `repoMeta`.
  - Runs the open search plus `closedSince(null)`, then details for all of them.
  - Upserts the issues with `statusSince({isNew:true,…})`.
  - Sets meta `hubLogin`, `repo` and `lastCycleAt`.
- **Scope ends.** Delete `Store.scope`, `scopeLabel`, `inScope`, `worthReading`, `visible`, `view`, `openPrs`, `prsWithoutIds`, `missedPrsWithoutIds`, `setPrs`, `seenAt`, `setSeen`, `setItem`, `setGitHubIds`, `setLinkBase`, `linkBase`, `base`, `baseMap` and `setBase`. `putLinks` and `getLinks` stay. Also delete meta `assignees` and the `api.ts` and `publish` calls to `store.view`. `listIssues` returns every issue that isn't gone.
- **Config.** `loadHubConfig` puts `"assignees"` in `ignoredKeys` when present, whatever its value. `main.ts` logs `{ level: "warn", msg: "hub.json: assignees is ignored; the hub reads the issues assigned to its own login" }`.
- **Details fragment** keeps `parent { id number }`, `subIssues(first: 50)`, `blockedBy(first: 50)`, `blocking(first: 50)` and `relatesTo(first: 50)`, each selecting `nodes { id number }`. `parseIssue` fills `fromNumber` and `toNumber`; the issue's own end takes its own number. The `links` table gains `src_number` and `dst_number` (nullable), added with the same additive `ALTER` pattern and folded into v3 by T5.
- **StoreOptions.** `options()` and `milestones()` go. `repoMeta` keeps labels and project. The `milestones` selection leaves `Q.RepoMeta`.

- [ ] **Step 1: Write the failing tests.**
  - **Setup.** `setupCycle()` now runs `initHub` on the seeded fake at `2026-11-19T12:00:00Z` and clears `fake.calls`. The issue in `#n` below is one of the hub login's assigned open issues. Take its number from `fake` and don't hard-code it.
  - **`cycle.test.ts`:**

  | # | Test | Asserts |
  | --- | --- | --- |
  | C1 | quiet cycle | run → ops are exactly `["rateLimit","searchAssigned","searchAssigned"]`; report `{pulled:0,gone:0,expired:0,points:2}`; no events |
  | C2 | Status change without updatedAt | `setStatusOnGitHub(n,"In review")`, run → `fields.Status === "In review"`, `statusChangedAt === clock.now().toISOString()`, no `issueDetails` call, exactly one `issue.updated` for `n` |
  | C3 | title edit details one issue | `editOnGitHub(n,{title:"T2"})`, run → one `issueDetails` call with args `[nodeId of n]`; title `"T2"`; version +1 |
  | C4 | new assigned issue | `createOnGitHub(...)` then `assignOnGitHub(m,[HUB_LOGIN])`, run → `issue.created` for `m`; details args `[node of m]` |
  | C5 | unassigned leaves, claimed stays | `assignOnGitHub(n,["alex"])`, run → `getIssue(n).gone === "left the scope"`, `listIssues()` lacks `n`, an `issue.updated` with `gone`; same for a claimed `k` → not gone |
  | C6 | closed on GitHub | `closeOnGitHub(n)`, run → `fields.state === "CLOSED"`, `closedAt` set, still in `listIssues()` |
  | C7 | aged out | close `n`, run, `clock.advance(31*86_400_000)`, run → `getIssue(n) === null`; one `issue.updated` with `gone:"older than 30 days"`; report `expired:1` |
  | C8 | unknown Status | `setOptions("Status",[…,"Shipped"])`, `setStatusOnGitHub(n,"Shipped")`, run → one `projectFields` call; meta `fieldDefs` Status options include `"Shipped"`; `fields.Status === "Shipped"` |
  | C9 | still unknown after re-read | `setStatusOnGitHub(n,"Ghost")` (not an option), run → no throw, exactly one `projectFields` call; `fields.Status === "Ghost"` |
  | C10 | hub down for days | meta `lastCycleAt` = 2 days before now, `closeOnGitHub(n)` with clock 1 day back, run → the closed query has `closed:>=` 2 days − 10 min before now; `n` is CLOSED |
  | C11 | pages the open search | `addIssues(130,{assignees:[HUB_LOGIN]})`, run → 2 open `searchAssigned` calls; `listIssues().length === 140` (130 plus the 10 init imported); none gone |
  | C12 | comment on GitHub | `commentOnGitHub(n,"alex","hi")`, run → one `comment.created` for `n` |
  | C13 | reassigned back | after C5's run, `assignOnGitHub(n,[HUB_LOGIN])`, run → `gone` undefined; `issue.updated` |
  | C14 | not on the Project | `removeFromProject(n)`, run → `fields.Status === null` |
  | C15 | unreachable | `failNext("searchAssigned","network")`, run → `paused:"unreachable"`; no issue changed; meta `lastCycleAt` unchanged |
  | C17 | a removed sub-issue disappears | `linkOnGitHub({kind:"parent",from:node n,to:node c})` (c also mine), run; then `linkOnGitHub(same, true)`, run → `getIssue(n).links` and `getIssue(c).links` lack it; no `link_base` read or write |
  | C18 | an out-of-scope link is kept | `linkOnGitHub({kind:"blocked_by",from:node n,to:node x})` with `x` assigned to alex, run → `getIssue(n).links` contains `{kind:"blocked_by",from:node n,to:node x,toNumber:x}`; `getIssue(x) === null`; no details call for `x` |

  - **`init.test.ts`:**
    - **"imports open + closed in 30 days":** returns `issues === 10`, which is 9 open plus 1 closed.
    - **"init makes only reads":** ops ⊆ `viewerLogin, projectFields, assignableUsers, repoMeta, searchAssigned, issueDetails, moreComments, rateLimit`.
    - **"Done issue enters Done at closedAt":** the closed Done issue's `statusChangedAt === closedAt`. An open Ready one has `statusChangedAt === createdAt`.
    - **"130 comments":** 130 comments import, as today.
    - **"meta":** `hubLogin`, `repo` and `lastCycleAt` are set.
  - **`store.test.ts`:**
    - **"upsert new then same":** the first upsert gives `created:true`. Upserting the same snapshot again gives `changed:false` and leaves the version alone.
    - **"title change writes github history":** the history row has `source:"github"` and `by:null`.
    - **"applyListed on an unknown node":** returns `null` and inserts nothing.
    - **"applyListed clears gone":** a gone issue comes back with `gone` undefined.
    - **"purge":** removes the rows in `issues`, `fields`, `comments` and `history`.
  - **`config.test.ts`:** "assignees is ignored". `assignees: ["x"]`, `"all"` and `[]` each load without throwing and give `ignoredKeys: ["assignees"]`. A config without the key gives `[]`.
  - **`graphql-parse.test.ts`:**
    - The recorded `Details.json` still parses. Extra fields like PRs and projectItems are ignored.
    - "details of #1 parse with 4 sub-issue links": the existing epic test stays, now on the trimmed parser.
    - "link ends carry numbers": a hand-built node `{id:"I_1",number:1,subIssues:{nodes:[{id:"I_2",number:2}]},blockedBy:{nodes:[{id:"I_9",number:9}]}}` → links `[{kind:"parent",from:"I_1",to:"I_2",fromNumber:1,toNumber:2},{kind:"blocked_by",from:"I_1",to:"I_9",fromNumber:1,toNumber:9}]`. The recorded fixture's link nodes have no `number`, so they parse with the numbers undefined.
    - `ISSUE_FRAGMENT` contains `subIssues`, `blockedBy`, `blocking`, `relatesTo` and `parent`, and doesn't contain `closedByPullRequestsReferences`, `projectItems` or `milestone`.
- [ ] **Step 2:** `bun test test/integration/cycle.test.ts test/integration/init.test.ts test/unit/store.test.ts test/unit/config.test.ts` fails on the new signatures.
- [ ] **Step 3: Implement.** Order: types and config, then the fake, store, queries, graphql, cycle, init, server and main.
- [ ] **Step 4:** `bun run check`, which must pass. The live test (`test/live`) only has to type-check.
- [ ] **Step 5:** Commit `feat(sync): each cycle reads the assigned issues and their Status, details only what changed`.

### Task 5: Schema v3 and the migration

**Files:**
- Create: `src/store/drops.ts`, `test/fixtures/store/v2.sql` (copy the `DDL` verbatim from `git show 0fc1ee7:src/store/schema.ts`, the schema before this plan, plus the `INSERT INTO schema_version VALUES (2)`).
- Modify: `src/store/schema.ts`, `src/store/store.ts`, `src/shared/types.ts`, `src/hub/main.ts`.
- Test: `test/unit/drops.test.ts`, `test/unit/migrate.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // drops.ts — imports nothing
  export interface DropInput { changes: { id: number; issue: string; field: string }[]; comments: { id: number; issue: string }[];
    localIssues: string[]; conflicts: { issue: string; field: string }[] }
  export interface DropSummary { counts: { changes: number; comments: number; localIssues: number; conflicts: number };
    ids: { changes: number[]; comments: number[]; localIssues: string[]; conflicts: string[] }; text: string }
  export function dropSummary(d: DropInput): DropSummary
  // schema.ts
  export const SCHEMA_VERSION = 3;
  export function migrate(db: Database): DropSummary | null      // null for a fresh or already-v3 store
  // store.ts
  readonly migration: DropSummary | null                         // what the constructor's migrate() dropped
  static backupBefore(path: string, dest: string): boolean        // VACUUM INTO dest when path exists at version < 3 and dest doesn't exist
  // types.ts
  export type NoteKind = "note" | "question" | "answer";
  export interface HubComment { id: number; ghId: number | null; author: string; body: string; createdAt: string; updatedAt: string;
    deleted: boolean; local: boolean; kind: NoteKind | null; options: string[] | null }
  HubIssue.needsYou: NeedsYou | null                              // built from the columns; always null until T6 writes it
  ```
- **v3 DDL:**
  - Tables: `schema_version`, `issues`, `fields`, `comments`, `links`, `history`, `users`, `meta`.
  - `links`: `(kind, src, dst, src_number, dst_number)`, primary key `(kind, src, dst)`.
  - `issues`: `(id, node_id, number, repo, version, author, created_at, updated_at, closed_at, status_changed_at, claim, gone, gh_updated_at, progress, needs_you_at, needs_you_by, needs_you_host, needs_you_terminal)`.
  - `comments`: `(id, issue, gh_id, node_id, author, deleted, body, created_at, updated_at, local INTEGER NOT NULL DEFAULT 0, kind TEXT, options TEXT)`. `options` is a nullable JSON list, set only on questions.
- **`migrate` from v1 or v2, in one transaction:**
  1. Add `progress` if missing (v1).
  2. Collect a `DropInput`: changes in state `pending` or `failed`; comments in state `pending`; issues `LIKE 'L-%'`; every `conflicts` row.
  3. Write `dropSummary` to meta `migrationV3`.
  4. Reset every `fields` row that has a `base` row to the base value.
  5. Set `gh_updated_at = NULL` on issues named in the drop input, so the first cycle re-reads them.
  6. Delete the `L-` issues with their `fields`, `comments`, `history` and links, then the pending comments.
  7. Drop the tables `changes`, `conflicts`, `base`, `link_base`, `seen` and `items` (`links` stays and gains `src_number` and `dst_number` if missing), and the columns `issues.prs`, `issues.matched_at`, `comments.hub_user`, `comments.via_hub` and `comments.state`.
  8. Delete the `fields` rows for names outside `ALL_FIELDS`.
  9. Add the new columns.
  10. Delete the meta keys `lastItemsPull`, `lastSearchPull`, `lastReconcile`, `prsWithoutIdsMissed`, `nextLocalId`, `assignees` and `milestones`.
  11. Set the version to 3.
- **`main.ts`, before `new Store(cfg.dbPath)`:** call `Store.backupBefore(cfg.dbPath, join(dirname(cfg.dbPath), "backups", "hub-pre-v3.sqlite"))`, creating the folder. After opening, when `store.migration` is set, log `{ msg: "schema v3", ...summary.counts, ids: summary.ids }` and print `summary.text` to stderr.

- [ ] **Step 1: Write the failing tests.**

  | Test (file) | Asserts |
  | --- | --- |
  | summary counts and text (`drops.test.ts`) | changes `[{id:9},{id:4}]`, comments `[{id:17}]`, local `["L-2"]`, conflicts `[{issue:"12",field:"Status"}]` → counts `{changes:2,comments:1,localIssues:1,conflicts:1}`, ids `{changes:[4,9],comments:[17],localIssues:["L-2"],conflicts:["12/Status"]}`, text `"dropped 2 changes [4, 9], 1 comment [17], 1 local issue [L-2], 1 conflict [12/Status]"` |
  | nothing to drop (`drops.test.ts`) | empty input → all counts 0, text `"nothing unpushed to drop"` |
  | plural and omitted kinds (`drops.test.ts`) | only 2 comments `[3,1]` → text `"dropped 2 comments [1, 3]"` |
  | v2 → v3 (`migrate.test.ts`) | **v2 db from `v2.sql`:** issue `8`: base Status `Ready`, field Status `In review`, pending Status change, failed Priority change, pending comment (gh_id null), posted via-hub comment gh_id 555. `L-2`: fields, history, a pending create, a pending comment. Conflict `12/Status`; rows in `links`, `link_base`, `seen`, `items`; `prs` JSON. **After `new Store(path)`:** `migration.counts` = `{changes:3,comments:2,localIssues:1,conflicts:1}`; `schema_version` 3; `sqlite_master` has none of the 6 dropped tables (`changes`, `conflicts`, `base`, `link_base`, `seen`, `items`); "links kept": `links` keeps its rows and has `src_number`, `dst_number`; `PRAGMA table_info(issues)` lacks `prs`, `matched_at` and has the 4 `needs_you_*` and `closed_at`; `comments` lacks `hub_user`, `via_hub`, `state` and has `local`, `kind`, `options`; `getIssue("8").fields.Status === "Ready"`; no `fields` row named `Priority`; `getIssue("L-2") === null` and 0 rows for `L-2` in `fields`, `comments`, `history`, `links`; comment `ghId 555` kept with its body; `gh_updated_at` of `8` is null; meta `migrationV3` equals `migration`; meta `lastItemsPull`, `assignees`, `nextLocalId` are null |
  | v1 → v3 (`migrate.test.ts`) | the same db without `progress` at version 1 → the same results, plus a `progress` column |
  | idempotent (`migrate.test.ts`) | reopen the migrated file → `migration === null`; a row count per table is unchanged |
  | fresh store (`migrate.test.ts`) | `new Store(":memory:")` → version 3, `migration === null`, `getIssue` of an upserted issue has `needsYou: null` and comments with `local:false, kind:null, options:null` |
  | backup before (`migrate.test.ts`) | v2 file → `backupBefore` returns true, dest exists at version 2; again → false, because dest exists; v3 file → false; missing path → false |
- [ ] **Step 2:** `bun test test/unit/drops.test.ts test/unit/migrate.test.ts` fails because the module and v3 don't exist yet.
- [ ] **Step 3: Implement.** Use `ALTER TABLE … DROP COLUMN`. Bun's SQLite is newer than 3.35. Check with `select sqlite_version()` in a test, and record the version in Deviations if it's lower.
- [ ] **Step 4:** `bun run check`, which must pass. Commit `feat(store): schema v3; the migration drops unpushed work and logs what it dropped`.

### Task 6: Needs you and local notes in the hub

**Files:**
- Modify: `src/store/store.ts`, `src/hub/api.ts`, `src/sync/cycle.ts`, `src/sync/needs.ts` (options; see Deviations), `src/shared/types.ts` (`EVENT_TYPES` gains `"note"`).
- Test: `test/unit/needs.test.ts` (checkOptions rows), `test/unit/store-needs.test.ts`, `test/integration/needs-api.test.ts`, `test/integration/cycle.test.ts` (C16).

**Interfaces:**
- Consumes: `nextFlag` (T1); the v3 columns and `HubIssue.needsYou` (T5).
- Extends T1's `src/sync/needs.ts` (recorded in Deviations): the `ask` event gains `options?: string[]`, `FlagStep.note` gains `options: string[] | null`, and a pure `checkOptions` is added.
- Produces:
  ```ts
  export const MAX_OPTIONS = 6, MAX_OPTION_LEN = 200;          // needs.ts
  export function checkOptions(raw: unknown): string[] | null  // needs.ts; trims; undefined, null or [] → null; throws ValidationError (field "options")
  Store.ask(id, a: { text: string; options?: string[] | null; by: string; host: string | null; terminal: string | null }): HubIssue
  Store.answer(id, text: string, by: string, expectedVersion: number): HubIssue   // StaleVersionError, StateError
  Store.clearFlag(id, by: string, how: "done" | "resume" | "drag", expectedVersion: number): HubIssue
  Store.addNote(id, text: string, by: string): HubIssue
  Store.flaggedIds(): IssueId[]          // flagged, open, not gone; numeric order
  // API (role write; text 1–65 536 chars after trim, else 422)
  POST /issues/:id/ask    { text, options?, host?, terminal? } → 200 HubIssue; options through checkOptions (422); event needs_you
  POST /issues/:id/answer { text, version }            → 200; 409 stale { current } or 409 state; event needs_you
  POST /issues/:id/clear  { version, how }             → 200; how not in done|resume|drag → 422; event needs_you when it changed
  POST /issues/:id/notes  { text }                     → 201 HubIssue; event note
  // needs_you and note events: data = { issue: HubIssue, by: string }
  // GET /meta: me.needsYou = store.flaggedIds()
  ```
- Every store write runs `nextFlag` and writes the note in the same transaction. Every write that changes something bumps `version` and `updated_at`.
- **Missing terminal.** When `ask` gets no `terminal`, the hub takes `claim.terminal` and `claim.host`. When it gets one, it takes the body's `host` with it.
- **Close rule in the cycle.** When `upsertFromGitHub` or `applyListed` moves a held issue to CLOSED while it's flagged, the store applies `nextFlag(…, {kind:"closed"})` in the same transaction. The cycle publishes `needs_you` with `by: null`.
- **`syncComments`** only ever touches rows with `local = 0`.

- [ ] **Step 1: Write the failing tests.**

  | Test (file) | Asserts |
  | --- | --- |
  | ask (`store-needs.test.ts`) | `ask("12",{text:"Run gh auth login",by:"mbp",host:"mac",terminal:"t3"})` → `needsYou {at: now, by:"mbp", host:"mac", terminal:"t3"}`; last comment `{local:true, kind:"question", author:"mbp", body:"Run gh auth login", ghId:null}`; version +1 |
  | ask with options (`store-needs.test.ts`) | `ask("12",{text:"Which store?",options:["SQLite","Postgres"],…})` → the question note has `options ["SQLite","Postgres"]`; a later `answer("12","SQLite",…)` note has `body "SQLite"` and `options null` |
  | checkOptions (`needs.test.ts`) | `undefined`, `null`, `[]` → `null`; `[" SQLite ","Postgres"]` → `["SQLite","Postgres"]`; 7 items → `ValidationError` "at most 6 options"; `["a","  "]` → "an option is empty"; a 201-char item → "an option is over 200 characters"; `["a"," a"]` → "options must be unique"; `"a"` (not a list) or `[1]` → "options must be a list of strings" |
  | ask again (`store-needs.test.ts`) | second ask with `terminal:"t4"` → same `at`, `terminal:"t4"`; two question notes |
  | ask on closed (`store-needs.test.ts`) | issue state CLOSED → `StateError` |
  | answer (`store-needs.test.ts`) | `answer("12","yes","tiago",v)` → `needsYou null`; an answer note by `tiago`; `answer` with `v-1` → `StaleVersionError`; `answer` again with fresh version → `StateError` |
  | clear (`store-needs.test.ts`) | flagged → `clearFlag(…,"done",v)` → `needsYou null`, no new comment; unflagged → version unchanged |
  | notes (`store-needs.test.ts`) | `addNote("12","tests pass","mbp")` → kind `"note"`, `local:true`; version +1 |
  | a cycle never touches local notes (`store-needs.test.ts`) | after notes, `syncComments("12", [], login, {complete:true})` → all local notes remain, unchanged `body` and `deleted:false` |
  | flaggedIds (`store-needs.test.ts`) | flags on 12, 13 (closed afterwards on GitHub), 7 (gone) → `["12"]` |
  | ask route (`needs-api.test.ts`) | write token `POST /issues/12/ask {text:"hi",host:"mac",terminal:"t3"}` → 200; one event `needs_you` with `data.issue.id "12"`, `data.by "alex"` |
  | ask falls back to the claim (`needs-api.test.ts`) | issue claimed with host `"mac"`, terminal `"t9"`; ask without terminal → `needsYou.terminal "t9"`, `host "mac"` |
  | ask validation (`needs-api.test.ts`) | empty or whitespace text → 422; 65 537 chars → 422; read token → 403; `/issues/999/ask` → 404 |
  | ask options validation (`needs-api.test.ts`) | `options` of 7 → 422 `{field:"options"}`; `[""]` → 422; a 201-char option → 422; `["x","x"]` → 422; `["SQLite","Postgres"]` → 200 and the question carries them; nothing is stored on a 422 (comment count unchanged, `needsYou` unchanged) |
  | answer route (`needs-api.test.ts`) | stale version → 409 with `current`; fresh → 200 `needsYou null`; repeat with the new version → 409 `{error:"nothing is waiting on an answer"}` |
  | clear route (`needs-api.test.ts`) | `{version, how:"drag"}` → 200 `needsYou null`; `how:"x"` → 422 `allowed ["done","resume","drag"]` |
  | notes route (`needs-api.test.ts`) | `POST /issues/12/notes {text:"n"}` → 201; one event `note` |
  | meta counts flags (`needs-api.test.ts`) | after ask on 12 → `GET /meta` `me.needsYou` = `["12"]`; after answer → `[]` |
  | routes listed (`needs-api.test.ts`) | `ROUTES` contains the four routes |
  | C16 flagged issue closed on GitHub (`cycle.test.ts`) | `store.ask(n,…)`, `closeOnGitHub(n)`, run → `needsYou null`; last comment `{kind:"answer", author:"hub", body:"issue closed", local:true}`; one `needs_you` event with `by: null` |
- [ ] **Step 2:** `bun test test/unit/store-needs.test.ts test/integration/needs-api.test.ts test/integration/cycle.test.ts` fails because the routes and methods are missing.
- [ ] **Step 3: Implement.** Reuse the old `commentBody` validation as `textBody(body, "text")`.
- [ ] **Step 4:** `bun run check`, which must pass. `contract.test.js` stays green: `EVENT_TYPES` only grew.
- [ ] **Step 5:** Commit `feat(hub): Needs you flag, questions, answers and local notes`.

### Task 7: `hgs ask`, `note`, `resume`, `show`, and the launch prompt

**Files:**
- Modify: `src/cli/commands.ts`, `client.ts`, `src/shared/agent-runs.ts`, `mod/lib/runs.js` (the mirrored `DEFAULT_START_PROMPT` only).
- Test: `test/integration/hgs.test.ts`, `test/unit/agent-runs.test.ts`, `test/unit/launch.test.ts` (prompt fixtures if any), `test/mod/contract.test.js` (unchanged; it must pass).

**Interfaces:**
- Consumes: T6's routes.
- Produces: `HubClient.ask(id, text, options, host, terminal)`, `answer(id, text, version)`, `clear(id, version, how)` and `note(id, text)`.
- Commands:
  - `hgs ask <id> <text…> [--option <choice>]…` sends the options (repeatable `--option`, in order; none → omitted), `env.host` and `env.terminal`. It prints `asked on #<n>: waiting for the author`, with ` (<N> options)` appended when it sent any. The hub validates them; a 422 exits 1 with the hub's message.
  - `hgs note <id> <text…>` prints `noted on #<n>`.
  - `hgs resume <id>` runs `show`, then `clear(version, "resume")`. It prints `resumed #<n>`, or `nothing was waiting on #<n>` when the issue wasn't flagged. Both exit 0.
  - `--json` prints the HubIssue for each of these.
- `issueLine` drops the sync state and shows `[needs you]` when flagged.
- `issueText`:
  - drops the removed fields (Priority, Size, Estimate, Iteration, the dates, milestone, `Worker`);
  - adds `Needs you since <at> (asked by <by>)` when flagged;
  - prints each comment as `— <author> <createdAt>` plus ` · local <kind>` for local ones, and under a question with options a line `  options: <a> · <b>`.
- `USAGE` lists `ask`, `note` and `resume`, and drops the removed commands.
- `DEFAULT_START_PROMPT` becomes, exactly:
  ```
  You are the lead for issue #{n} "{title}" ({url}) on this repo's board.
  1. Run `hgs start {n} --agent {name}` first. It claims the issue on the hub.
  2. Follow the factory-lead loop. When you begin each step, report it:
     `hgs step {n} <intake|design|plan|tree|assign|implement|pr|verify|review|merge|close>`.
     Report a repeated verify or fix pass by running the same step again.
  3. When the PR is open, run `hgs review {n} --pr <its number>`.
  4. When the loop closes the issue, run `hgs step {n} close`, then `hgs stop {n} --clean`.
  When you need the author to answer or do something by hand (run a command, log in, approve), run `hgs ask {n} "<question or what to run>"` and wait for the reply.
  When the answer is one of a few choices, add `--option "<choice>"` for each (at most 6).
  For progress notes only the author needs to see, run `hgs note {n} "<text>"`.
  ```

- [ ] **Step 1: Write the failing tests.**

  | Test (file) | Asserts |
  | --- | --- |
  | ask (`hgs.test.ts`) | env `HC_TERMINAL_ID=t3`, `hgs ask 12 Run gh auth login` → exit 0, stdout `asked on #12: waiting for the author`; hub issue `needsYou.terminal "t3"`, last question body `"Run gh auth login"` |
  | ask with options (`hgs.test.ts`) | `hgs ask 12 Which store? --option SQLite --option Postgres` → stdout `asked on #12: waiting for the author (2 options)`; last question `options ["SQLite","Postgres"]`; 7 `--option`s → exit 1, stderr contains `at most 6 options` |
  | show prints options (`hgs.test.ts`) | after that ask, `hgs show 12` contains the line `  options: SQLite · Postgres` |
  | note (`hgs.test.ts`) | `hgs note 12 tests pass` → `noted on #12`; kind `note` |
  | resume (`hgs.test.ts`) | flagged → `resumed #12`, flag null; again → `nothing was waiting on #12`, exit 0 |
  | show (`hgs.test.ts`) | flagged with one question → text contains `Needs you since` and `· local question`; no `Priority:` line |
  | list (`hgs.test.ts`) | flagged 12 → its line ends with `[needs you]`; no line contains `(pending)` |
  | prompt (`agent-runs.test.ts`) | `DEFAULT_START_PROMPT` has none of `"Use hgs, not gh"`, `"hgs edit"`, `"hgs comment"`, `"moves the issue"`; contains `hgs ask {n}`, `hgs note {n}` and `--option "<choice>"`; `fill(…)` of it with `n`, `title`, `url`, `name` leaves no `{…}` |
- [ ] **Step 2:** `bun test test/integration/hgs.test.ts test/unit/agent-runs.test.ts` fails on the unknown commands and the old prompt.
- [ ] **Step 3: Implement.** Copy the prompt into `mod/lib/runs.js` byte for byte.
- [ ] **Step 4:** `bun run check`, which must pass (`contract.test.js` checks the mirror). Commit `feat(cli): hgs ask, note and resume; the launch prompt asks through hgs`.

### Task 8: Pane — strip what the hub no longer does

**Files:**
- Delete: `mod/lib/pr.js`, `mod/ui/editors.js`, `test/mod/edit.test.js`, `test/mod/pr.test.js`.
- Modify:
  - `mod/lib/`: `format.js`, `tokens.js`, `view.js`, `nav.js`, `keys.js`, `model.js`, `issue-page.js`, `sort.js`, `columns.js`, `table.js`, `layout.js`, `settings.js`, `sample.js`
  - `mod/actions.js`, `mod/main.js`, `mod/boardtab.js`
  - `mod/ui/`: `card.js`, `row.js`, `columns.js`, `table.js`, `issue.js`, `fields.js`, `popup.js`, `header.js`, `comments.js`, `settings.js`
  - `test/mod/fixtures.js`, `sample.js` (HubIssue v3 shape: no `sync`, `prs` or `itemId`; `links` with `fromNumber`/`toNumber`; `needsYou: null`, `closedAt`; comments `{local, kind}`)
- Test: rewrite `test/mod/format.test.js`, `tokens.test.js`, `view.test.js`, `nav.test.js`, `keys.test.js`, `model.test.js`, `issue-page.test.js`, `sort.test.js`, `columns.test.js`, `table.test.js`, `settings.test.js` and `api.test.js` where they cover removed code.

**Removed (exhaustive):**
- **Sync state:**
  - `format.js` `syncMeta`, `syncBadge`, `syncTooltip`, `errorRetry`
  - `tokens.js` `syncStyle`
  - `view.js` `syncOf`, `hubBorn`, `conflictText`, `commentView`'s `conflictIds`, `headerView`'s `errorCount`
  - `layout.js` `NEVER_DROP`'s `"sync"` and `"errorPill"`
  - `issue-page.js` `markOf` and the conflict and error notices
  - the cycle strip's "waiting" and error parts
  - Settings' Waiting and Errors rows
- **Editing:**
  - `nav.js` `pickerSpec`, `pickPatch`, `resolveStale`, `staleNote`, `linkKinds`, `issueSearchSpec`, `workerAction`, `pushErrorToast`, `newStatus`
  - `rowMenuSpec`'s `pick:*` and `close` items
  - `actions.js` `write`, `editField`, `newIssue`, the link, comment, editor and delete actions
  - the New issue (`plus`) icons and keys, and the column `+ New` buttons
  - the comment composer (T10 adds the Local note box)
  - the picker popups in `ui/popup.js`, keeping the row menu, the Agents popup and the filter menus
- **Linked PRs:** `pr.js`, the `prs` table column, cell and popup, `rowMenuSpec`'s `githubPr` and `⇧G`, and `issue-page` Development PRs (Development keeps Local).
- **Link editing:** the Relationships section's add and remove controls, and the link pickers. **Kept, read-only:** `model.js` `byNode`, `children`, `parent`, `progress` and `linksOf`; the Sub-issues column, sort key and cell; parent chips on rows and cards; Table nesting and folds by parent; the blocked dot; the Relationships section.
- **Out-of-scope link ends render as `#<n>`.** `model.linksOf` keeps a link whose other end isn't held as `{ kind, label, issue: null, ref: "#<n>" }` (from `fromNumber`/`toNumber`; no number → the row is skipped, as today). New `model.subIssueRows(issue)` returns held children as `{ issue }` and out-of-scope ones as `{ issue: null, ref }`. `progress` still counts held children only.
- **Sort keys and columns:** `SORT_KEYS` loses `priority`, `size`, `target` and `prs`. `MOVABLE` becomes `["sort","local","assignees","status","agent","progress"]`. `issue-page`'s Project box shows Status only.
- **The issue view is read-only.** `issueView(...).editable` is always false, and it gains `openOnGitHub: "https://github.com/<repo>/issues/<n>"`.

- [ ] **Step 1: Read `docs/pane-design.md` "Read-only hub (v3)" and its V3 artboards.** Adjust this task's visual details to that section: what the read-only issue view shows, and where "Open on GitHub" sits. If it contradicts this task's removal list, follow the spec and record the conflict in Deviations.

- [ ] **Step 2: Write the failing tests** (rewrites).

  | Test (file) | Asserts |
  | --- | --- |
  | sort keys (`sort.test.js`) | `SORT_KEYS.map(k=>k.id)` = `["board","updated","created","number","title","assignee","progress","agent","local"]`; `parseSort("priority:asc")` and `parseSort("prs:desc")` → `BOARD_SORT` |
  | saved layouts (`columns.test.js`) | `parseLayout({v:1,order:["prs","local","progress","status"]}).order` = `["local","progress","status","sort","assignees","agent"]`; `MOVABLE` as above |
  | no sync exports (`format.test.js`) | `syncBadge`, `syncTooltip`, `syncMeta`, `errorRetry` are `undefined`; `pausedBanner({paused:{since:"2026-11-19T12:31:00"}})` → `"GitHub reads paused since 12:31"`; `cycleStrip` never contains `"waiting"` |
  | cards and rows (`view.test.js`) | `cardView` and `rowView` results have no keys `syncGlyph`, `errorPill`, `note`; `headerView` icons never contain `"plus"`; `headerView(...)` has no `errorCount` |
  | row menu (`nav.test.js`) | `rowMenuSpec(issue,"o/r")` option values = `["open","openBeside","copyLink","github"]`; with a start spec and a startable issue, a first group `["start"]` |
  | read-only issue (`issue-page.test.js`) | `properties(issue)` keys ⊆ `["assignees","labels","project","relationships","agents","development"]`; the relationships section has no add or remove actions; the `project` box rows = `[Status]`; `issueView(...).editable === false`; `.openOnGitHub === "https://github.com/o/r/issues/12"`; `notices` has no `conflict` or `error` kinds |
  | links kept (`model.test.js`) | the existing `children`, `parent`, `progress` and `linksOf` tests pass on the v3 fixtures |
  | an out-of-scope link renders as #n (`model.test.js`) | issue 12 with `{kind:"blocked_by",from:"I_12",to:"I_41",fromNumber:12,toNumber:41}` and no issue 41 held → `linksOf(12)` = `[{kind:"blocked_by",label:"Blocked by",issue:null,ref:"#41"}]`; a parent link to an unheld child `#43` → `subIssueRows(12)` contains `{issue:null,ref:"#43"}` and `progress(12)` ignores it |
  | table (`table.test.js`) | no cell key `prs`; the existing nesting, fold-by-parent and blocked-dot rows pass unchanged |
  | keys (`keys.test.js`) | `keyAction(board, "n")` → `null` |

  Keep every agent, review, Local and filter test as it is. Their existing assertions pass unchanged (AC 18).
- [ ] **Step 3:** `bun test test/mod` fails on the stale exports and keys.
- [ ] **Step 4: Delete the code; rewire `main.js`, `boardtab.js` and `actions.js`.** `herdr-app check mod` must load.
- [ ] **Step 5:** `bun run check`, which must pass. Commit `refactor(pane): read-only board — no sync state, editors, New issue or PRs`.

### Task 9: Pane — columns: Needs you, Status, Archive

**Files:**
- Create: `mod/lib/placement.js`.
- Modify: `mod/lib/model.js` (`sections`), `view.js` (`columnView`, `sectionView`), `table.js` (grouping), `runs.js` (`blockedIds`; delete `needsYouFirst`), `settings.js` (drop the `needsFirst` pref), `board-tab.js`, `mod/main.js`, `mod/boardtab.js`, `mod/ui/columns.js`, `board.js`, `table.js`.
- Test: `test/mod/placement.test.js` (new), `model.test.js`, `table.test.js`, `runs.test.js`, `board-tab.test.js`, `settings.test.js`, `view.test.js`.

**Interfaces:**
- Produces (`mod/lib/placement.js`, imports nothing):
  ```js
  export const NEEDS_YOU = "Needs you", ARCHIVE = "Archive", DONE = "Done";
  export const LOCAL_ORDER = { needsYou: "first", archive: "last" };   // adjust to pane-design v3
  export function localMidnight(nowMs) {}            // ms of today's 00:00, local time
  export function isArchived(issue, nowMs) {}        // fields.Status === DONE && (statusChangedAt == null || parse < localMidnight)
  export function columnOf(issue, { options, blocked, now }) {}   // → column name; options: [{name,color}]; blocked: Set of ids
  export function boardColumns(issues, { options, blocked, now }) {} // → [{ key, label, color, local, count, issues }] in LOCAL_ORDER + options order
  export function dropAction(fromKey, toKey) {}       // "clear" | null
  ```
- `columnOf` rules, in order:
  1. If `issue.needsYou` (flag) or `blocked.has(id)`, the column is `NEEDS_YOU`.
  2. Otherwise it's `status` when that's an option, else `options[0]?.name ?? status ?? null`.
  3. If that's `DONE` and `isArchived`, the column is `ARCHIVE`.
- `model.sections(filters, sort, { local, blocked, now })` returns `boardColumns` of the filtered issues, sorted within each column as today. Needs you, Done and Archive sort newest first by `needsYou.at` or `statusChangedAt`.
- `blockedIds(issues, agentFor, owner)` skips issues with `fields.state === "CLOSED"`.

- [ ] **Step 1: Read `docs/pane-design.md` "Read-only hub (v3)" for column order, the empty Needs you state and Archive's fold.** Set `LOCAL_ORDER` and the `columnView` and `sectionView` details from it.

- [ ] **Step 2: Write the failing tests.** Options are `Backlog, Ready, In progress, In review, Done`. `now = new Date(2026,10,27,10,0).getTime()` (local time).

  | Test (`placement.test.js` unless named) | Input → expected |
  | --- | --- |
  | localMidnight | `now` → `new Date(2026,10,27).getTime()` |
  | flagged | Ready with `needsYou` → `"Needs you"`; flagged and Done yesterday → `"Needs you"` |
  | blocked | Ready, id in `blocked` → `"Needs you"` |
  | by status | Ready → `"Ready"`; In review → `"In review"` |
  | no or unknown status | `null` → `"Backlog"`; `"Shipped"` → `"Backlog"` |
  | Done today | `statusChangedAt` = today 00:00:00.000 local → `"Done"` |
  | Done yesterday | yesterday 23:59:59.999 local → `"Archive"` |
  | Done, unknown time | `statusChangedAt null` → `"Archive"` |
  | closed elsewhere | CLOSED with Status In progress → `"In progress"`; CLOSED, Done today → `"Done"` |
  | no options yet | options `[]`, status `"X"` → `"X"` |
  | boardColumns order and counts | one issue per case above → keys in `LOCAL_ORDER` + options order; `Needs you` and `Archive` have `local:true`; counts match; an empty Needs you column is present with `count 0` |
  | dropAction | `("Needs you","Ready")` → `"clear"`; `("Needs you","Archive")` → `"clear"`; `("Needs you","Needs you")` → `null`; `("Ready","Needs you")` → `null`; `("Ready","Done")` → `null` |
  | blockedIds skips closed (`runs.test.js`) | my claim, blocked agent, CLOSED → not in the set |
  | needsYouFirst gone (`runs.test.js`) | `needsYouFirst` is `undefined` |
  | buttonStatus union (`board-tab.test.js`) | `meta.me.needsYou ["12"]`, blocked `["12","13"]` → `needsYou 2` |
  | model sections (`model.test.js`) | `sections({}, BOARD_SORT, {blocked:new Set(["7"]), now})` → first section `Needs you` holds `7`; `7` is not also in Backlog |
  | gone drops (`model.test.js`) | `applyEvent({type:"issue.updated", data:{issue:{...i, gone:"older than 30 days"}}})` → `issue(i.id) === null` |
  | groups by column (`table.test.js`) | `tableView` group headers in `boardColumns` order, including `Archive` |
  | needsFirst pref gone (`settings.test.js`) | `parsePrefs({needsFirst:false})` has no `needsFirst` key |
- [ ] **Step 3:** `bun test test/mod` fails because `placement.js` is missing.
- [ ] **Step 4: Implement, and wire the board, column and table views** to `model.sections` with `{ blocked: runs.blocked, now: Date.now() }`.
- [ ] **Step 5:** `bun run check`, which must pass. Commit `feat(pane): Needs you and Archive columns beside the Status columns`.

### Task 10: Pane — answering, Done, drag, and local notes

**Files:**
- Create: `mod/lib/asks.js`.
- Modify:
  - `mod/lib/api.js` (`answer`, `clear`, `note`; `ROUTES_USED` + `POST /issues/:id/answer`, `POST /issues/:id/clear`, `POST /issues/:id/notes`)
  - `mod/lib/model.js` (`EVENTS_HANDLED` and `ISSUE_EVENTS` gain `needs_you` and `note`)
  - `mod/lib/timeline.js`, `view.js` (`commentView`: `tag`, `question`, `options`; `cardView` and `rowView` gain `ask`)
  - `mod/lib/keys.js` (board `r`, `t`, `d`, `p`; issue `r`, `t`, `d`, `p`, `1`–`6`)
  - `mod/actions.js`, `mod/main.js`, `mod/boardtab.js`
  - `mod/ui/card.js`, `row.js`, `columns.js`, `issue.js`, `comments.js`
- Test: `test/mod/asks.test.js` (new), `api.test.js`, `model.test.js`, `view.test.js`, `keys.test.js`, `contract.test.js` (unchanged; it must pass).

**Interfaces:**
- Consumes: T6's routes (and `HubComment.options`); T9's `NEEDS_YOU` and `dropAction`; `matchAgent` from `mod/lib/agents.js`.
- Produces (`mod/lib/asks.js`, imports `format.js` only):
  ```js
  export function openQuestions(issue) {}  // local comments of kind "question" with createdAt >= needsYou.at, oldest first; [] when unflagged
  export const ESC = "\u001b", DISMISS_WAIT_MS = 3000, DISMISS_POLL_MS = 250;
  export function askTarget(at, { terminals, hostname }) {} // at: the flag, or the claim for a permission-only card ({host, terminal})
                                                          // → { terminal, name, here, exists }; here: at.host matches this machine's hostname (agents.js host rule); name: the terminal's name, else its address
  export function askView(issue, { target, blocked, now, typed = false }) {} // the issue view's ask block → null | { kind: "question"|"gone"|"permission", label, questions, options, canReply, canJump, canPeek, dismissFirst, button, terminal, session }
  export function askCard(issue, { target, blocked, now }) {} // board card / panel row → null | { pill, line, optionsHint }; no controls
  export function optionReply(view, n) {}       // 1-based → the n-th option's text, or null (no such option, or !view.canReply)
  export function replyArgs(terminal, text) {} // one paragraph: whitespace runs (newlines too) → one space, trimmed; → ["send", terminal, text + "\n"] | null for blank text
  export function escArgs(terminal) {}         // → ["send", terminal, ESC]
  export async function sendReply(view, text, { exec, isBlocked, sleep, now }) {} // → { typed: boolean, hint: string | null }; deps injected
  export function replyPost(view, text) {}     // → { route: "answer", text } for kind "question" | { route: "note", text: `typed into ${view.session}` } for "permission"
  export function answerRetry(before, current) {} // → { action: "retry", version } | { action: "toast", title }
  // api.js
  answer: (id, text, version) => POST /issues/:id/answer { text, version }
  clear: (id, version, how) => POST /issues/:id/clear { version, how }
  note: (id, text) => POST /issues/:id/notes { text }
  ```
- **Where it shows.** `askCard` feeds `cardView` and `rowView` (key `ask`) for Needs you cards only. `askView` feeds only the issue view's ask block, at the top of the page. A click on a Needs you card opens the issue the way a click on any card does: in the Board tab's side detail pane (as the Table does) or in place in the panel.
- **askCard rules:** kind as `askView`. `pill`: `Question · <short(needsYou.at)>`, `Permission · <short(blocked since, else now)>` or `Agent gone`. `line`: the first line of the newest open question, else `waiting for permission`. `optionsHint`: `<N> options` / `1 option` from the newest open question, else `null`.
- **askView rules:**
  - Flagged and the target doesn't exist → `gone`, "agent gone", no reply, no jump.
  - Flagged, exists, not here → `question`, no reply, no jump.
  - Flagged, here and exists → `question`, `canReply:true`, `canJump:true`.
  - Not flagged, blocked → `permission`, "waiting for permission"; `canReply` and `canJump` are `here && exists` of the claim's target.
  - Whenever `canReply` and `blocked`: `dismissFirst:true`, `button:"Dismiss prompt & send"`; otherwise `dismissFirst:false`, `button:"Send"`. Otherwise `null`.
  - `session` is the target's `name`.
  - `options` are the newest open question's options (`[]` when none). `canPeek` = `exists && here`.
  - `typed: true` (a reply was typed but its save failed): `canReply:false`, `options:[]`, `button:"Mark done"`; the only action is Done.
- **sendReply:** blank text → nothing sent. With `dismissFirst`, send `escArgs`, then poll `isBlocked()` every `DISMISS_POLL_MS` until it's false or `DISMISS_WAIT_MS` passed; on timeout return `{typed:false, hint:"The prompt is still open; nothing was typed"}` without typing. Then send `replyArgs`. A throwing `exec` returns `{typed:false, hint:"That terminal is gone"}`.
- **Reply** (`actions.js`, from a click, through `afterRender`):
  1. `sendReply(view, text, { exec: (a) => exec("hc", a), isBlocked: () => <Herdr's agent at the target is blocked>, sleep: cx.sleep, now: Date.now })`. If `typed` is false, show the hint under the box and stop.
  2. Then `replyPost`: `answer` → `api.answer(id, text, i.version)`; `note` → `api.note(id, "typed into <session>: <reply>")`, which clears nothing.
  3. On `StaleError` for an answer, apply `answerRetry` and either retry once or toast.
- **The reply box is one line (one paragraph).** In the issue view's ask block it stays open on a flagged issue and on a permission-only one whenever `canReply`.
- **Options:** a button per option. A click, or a key `1`–`6` while the reply box isn't focused, runs the same Reply sequence with `optionReply(view, n)` as the text; the answer note's body is that text. A free-text reply stays possible.
- **Keys:** the board map gains `r: "ask:reply"`, `t: "ask:terminal"`, `d: "ask:done"`, `p: "ask:peek"` (`p` was `pick:priority`, removed in T8). `main.js` acts on them only when the selected card is in Needs you: `r` opens the issue with the reply box focused, `t` jumps, `d` is Done, `p` peeks (`run("terminal.peek", { terminal })`). The issue map gains `r`, `t`, `d`, `p` and `"1"`…`"6"` → `"ask:option:<n>"`. While the reply box is focused the editing map applies, so digits type.
- **Jump:** `run("pane.focus", { terminal })`. It throws when the terminal is gone, which shows the "That terminal is gone" toast.
- **Done:** `api.clear(id, version, "done")`.
- **Drag:** a mouse-down on a Needs you card, then a mouse-up over another column whose `dropAction` is `"clear"`, calls `api.clear(id, version, "drag")`. Cards in other columns don't start a drag. Use the same open-drag shield and lost-mouse-up handling as `ui/table.js`'s header drag.
- **Local note box:** in the issue view (where the composer was), it calls `api.note`.
- **Timeline:** local comments render with the `local` tag. A `question` renders as a question, and an `answer` as an answer.

- [ ] **Step 1: Read `docs/pane-design.md` "Read-only hub (v3)"** for the compact Needs you card, the issue view's ask block (questions, options, reply box), the "agent gone" and "waiting for permission" visuals, the drag feedback and the Local note box. Run `hc send --help` locally; that's no network. If it supports `--` before the text, `replyArgs` and `escArgs` put `"--"` before the text. Update the test rows below to match and record it in Deviations. Also check that `hc send` passes `\u001b` through as the Esc key.

- [ ] **Step 2: Write the failing tests.** `flag` = `{at:"2026-11-27T10:00:00Z",by:"mbp",host:"mac.local",terminal:"t3"}`.

  | Test (`asks.test.js` unless named) | Input → expected |
  | --- | --- |
  | openQuestions | questions at 09:59 and 10:00, a note at 10:01, a question at 10:02 → the 10:00 and 10:02 questions |
  | openQuestions unflagged | `needsYou null` → `[]` |
  | askTarget here | `flag`, terminals `[{address:"t3"}]`, hostname `"Mac"` → `{terminal:"t3",here:true,exists:true}` |
  | askTarget elsewhere | host `"vps"` → `here:false` |
  | askTarget missing | terminals `[]` → `exists:false` |
  | askTarget unknown | `terminal null` → `{terminal:null,here:false,exists:false}` |
  | askView question | flagged, here and exists, not blocked → `{kind:"question", canReply:true, canJump:true, dismissFirst:false, button:"Send", terminal:"t3"}`; `questions` = `openQuestions` |
  | askView question + blocked | flagged, here and exists, `blocked:true` → `{kind:"question", canReply:true, dismissFirst:true, button:"Dismiss prompt & send"}` |
  | askView gone | flagged, `exists:false` → `{kind:"gone", label:"agent gone", canReply:false, canJump:false}`; questions kept |
  | askView remote | flagged, `here:false, exists:true` → `kind "question"`, `canReply:false`, `canJump:false` |
  | askView permission | not flagged, `blocked:true`, claim target here and exists with name `"lead-12"` → `{kind:"permission", label:"waiting for permission", canReply:true, canJump:true, dismissFirst:true, button:"Dismiss prompt & send", session:"lead-12"}` |
  | askView permission elsewhere | not flagged, `blocked:true`, claim target not here → `canReply:false`, `canJump:false` |
  | askView none | not flagged, not blocked → `null` |
  | askView options | the newest open question has `options ["SQLite","Postgres"]` → `options ["SQLite","Postgres"]`; none → `[]` |
  | Mark done after a failed save | flagged, here and exists, `typed:true` → `{canReply:false, options:[], button:"Mark done"}` |
  | askCard question | flagged 4 min ago, open question `"Which store?\nmore"` with 2 options → `{pill:"Question · 4m", line:"Which store?", optionsHint:"2 options"}`; 1 option → `"1 option"`; none → `optionsHint:null` |
  | askCard permission | not flagged, blocked → `{pill:"Permission · <age>", line:"waiting for permission", optionsHint:null}` |
  | askCard gone | flagged, target `exists:false` → `pill:"Agent gone"` |
  | askCard none | not flagged, not blocked → `null` |
  | optionReply | view with options `["SQLite","Postgres"]`, `canReply:true`: `n=2` → `"Postgres"`; `n=3` → `null`; `n=0` → `null`; `canReply:false` → `null` |
  | an option goes through sendReply | `dismissFirst:true` view, text `optionReply(view,1)` = `"SQLite"`, `isBlocked` → false → exec calls `[["send","t3","\u001b"],["send","t3","SQLite\n"]]`; `replyPost(view,"SQLite")` → `{route:"answer",text:"SQLite"}` |
  | cards carry no ask controls (`view.test.js`) | `cardView` / `rowView` of a flagged issue → `ask` equals `askCard`'s result; no keys `reply`, `options`, `button`, `canReply` anywhere in the card or row view |
  | board keys (`keys.test.js`) | board `r` → `"ask:reply"`, `t` → `"ask:terminal"`, `d` → `"ask:done"`, `p` → `"ask:peek"` |
  | issue keys (`keys.test.js`) | issue `"1"` → `"ask:option:1"`, `"6"` → `"ask:option:6"`, `"7"` → `null`; with `{editing:true}`, `"1"` → `null` (the box types it) |
  | replyArgs keeps text whole, one paragraph | `("t3", '  yes "now"\n\n$(rm) -x ')` → `["send","t3",'yes "now" $(rm) -x\n']` |
  | escArgs | `("t3")` → `["send","t3","\u001b"]` |
  | sendReply plain | view `dismissFirst:false`, text `"yes"` → exec calls `[["send","t3","yes\n"]]`; `isBlocked` never called; `{typed:true,hint:null}` |
  | sendReply dismisses first | `dismissFirst:true`, `isBlocked` → true, true, false → exec calls `[["send","t3","\u001b"],["send","t3","yes\n"]]`; `sleep` called twice with 250; `{typed:true}` |
  | sendReply times out | `dismissFirst:true`, `isBlocked` always true, fake clock advanced by `sleep` → exec calls `[["send","t3","\u001b"]]` only; at most 12 polls; `{typed:false,hint:"The prompt is still open; nothing was typed"}` |
  | sendReply terminal gone | `exec` throws on Esc → no second call; `{typed:false,hint:"That terminal is gone"}` |
  | sendReply blank | text `"  "` → no exec call; `{typed:false,hint:null}` |
  | replyPost | `question` view, `"yes"` → `{route:"answer",text:"yes"}`; `permission` view with session `"lead-12"` and reply `"use the sandbox token"` → `{route:"note",text:"typed into lead-12: use the sandbox token"}` |
  | replyArgs blank | `("t3","  ")` → `null` |
  | answerRetry same question | before `needsYou.at` A, current `needsYou.at` A, version 9 → `{action:"retry",version:9}` |
  | answerRetry answered elsewhere | current `needsYou null` → `{action:"toast",title:"#12 was answered elsewhere"}` |
  | answerRetry new question | current `needsYou.at` B → `{action:"toast",title:"#12 has a new question"}` |
  | api calls (`api.test.js`) | `answer("12","y",4)` sends `POST /issues/12/answer` body `{"text":"y","version":4}`; `clear("12",4,"drag")` → `/clear {"version":4,"how":"drag"}`; `note("12","n")` → `/notes {"text":"n"}` |
  | events (`model.test.js`) | `EVENTS_HANDLED` contains `needs_you` and `note`; applying a `needs_you` event with a newer issue replaces it and returns `changedIds ["12"]` |
  | timeline rows (`view.test.js`) | `commentView` of `{local:true,kind:"note"}` → `tag:"local"`; `kind:"question"` → `question:true`; a GitHub comment → no `tag` |
  | contract (`contract.test.js`) | passes with the three new routes in `ROUTES_USED` |
- [ ] **Step 3:** `bun test test/mod` fails because `asks.js` is missing.
- [ ] **Step 4: Implement and wire the UI.** No `exec`, `run` or API call happens in render.
- [ ] **Step 5:** `bun run check`, which must pass. Commit `feat(pane): compact Needs you cards; the issue view answers (options, dismissing a permission prompt first), jumps, peeks, Done and drag; local notes in the timeline`.

### Task 11: Finish — docs, install, fixtures, live check

**Files:** `README.md` (on top of the author's uncommitted edits), `docs/superpowers/plans/2026-11-27-read-only-hub.md` (Deviations).

- [ ] **Step 1: Update `README.md`.**
  - The hub is read-only.
  - The `hgs ask`, `note` and `resume` commands; `new`, `edit`, `comment` and `link` are gone.
  - The `assignees` key is ignored.
  - The v3 migration drops unpushed work, and the backup is at `backups/hub-pre-v3.sqlite`.

  Commit only the lines this task adds. Ask the author how to handle their uncommitted README hunks before committing.
- [ ] **Step 2:** `bun run check` in the main checkout passes. The pre-merge `read-probe.ts` question in "Order and parallelism" must be settled first.
- [ ] **Step 3 (needs the author's go): restart the hub, which migrates the real store to v3.**
  1. `hc kill` the hub terminal, then restart it as the handoff says.
  2. Check that `backups/hub-pre-v3.sqlite` exists.
  3. Read the `schema v3` log line and show the author the drop summary.
- [ ] **Step 4 (needs the author's go): install into Herdr.** This is the only install in the plan.
  1. `scripts/link-mod.sh`, then `herdr-app check` on each mod.
  2. Quit and reopen Herdr.
  3. Visual check against the V3 artboards with `herdr-app shot`.
- [ ] **Step 5 (needs the author's go): re-record fixtures.**
  1. `GH_TOKEN=$(gh auth token) bun scripts/record-fixtures.ts`. It's read-only and costs ≤ 15 points.
  2. Replace the hand-written `Assigned.json`.
  3. `bun run check` passes.
- [ ] **Step 6 (needs the author's go): live check on the sandbox only.**
  1. One quiet cycle costs ≤ 3 points (`hgs sync status`).
  2. The author changes an issue's Status on GitHub by hand, and the card moves within one cycle.
  3. `hgs ask <n> "test" --option yes --option no` from an agent terminal shows the compact card in Needs you (`2 options`), and the issue view shows the two buttons.
  4. A pane reply types into that terminal and clears the flag. With the agent at a permission prompt, "Dismiss prompt & send" closes the prompt and then types the reply.
  5. The author closes a flagged issue on GitHub, and the flag clears.

  No other GitHub change.
- [ ] **Step 7:** Record the measured points and any surprises in Deviations. Commit `docs: read-only hub — README and live-check notes`.

## Deviations

- **Tasks 1–2 were implemented before the 27 Nov compact-cards and question-options changes.** Their text is left as built. T6 now extends T1's `src/sync/needs.ts`: the `ask` event gains `options?: string[]`, `FlagStep.note` gains `options: string[] | null`, and `checkOptions`, `MAX_OPTIONS` and `MAX_OPTION_LEN` are added, with their rows in `test/unit/needs.test.ts`.
- **T6: `FlagStep.note.options` is optional (`options?: string[] | null`), set only when the question has choices.** That keeps T1's `toEqual` rows unchanged. The stored `HubComment.options` is still `string[] | null`. `upsertFromGitHub` and `applyListed` also return `flagCleared`, so the cycle knows when to publish `needs_you` with `by: null`.
- **T8 follows pane-design v3 where the removal list was silent.** Also removed: the Table's `+` column and its `extraColumns` (pane-design "Table": "Gone: … the "+" column and its picker"; it was a bare plus icon), so `tableColumns(T, sort)` loses its middle argument; priority and Size on rows and cards (the hub reads no Project field but Status); the issue view's Sync sidebar block, the `stale` (409) notice, the Status caret and the comment ⋯ menu; the composer (T10 adds the Local note box), so `iv.order.pinned` is `[]`. The issue header shows "Open on GitHub" (secondary h24, `external-link`) where the sync badge was, and the Board tab header shows "Project on GitHub" where "New issue" was. The paused banner's line 2 reads pane-design's copy ("… The board shows what it had at HH:MM. Needs you and local notes still work."); line 1 keeps the plan's `GitHub reads paused since HH:MM` (pane-design says "fetch"), matching the hub's banner. Kept for later tasks: `timeline.js` event lines, `sectionView`/`columnView` Done rules and the `needsFirst` pref (T9), `DROP_ORDER`'s generic `priority`/`size` keys and the P0 keep rule in `fitRow` (no part carries them now).
- **T9 follows pane-design v3 where it and the brief differ, and owns a few v3 items no task named.**
  - **Needs you order:** pane-design's "longest waiting first" (flagged issues by `needsYou.at` ascending), then blocked-only issues in board order (the pane can't know since when a terminal is blocked), instead of the brief's "newest first". Done and Archive are newest first as the brief says (`placement.js` `needsYouOrder`, `finishedFirst`). "Agent gone last" waits for T10, which decides gone.
  - **Compact Needs you content** is `view.js` `needsView(issue, { blocked, now, gone, session })`: the kind pill ("Question · 4m", "Permission", "Agent gone"), the newest question's first line and "N options". T10's `asks.js` may absorb it. `gone` is not wired yet (T10). The permission pill has no age (the block's start isn't known); its tooltip reads "Waiting for permission".
  - **Board column widths** keep the shipped fill rule (pad 8, max 480, leftover centred) rather than v3's `clamp(…, 220, 300)` with 24 px; `layout.columns` gains `folded` (96 px each, `FOLDED_W`).
  - **The Table has no Status header rows** (pane-design §6a never had them): `tableView` returns `groups` (the columns in `boardColumns` order with counts) and each row's `group`; Needs you rows are pinned first, the Archive group is a row (`§Archive`, its fold saved with the Board's), and "Show N more" is `archiveMore`. Done rows keep board order inside Done.
  - **Settings:** `foldDone` becomes `foldArchive` ("Fold Archive by default"); the saved Archive fold is `herdr-gh-sync.archiveFold/<hubUrl>/<me>`. `doneBadge`/`doneSeen` are deleted (Done no longer folds). The `needsFirst` pref, the "Needs you first" toggle and `runs.needsYouFirst` are deleted.
  - **Live events:** `EVENTS_HANDLED` gains `needs_you` and `note`, so a card moves into and out of Needs you without a reload.
  - **Labels** joins `MOVABLE` (last); a saved layout gets it appended.
  - **Fetch strip:** "Fetched HH:MM · next 3m" in the panel at every width but narrow, the full "next HH:MM (in 3m)" only on the Board tab header (`bp "board"`), "Fetching… · last HH:MM" while running, "No fetch yet". The paused banner and the Issues button's paused tooltip read the pane's "GitHub fetch paused since HH:MM" (not `paused.banner`). There is no "Fetch failed" state: `GET /sync` has no failed flag yet.
  - **Left as is (not T9's):** the Issues button's count tooltip ("… of your changes need you") and the Settings Sync card's "Last cycle" label.
  - **"sub-issue of #n"** shows on any top-level Table row that has a parent link: a parent outside the scope, filtered out, or sitting in Needs you / Archive.
- **T10: `hc` facts (`hc send --help` and `hc --help`, run locally; nothing was sent).** `hc send <TERMINAL> <TEXT>` *pastes the text and presses Enter itself*, waits for a person's unfinished draft, and refuses while the program is blocked unless `--force` ("it may answer its dialog"). So, against the spec's `hc send <t> "\u001b"` and `"<reply>\n"`:
  - **Esc is a key press: `escArgs(t)` → `["keys", t, "esc"]`** (`hc keys <t> <keys...>`: "press named keys (enter, esc, …)"). `hc send t "\u001b"` would be refused at the prompt, and with `--force` it would paste the byte and press Enter, which answers the permission prompt (the opposite of "no, do this instead"). `ESC` stays exported for the record.
  - **The reply carries no trailing `"\n"`: `replyArgs(t, text)` → `["send", t, "--", text]`.** hc already presses Enter; a pasted newline would add a second submit or a blank line. `--` is clap's end-of-options marker (the help is clap's), so a reply that starts with `-` ("-x", "--force") is typed, not parsed. Only `--help` was run, so `--` itself wasn't exercised against a terminal.
  - `sendReply` also treats a non-zero `hc` exit (e.g. a refusal) as nothing typed: "Couldn't type into `<session>`. Your reply is kept." (pane-design step 4); a throwing `exec` is "That terminal is gone".
  - The test rows were updated to these args.
- **T10 copy follows the controller ruling and pane-design where the brief differs.** The dismiss timeout hint is "`<session>` still waits for permission; nothing was typed" (not "The prompt is still open; …"). The permission card's line is the brief's/global constraint's "waiting for permission" (pane-design's "`<session>` stopped at a permission prompt" is the ask block's text instead). The Issues button tooltip is "Issues · 2 need you: 1 question, 1 waiting for permission" (`buttonStatus` gains `questions`, `permission`); the Settings Fetch card and the cycle popup say "Last fetch"; the unreachable banner says "Showing the copy from HH:MM. Replies, Done and notes are off until it answers. Go to terminal still works."
- **T10 shape.** `askCard` replaces T9's `view.js` `needsView` (deleted); cards, rows and Table rows carry it as `ask` (with `kind`, `live`), and `tableView` takes `askOf` and `goneOf` instead of `needsOf`. `askView` gains `head`, `age`, `earlier`, `text`, `hint`, `placeholder`, `done` ("Done" / "Dismiss" on Agent gone / "Mark done" / null with no flag), `doneFirst` (after Go to terminal, from an in-memory `jumpedAt`, not `setShared`), `offline` (hub unreachable: no reply, no Done; the terminal still works) and `canPeek` false on another machine. `askTarget` counts a terminal on another machine as existing (the pane can't see it), so "Agent gone" is decided on this machine only. "Mark done" retries only the save (pane-design), and a 409 on the answer applies `answerRetry`: retry once, or toast and drop the typed reply.
- **T10 extra scope.** Agent gone sorts last in Needs you (`needsYouOrder(list, gone)`), shows no pulse and no reply box. **Needs you ignores filters and search** in `model.sections` and `tableView` (placement.js `inNeedsYou`), so it always matches the Issues button. The issue view has pane-design's **From GitHub** box (Status with "since Tue 14:20", Assignees, Labels, then the relationships; "fetched HH:MM") and **Local** box (the claim's Worker chip + "claimed 3h ago" even with no live agent, Progress/Reviews, the branch), then the v2.6 Agents box; the old Assignees/Labels/Project/Development sections are gone. "Open on GitHub", g, the row menu and Copy link use one helper, `issue-page.js` `issueUrl` (= `iv.openOnGitHub`). Deleted: `toComment`, the `dialog` copy role (`copyRole` no longer returns it). `StaleError` stays (answer and clear use it).
- **T10 limits.** Herdr's `InputState`/`TextareaState` take their placeholder only at creation, so the reply box reads "Reply to the agent" and the note box "Add a local note…" whatever the session or flag; the hint line names the terminal. The digits 1–6 work in the issue view (panel, split, the Board tab's in-place issue); in the Board tab's side detail pane the options are clicked (the board key map stays the brief's). A drag whose release is lost off the columns stays open until the next press, which only cancels it (as the Table header drag). The Table's Needs you rows get pane-design's row actions (reply, terminal, done or peek).
- **Final review fixes (controller rulings).**
  - **Migration keeps pushed hub-born issues.** Only `L-<n>` issues with no `node_id` are dropped (and counted). A pushed one (the old `setGitHubIds` kept the `L-` id and set `node_id`/`number`) is renamed to its GitHub number in `issues`, `fields`, `comments` and `history` (links use node ids), with its claim, progress and history.
  - **Migration backfills `closed_at`** for CLOSED issues from the last `history` row with `state` → `"CLOSED"`, else `updated_at`, so old closed issues expire on the first cycle.
  - **Migration nulls `gh_updated_at` for every issue** (not only the touched ones): the first cycle details each listed issue once, so every link gets both ends' numbers.
  - **Pre-v3 backup** opens read-write without create (read-only fails on a WAL store missing its `-wal`/`-shm`), copies to `<dest>.tmp` (a stale one removed first) and renames into place; `main.ts` logs `{msg: "backup", file}`. `src/store` may import `node:fs` for this (project-structure.md).
  - **Nightly marker is `lastBackup`** (was `lastReconcile`, which the migration still drops).
  - **The pane keys answers, Mark done, Done and drags on the newest open question** (`asks.js` `askKey`: its comment id, or `at:<flag.at>` with no question), not `needsYou.at`, which the hub keeps when an agent asks again. `placement.js` imports `asks.js` for it.
  - **`hgs ask` prints `(1 option)`** for one option (the brief fixed `(<N> options)`), and `--` ends the flags so the text can hold `--words`.
  - **The cycle logs `{level: "warn", msg: "many issues left the scope"}`** when more than half the held open issues leave in one cycle; they still leave.
  - **project-structure.md's "Read-only hub changes" section** is now a pointer to this plan.
