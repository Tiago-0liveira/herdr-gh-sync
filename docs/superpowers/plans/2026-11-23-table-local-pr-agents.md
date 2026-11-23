# Table: local changes, PR state, open in browser, agents in an issue: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Board tab's Table shows each issue's local branch state, its PR's review and checks, open-in-browser buttons, and the agents running in the issue with a popup that jumps to a terminal; panel rows and board cards get the collapsed agent stack.

**Architecture:** The hub stores more per linked PR and re-reads open PRs each cycle. The pane reads git on this Mac through `exec` (read-only, lock-free) and fetches the base branch every 5 minutes. All rules live in pure `mod/lib/*.js` modules with unit tests; `mod/ui/*.js` only draws what they return.

**Tech Stack:** TypeScript on Bun for the hub (`bun:sqlite`, GitHub GraphQL), plain JS on Herdr's gpui-kit for the pane, `bun test`.

**Spec:** `docs/superpowers/specs/2026-11-23-table-local-pr-agents-design.md`. Read it first; this plan only adds the decisions it leaves open. Visual design: canvas artboard `#artboard-V2TableDev`. A local copy of the artboard source, with every icon as an inline `<symbol>` and every size in its CSS, is at `/private/tmp/claude-501/-Users-tiagooliveira-Projects-herdr-gh-sync-sandbox/29da81df-580c-4c00-b2cd-d5d40813d8cc/scratchpad/artifact-files/646382fd-cb4d-487f-8288-31f58c371569/project/V2TableDev.dc.html` (read-only reference; it may be gone after a reboot).

## Global Constraints

- Work only in this worktree (`.worktrees/table-local-pr-agents`, branch `table-local-pr-agents`, cut from `pane-mod` at `45a32c1`). Never touch the main checkout, never merge, never push.
- Tests never touch the network or a real git repository. Do not run `bun run test:live` or anything under `test/live`.
- Do not run `scripts/link-mod.sh` or `scripts/install-layout.ts`, do not restart or stop the hub, and do not type into or change anything in the running Herdr window. `herdr-app check` (inside `bun run check`) is allowed.
- No GitHub writes of any kind. Never touch `acme/production-repo`.
- Every git command the pane runs in a worktree carries `--no-optional-locks`. The only git command that writes is the fetch of the base branch.
- No git or `exec` call from `render`; work started from render goes through `afterRender` (`mod/lib/nav.js`). `cx.notify()` throws in render.
- `line_height` takes px strings. Colours are `theme()` tokens only (spec §7).
- Read intervals: git re-read 15 000 ms; fetch 300 000 ms; fetch timeout 20 000 ms; shared snapshot fresh for 90 000 ms.
- Widths: Local 200 (compact 104 under `T` 940, never drops); Linked PRs 236 (compact 156 under 1240, dropped under 800; words from 360, compact under 200 by its own width); Agent 240 (compact 88 under 1240); Assignees avatar-only 48 under 1240.
- Commit after each task. End each commit message with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- `bun run check` must be green at the end. Update existing tests whose expectations encode the old widths, rules or menu text; do not delete a test to make it pass.
- Record anything that differs from this plan or the spec in a `## Deviations` section at the end of this file.

## Review Focus

1. **Git is missing, the folder is not a repo, or `exec` throws.** Every Local cell is empty, nothing is toasted, the pane keeps working. (Task 3, "reader survives failures".)
2. **Odd git output:** a detached worktree, a bare entry, a path with spaces, a branch with slashes, binary files in numstat (`-\t-`), renames in status. Parsers return sane numbers and never throw. (Task 3, "parses odd output".)
3. **PR rows the hub saved before this change, and sparse GitHub data:** no new fields, a review with a null author or null commit, no status rollup. Nothing throws; the cell shows the state only. (Task 1 "sparse pull request", Task 6 "old pr rows".)
4. **The terminal went away between opening the popup and the click.** The action finds no pane or terminal: no throw, a toast "That terminal is gone", the popup closes. (Task 4 "missing target", Task 9 wiring.)
5. **A slow or hanging read or fetch.** Reads never overlap, a fetch that times out counts as a quiet failure, and the next one waits a full interval. (Task 3, "single flight and fetch timing".)

---

### Task 1: Hub: more per linked PR

**Files:**
- Modify: `src/shared/types.ts` (`GhPr`), `src/sync/queries.ts` (`ISSUE_FRAGMENT`), `src/sync/graphql.ts` (`parseIssue`)
- Create: `test/fixtures/github/PullStatus.json`
- Test: `test/unit/graphql-parse.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PrChecks { passed: number; failed: number; running: number; total: number }
  export interface GhPr { number: number; url: string; title: string; state: "OPEN" | "MERGED" | "CLOSED";
    id?: string; draft?: boolean; review?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
    reviewsOnHead?: number; reviewers?: string[]; headOid?: string | null; headAt?: string | null;
    checks?: PrChecks | null; failedChecks?: string[]; branch?: string | null }
  export const PR_FIELDS: string            // src/sync/queries.ts
  export function parsePr(p: any): GhPr     // src/sync/graphql.ts, module level
  ```
- `PR_FIELDS` (confirmed valid against GitHub on 23 Nov with one read-only query, cost 1):
  ```
  id number url title state isDraft reviewDecision headRefName headRefOid
  reviews(last: 30) { nodes { state submittedAt author { login } commit { oid } } }
  commits(last: 1) { nodes { commit { oid committedDate statusCheckRollup { contexts(first: 50) { totalCount nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }
  ```
- `parsePr` rules:
  - `reviewsOnHead`: reviews with `state !== "PENDING"` and `commit?.oid === headRefOid`. `reviewers`: their distinct logins, newest `submittedAt` first; a null author is skipped.
  - `checks`: `null` when there is no rollup or `totalCount` is 0. A `CheckRun` with `status !== "COMPLETED"` is running; completed with conclusion `SUCCESS`, `NEUTRAL` or `SKIPPED` passed; any other conclusion failed. A `StatusContext` with `SUCCESS` passed, `FAILURE` or `ERROR` failed, anything else running. `total` is `totalCount`.
  - `failedChecks`: names of failed ones (`name` or `context`), at most 5.
  - `headAt` is the head commit's `committedDate`; `branch` is `headRefName`; `review` is `reviewDecision ?? null`.

- [ ] **Step 1: Write the fixture and the failing tests.** `PullStatus.json` uses the recorded-fixture shape (`{ "response": { "data": { "rateLimit": {...}, "nodes": [...] } } }`) with two PRs written by hand in the shape above: PR 33 (open, `reviewDecision: "CHANGES_REQUESTED"`, head `aaa`, three reviews: one `APPROVED` on commit `old`, one `CHANGES_REQUESTED` on `aaa` by `alex`, one `PENDING` on `aaa`; five contexts: `lint` FAILURE, `test (bun)` FAILURE, `build` SUCCESS, `typecheck` SUCCESS, a StatusContext `deploy` SUCCESS) and PR 35 (draft, no reviews, `statusCheckRollup: null`).
  ```ts
  test("pull request status parses", () => {
    const [a, b] = fixture.response.data.nodes.map(parsePr);
    expect(a).toMatchObject({ number: 33, state: "OPEN", draft: false, review: "CHANGES_REQUESTED", reviewsOnHead: 1, reviewers: ["alex"], headOid: "aaa",
      checks: { passed: 3, failed: 2, running: 0, total: 5 }, failedChecks: ["lint", "test (bun)"], branch: "10-cli-parse-arguments" });
    expect(b).toMatchObject({ number: 35, draft: true, review: null, reviewsOnHead: 0, reviewers: [], checks: null, failedChecks: [] });
  });
  test("sparse pull request", () => {
    expect(parsePr({ number: 1, url: "u", title: "t", state: "MERGED" })).toEqual(expect.objectContaining({ number: 1, state: "MERGED", reviewsOnHead: 0, checks: null }));
    expect(() => parsePr({ number: 2, url: "u", title: "t", state: "OPEN", headRefOid: "x", reviews: { nodes: [{ state: "APPROVED", author: null, commit: null }] } })).not.toThrow();
  });
  ```
  Also assert that `ISSUE_FRAGMENT` contains `PR_FIELDS`.
- [ ] **Step 2:** Run `bun test test/unit/graphql-parse.test.ts`. Expected: FAIL, `parsePr` is not exported.
- [ ] **Step 3:** Implement the types, `PR_FIELDS`, `parsePr`; `ISSUE_FRAGMENT`'s `closedByPullRequestsReferences` selects `PR_FIELDS`; `parseIssue` maps with `parsePr`.
- [ ] **Step 4:** Run `bun run typecheck && bun test test/unit test/integration`. Expected: PASS. The recorded `Details.json` has no new fields, which `parsePr` must tolerate.
- [ ] **Step 5:** Commit: `feat(hub): linked PRs carry draft, review and check state`.

### Task 2: Hub: re-read open PRs every cycle

**Files:**
- Modify: `src/sync/queries.ts` (`Q.PullStatus`), `src/sync/github.ts` (`GitHubClient`), `src/sync/graphql.ts`, `src/store/store.ts`, `src/sync/cycle.ts`, `test/fakes/fake-github.ts`
- Test: `test/integration/cycle.test.ts` (new block "pr status refresh"), `test/unit/store.test.ts`

**Interfaces:**
- Consumes: `GhPr`, `PR_FIELDS`, `parsePr` (Task 1).
- Produces:
  ```ts
  // Q.PullStatus: query PullStatus($ids: [ID!]!) { rateLimit…  nodes(ids: $ids) { ... on PullRequest { PR_FIELDS } } }
  GitHubClient.pullStatus(ids: string[]): Promise<GhPr[]>   // chunks of 50; unknown ids are left out
  Store.openPrs(): { issue: IssueId; prs: GhPr[] }[]        // not-gone issues with at least one pr where state === "OPEN" and id is set
  Store.setPrs(id: IssueId, prs: GhPr[]): boolean           // true when the stored JSON changed
  FakeGitHub.setPrOnGitHub(issueNumber: number, pr: GhPr): void   // replaces or adds by pr.number; does NOT bump the issue's or item's updatedAt
  FakeGitHub.pullStatus(ids)                                // records { op: "pullStatus", args: ids }, cost 1
  ```
- Cycle step, inside the pull `try`, after the snapshots loop: collect open PR ids from `store.openPrs()` for issues not in `detailed`; when the list is empty make no call; otherwise `gh.pullStatus(ids)`, replace each issue's PRs by `id`, `store.setPrs`, and on `true` log `{ dir: "pull", issue, field: "prs" }` and `publish("issue.updated", id)`.

- [ ] **Step 1: Write the failing tests.**
  ```ts
  const PR = { id: "PR_1", number: 57, url: "u", title: "t", state: "OPEN", draft: false, review: null, reviewsOnHead: 0, reviewers: [], headOid: "a", headAt: null, checks: null, failedChecks: [], branch: "8-x" } as const;
  const statusCalls = (t) => t.fake.calls.filter((c) => c.op === "pullStatus");

  test("pr status refresh: a review on GitHub reaches the hub without the issue changing", async () => {
    const t = await setupCycle();
    t.fake.setPrOnGitHub(8, { ...PR }); t.fake.editOnGitHub(8, { title: "Touched" });
    await t.run();                                    // the issue pull brings the PR in
    expect(t.store.getIssue("8")!.prs[0]).toMatchObject({ id: "PR_1", state: "OPEN" });
    t.got.length = 0; t.fake.calls = [];
    t.fake.setPrOnGitHub(8, { ...PR, review: "APPROVED", reviewsOnHead: 1, reviewers: ["alex"] });
    await t.run();
    expect(statusCalls(t)).toHaveLength(1);
    expect(statusCalls(t)[0].args).toEqual(["PR_1"]);
    expect(t.store.getIssue("8")!.prs[0]).toMatchObject({ review: "APPROVED", reviewsOnHead: 1 });
    expect(t.got.filter((e) => e.type === "issue.updated" && e.issue === "8")).toHaveLength(1);
    t.got.length = 0;
    await t.run();                                    // nothing changed: one call, no event
    expect(t.got.filter((e) => e.type === "issue.updated" && e.issue === "8")).toHaveLength(0);
  });
  test("pr status refresh: merged PRs are read once more and then left alone; no open PR means no call", async () => {
    const t = await setupCycle();
    await t.run(); expect(statusCalls(t)).toHaveLength(0);
    t.fake.setPrOnGitHub(8, { ...PR }); t.fake.editOnGitHub(8, { title: "Touched" }); await t.run();
    t.fake.setPrOnGitHub(8, { ...PR, state: "MERGED" }); t.fake.calls = []; await t.run();
    expect(t.store.getIssue("8")!.prs[0].state).toBe("MERGED");
    t.fake.calls = []; await t.run();
    expect(statusCalls(t)).toHaveLength(0);
  });
  ```
  Adapt `e.type` / `e.issue` to the real `HubEvent` field names. Store unit test: `setPrs` returns `false` for an identical list and `true` for a changed one; `openPrs` skips PRs without `id`, merged PRs and gone issues.
- [ ] **Step 2:** Run `bun test test/integration/cycle.test.ts test/unit/store.test.ts`. Expected: FAIL, `setPrOnGitHub` is not a function.
- [ ] **Step 3:** Implement the interfaces and the cycle step. A transient `GitHubError` from `pullStatus` pauses the cycle like the other pull errors (it is inside the same `try`).
- [ ] **Step 4:** Run `bun run typecheck && bun test test/unit test/integration`. Expected: PASS, including the convergence tests (two cycles with no changes push nothing).
- [ ] **Step 5:** Commit: `feat(hub): each cycle re-reads the status of open linked PRs`.

### Task 3: Pane: local git state (pure rules and the reader)

**Files:**
- Create: `mod/lib/local.js` (pure), `mod/lib/local-read.js` (takes an injected `run`; no `herdr` import)
- Test: `test/mod/local.test.js`

**Interfaces:**
- Produces, `mod/lib/local.js`:
  ```js
  export const READ_MS = 15000, FETCH_MS = 300000, FETCH_TIMEOUT_MS = 20000, LOCAL_FRESH_MS = 90000, LOCAL_KEY = "herdr-gh-sync.local";
  export function branchIssue(name)            // number | null: /^(\d+)(?!\d)/ on the short name
  export function parseWorktrees(text)         // [{ path, branch: string | null }]  ("branch refs/heads/x" → "x"; detached or bare → null)
  export function parseRefs(text)              // "name\tunix" lines → [{ name, committedAt: number }]
  export function parseAheadBehind(text)       // "behind\tahead" → { behind, ahead } | null
  export function parseStatus(text)            // porcelain v1 → { files, untracked, modified }  (modified = files − untracked)
  export function parseNumstat(text)           // → { added, removed }  ("-" counts 0)
  export function pickBranch(branches)         // → { branch, more } | null : a dirty tree first, then the newest committedAt
  export function localFor(issue, snapshot)    // → Local | null (null: no snapshot, no issue.number, no branch)
  export function shortCount(n)                // 999 → "999", 1000 → "1k", 1204 → "1.2k", 12345 → "12.3k"
  export function localCell(local, mode)       // mode "full" | "compact" → null | { kind, dot, files, added, removed, word, ahead: { text, zero }, behind: { text, zero }, more }
  export function localTooltip(local, snapshot, now)   // one string, spec §1
  export function localSortValue(local)        // local ? local.files * 100000 + local.ahead : null
  export function fetchDue({ now, fetchedAt, lastTryAt, running, enabled })   // boolean
  export function fetchArgv(main, base)        // { command: "env", args: [...] } | null when base has no "/"
  export function localToShared(snapshot) / localFromShared(value, now)        // null when missing, malformed or older than LOCAL_FRESH_MS
  ```
  - `Snapshot`: `{ at, base, fetchedAt: number | null, fetchFailed: boolean, byIssue: { [number]: Branch[] } }`. `Branch`: `{ name, path: string | null, committedAt, ahead, behind, tree: { files, untracked, modified, added, removed } | null }`.
  - `Local`: `{ kind: "dirty" | "clean" | "branch", files, untracked, modified, added, removed, ahead, behind, more, branch, path, branches: string[] }`. `kind` is `"branch"` when the picked branch has no worktree, `"dirty"` when `tree.files > 0`, else `"clean"`.
  - `localCell`: `files` is `"3 files"` / `"1 file"` in full mode and `"3"` in compact; `added` / `removed` are `"+42"` / `"−7"` (U+2212) in full mode when `local.modified > 0`, else `null`; `word` is `"clean"` or `"not checked out"` in full mode, `null` in compact; `more` is `"+1"` or `null`.
  - `fetchArgv("/r", "origin/main").args` is exactly `["GIT_TERMINAL_PROMPT=0", "GIT_SSH_COMMAND=ssh -o BatchMode=yes", "git", "-C", "/r", "fetch", "--quiet", "--no-tags", "--no-auto-maintenance", "origin", "main"]`.
  - `fetchDue` is true only when `enabled`, not `running`, `fetchedAt` is null or at least `FETCH_MS` old, and `lastTryAt` is null or at least `FETCH_MS` old.
- Produces, `mod/lib/local-read.js`:
  ```js
  export const ARGV = { worktrees(main), refs(main), base(main, base), count(main, base, branch), status(path), numstat(path) };   // each returns the args for `git`
  export async function readLocal(run, main, base, numbers, { now })   // → Snapshot | null ; run(command, args, opts?) → Promise<{ code, stdout }>
  export async function fetchBase(run, main, base)                     // → { ok: boolean } ; never throws
  ```
  - `ARGV.status(p)` is `["-C", p, "--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all"]`; `ARGV.numstat(p)` is `["-C", p, "--no-optional-locks", "diff", "--numstat", "HEAD"]`; `ARGV.count(m, base, b)` is `["-C", m, "rev-list", "--left-right", "--count", `${base}...${b}`]`; `ARGV.refs(m)` is `["-C", m, "for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"]`; `ARGV.worktrees(m)` is `["-C", m, "worktree", "list", "--porcelain"]`; `ARGV.base(m, base)` is `["-C", m, "rev-parse", "--abbrev-ref", base]`.
  - `readLocal` reads only branches whose `branchIssue` is in `numbers`, resolves the base first (`origin/HEAD` → `origin/main`), and returns `null` when the worktree or refs call fails or throws. A failing per-branch call leaves that branch out. `fetchedAt` comes from the mtime of `FETCH_HEAD` in the git common dir (`stat -f %m` on macOS); unreadable → `null`.
  - `fetchBase` passes `{ timeout: FETCH_TIMEOUT_MS }` to `run`.

- [ ] **Step 1: Write the failing tests** (`test/mod/local.test.js`), with these names and at least these assertions:
  - "branch to issue": `branchIssue("10-cli")` 10, `"10_fix"` 10, `"10"` 10, `"100-x"` 100, `"feature/10-x"` null, `"x-10"` null, `""` null.
  - "parses git output": a porcelain worktree list with a main entry, `worktree /r/worktrees/10-cli` + `branch refs/heads/10-cli-parse-arguments`, and a detached entry → the three records. Status text ` M src/a.ts\nA  src/b.ts\n?? test/c.ts\n` → `{ files: 3, untracked: 1, modified: 2 }`. Numstat `30\t5\tsrc/a.ts\n12\t2\tsrc/b.ts\n` → `{ added: 42, removed: 7 }`. `parseAheadBehind("0\t1\n")` → `{ behind: 0, ahead: 1 }`.
  - "parses odd output": a worktree path with spaces, a branch `feat/10/x` (kept whole), numstat `-\t-\timg.png` → 0 and 0, status `R  old -> new` counts 1 file, empty text everywhere → zeros and `[]`, `parseAheadBehind("garbage")` → null.
  - "picks the branch": two branches for 10, one clean and newer, one dirty and older → the dirty one, `more: 1`; two clean → the newer.
  - "cell states": the five rows of the spec's Local table. Exact: dirty `{ kind: "dirty", dot: true, files: "3 files", added: "+42", removed: "−7", ahead: { text: "1", zero: false }, behind: { text: "0", zero: true }, more: null }`; untracked only has `added: null`; clean has `word: "clean"`; no worktree has `word: "not checked out"`; compact has `files: "3"`, `added: null`, `word: null`; `localCell(null, "full")` is null; `shortCount` values above.
  - "reads only": run `readLocal` with a fake `run` that records every call and answers from a map; assert every recorded command is `git` or `stat`, every git subcommand is one of `worktree`, `for-each-ref`, `rev-parse`, `rev-list`, `status`, `diff`, every `status` and `diff` call contains `--no-optional-locks`, and no call was made for a branch whose number is not in `numbers`. Assert the returned snapshot for issue 10 equals the expected `Branch`.
  - "reader survives failures": `run` that throws → `null`; `run` that returns `{ code: 128 }` for the worktree call → `null`; a failing status call for one branch → that branch is left out, the others stay.
  - "fetch": the exact `fetchArgv` args above; `fetchArgv("/r", "main")` null; `fetchDue` true at 300 000 ms and false at 299 999, false when `running`, false when `enabled` is false, false when `lastTryAt` is 1 000 ms old even if `fetchedAt` is null.
  - "single flight and fetch timing": `fetchBase` with a `run` that rejects → `{ ok: false }`, and it passed `timeout: 20000`.
  - "shared snapshot": `localFromShared(localToShared(s), s.at + 89000)` equals `s`; at `+ 91000` null; `localFromShared("x", 0)` null.
  - "orders by local" belongs to Task 5.
- [ ] **Step 2:** Run `bun test test/mod/local.test.js`. Expected: FAIL, the modules do not exist.
- [ ] **Step 3:** Implement both modules.
- [ ] **Step 4:** Run `bun test test/mod/local.test.js`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(mod): local branch state from git, read-only and lock-free`.

### Task 4: Pane: agents in an issue (pure rules)

**Files:**
- Create: `mod/lib/issue-agents.js`
- Test: `test/mod/issue-agents.test.js`

**Interfaces:**
- Consumes: `branchIssue` (Task 3); `reviewChips` output from `mod/lib/runs.js` (`{ reviewer, name, round, state, text, address, live }`); Herdr `AgentInfo`, `PaneInfo` (`mod/ui/gpui-kit.d.ts`: `PaneInfo` has `pane`, `terminal`, `branch`, `status`, `program`, `tab`).
- Produces:
  ```js
  export const STATUS_ORDER = ["blocked", "working", "idle", "finished"];
  export function issueAgents(issue, { lead, run, panes, terminals, chips })   // → AgentRow[], ordered
  export function agentStack(rows, mode)        // mode "full" | "compact" | "one" → null | { icons: [{ program, status }], more, count, urgent }
  export function agentAction(row, how, live)   // how "go" | "peek"; live: { panes, terminals } → { kind: "focus", pane } | { kind: "peek", terminal } | { kind: "read", address } | { kind: "gone" }
  export function agentLine(row)                // the popup's second line
  export function stackTooltip(rows)            // "lead-10 needs you · review-claude-10 working · fix-lint idle"
  export function agentsPopup(issue, rows)      // → { title: "Agents on #10", count, rows: [{ key, name, role: "Lead" | "Reviewer" | null, line, status, program, selected }] }
  ```
  - `AgentRow`: `{ key, name, role: "lead" | "reviewer" | null, program, status, pane: string | null, terminal: string | null, address, step: string | null, round: number | null }`.
  - `lead` is the `AgentInfo` matched to the claim (or null); `run` is `runView`'s result for the issue (its `text` becomes the lead's `step`).
  - Others: every pane with a non-null `status` and `terminal`, whose `branchIssue(pane.branch) === issue.number`, that is not the lead's pane and not a reviewer's terminal.
  - Status: Herdr `blocked` → `blocked`; `working` → `working`; `idle` and `done` → `idle`; a live chip → `working`; a chip that is not live → `finished`.
  - Name: the `terminals` entry with the same address has a `name` → that; else `tab_name`; else `title`; a reviewer uses `chip.name`.
  - `agentStack`: full shows the first 3 and `more = n − 3`; compact shows all when `n ≤ 3`, else the first 2 and `more = n − 2`; one shows `[{ program: (the lead row ?? rows[0]).program, status: rows[0].status }]`, `count = n > 1 ? n : null`, `more = 0`. `urgent` is `rows[0].status`. Empty rows → null.
  - `agentAction`: a `finished` row → `read`. Otherwise the target must still exist in `live` (its pane in `panes`, or its terminal in `terminals`); if not → `gone`. `how === "peek"` → `peek`. `how === "go"` → `focus` when the row has a pane, else `peek`.
  - `agentLine`: `"Needs you · 9/11 Review"`, `"Working · 8/11 Verify"`, `"Reviewing · round 1"`, `"Idle"`, and for a finished reviewer the chip's words (`"Finished · round 1"`, `"Failed (exit 1) · round 1"`). Herdr reports no times, so the artboard's "4 min ago" parts are left out (record this in Deviations).
  - `stackTooltip` words: `needs you`, `working`, `idle`, `finished`.

- [ ] **Step 1: Write the failing tests:**
  - "who counts": issue 10 with a blocked lead (pane `p1`), a live reviewer chip `review-claude-10`, a pane on branch `10-cli-parse-arguments` with status `idle` (pane `p3`), a pane on branch `12-x` (ignored), and the lead's own pane also listed in `panes` (not doubled) → three rows, roles `["lead", "reviewer", null]`, statuses `["blocked", "working", "idle"]`. With a working lead and a blocked other → the other comes first. A `done` pane → `idle`. An issue with `number: null` matches no others.
  - "stack": 1, 3 and 4 rows in each mode. Exact for 4 rows: full `{ icons.length: 3, more: 1 }`, compact `{ icons.length: 2, more: 2 }`, one `{ icons.length: 1, count: 4, more: 0 }`; one row in "one" mode has `count: null`; `agentStack([], "full")` null; `urgent` is `"blocked"` when any row is blocked.
  - "click": a row with a pane → `{ kind: "focus", pane: "p1" }`; `how: "peek"` → `{ kind: "peek", terminal }`; a reviewer without a pane, `go` → peek; finished → `{ kind: "read", address }`.
  - "missing target": a row whose pane is no longer in `live.panes` → `{ kind: "gone" }`.
  - "popup": title `"Agents on #10"`, `count: 3`, the first row `selected: true` and the rest false, roles `"Lead"`, `"Reviewer"`, `null`; `stackTooltip` gives the string above.
- [ ] **Step 2:** Run `bun test test/mod/issue-agents.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(mod): who is running in an issue, the stack and the click rules`.

### Task 5: Pane: columns, widths and the Local sort key

**Files:**
- Modify: `mod/lib/columns.js`, `mod/lib/sort.js`
- Test: `test/mod/columns.test.js`, `test/mod/sort.test.js`

**Interfaces:**
- Consumes: `localSortValue` (Task 3).
- Produces:
  - `MOVABLE = ["sort", "local", "assignees", "status", "agent", "prs", "progress"]`; `LABEL.local = "Local"`; defaults `local: 200, prs: 236, agent: 240`.
  - Column modes: `local.mode` `"full" | "compact"`; `prs.mode` `"words" | "full" | "compact"`; `agent.mode` `"full" | "compact"`; `assignees.mode` `"full" | "avatar"`. Compact and avatar columns are not resizable, as today.
  - `parseLayout`: a saved order without `local` gets it at index 0; other missing ids are appended as today. The layout version stays 1.
  - `sort.js`: `SORT_KEYS` gains `{ id: "local", text: "Local changes", dir: "desc", labels: { asc: "Fewest changes first", desc: "Most changes first" } }` after `agent`; `OWN_COLUMN.local = "local"`; `HEADER_KEY.local = "local"`; `valueOf` case `"local"` returns `localSortValue(ctx?.local?.(issue))`. `compareIssues(sort, meta, ctx)` now reads `ctx.local(issue) → Local | null`.

- [ ] **Step 1: Write the failing tests.**
  ```js
  test("v2.6 layout", () => {
    const a = layoutColumns(1498, DEFAULT_LAYOUT, BOARD);
    expect(ids(a)).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
    expect(a.columns.map((c) => c.width)).toEqual([40, 290, 200, 168, 132, 240, 236, 156, 36]);
    const b = layoutColumns(1018, DEFAULT_LAYOUT, BOARD), col = (r, id) => r.columns.find((c) => c.id === id);
    expect(col(b, "assignees")).toMatchObject({ width: 48, mode: "avatar", label: "Who" });
    expect(col(b, "agent")).toMatchObject({ width: 88, mode: "compact" });
    expect(col(b, "prs")).toMatchObject({ width: 156, mode: "compact" });
    expect(col(b, "local")).toMatchObject({ width: 200, mode: "full" });
    expect(b.titleWidth).toBe(280); expect(b.contentWidth).toBe(1136);
    expect(col(layoutColumns(900, DEFAULT_LAYOUT, BOARD), "local")).toMatchObject({ width: 104, mode: "compact" });
    expect(ids(layoutColumns(760, DEFAULT_LAYOUT, BOARD))).not.toContain("prs");
    for (const T of [760, 640, 400]) expect(ids(layoutColumns(T, DEFAULT_LAYOUT, BOARD))).toContain("local");
    expect(col(layoutColumns(1498, L({ widths: { prs: 380 } }), BOARD), "prs").mode).toBe("words");
    expect(col(layoutColumns(1498, L({ widths: { prs: 150 } }), BOARD), "prs").mode).toBe("compact");
    expect(col(a, "prs").mode).toBe("full");
  });
  test("adds local first", () => {
    const l = parseLayout({ v: 1, order: ["status", "assignees", "prs", "agent", "progress", "sort"], widths: { status: 150 } });
    expect(l.order).toEqual(["local", "status", "assignees", "prs", "agent", "progress", "sort"]);
    expect(l.widths).toEqual({ status: 150 });
  });
  ```
  `sort.test.js` › "orders by local": four issues whose `ctx.local` returns files/ahead 3/1 (A), 3/4 (B), none (C), 0/2 (D): `local:desc` → B, A, D, C; `local:asc` → D, A, B, C.
- [ ] **Step 2:** Run `bun test test/mod/columns.test.js test/mod/sort.test.js`. Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement, then update the older expectations in both files that encode 120/200 widths, the 940/680/800 thresholds for PRs, Assignees and Agent, or the old default order.
- [ ] **Step 4:** Run `bun test test/mod`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(mod): Local column, wider PR and Agent columns, Local sort key`.

### Task 6: Pane: the PR view and the table rows

**Files:**
- Create: `mod/lib/pr.js`
- Modify: `mod/lib/table.js`
- Test: `test/mod/pr.test.js`, `test/mod/table.test.js`

**Interfaces:**
- Consumes: hub `GhPr` (Task 1), `Local` (Task 3), `AgentRow` (Task 4), `ctx.local` in `compareIssues` (Task 5).
- Produces, `mod/lib/pr.js`:
  ```js
  export function prView(pr)        // → { number, url, title, state: "draft" | "open" | "merged" | "closed", review: null | { kind: "approved" | "changes" | "none", count, stale }, checks: null | { kind: "failed" | "running" | "passed", n, total } }
  export function prCell(view, mode) // mode "words" | "full" | "compact" → { icon, tone, number: "#33", word, review: null | { icon, tone, count, word }, checks: null | { icon, tone, text, of } }
  export function prLines(pr)       // → { review: string | null, checks: string | null } for Development
  export function prTooltip(pr, now)
  ```
  - `state` is `"draft"` when `pr.draft` and the PR is open. `review` and `checks` are null unless the state is open or draft **and** `pr.reviewsOnHead !== undefined` (an old row).
  - `review.kind`: `APPROVED` → approved, `CHANGES_REQUESTED` → changes, else none. `count` is `reviewsOnHead`; `stale` is `count === 0`.
  - `checks`: null when `pr.checks` is null or its total is 0; `failed` when `failed > 0` (`n` = failed); else `running` when `running > 0` (`n` = passed + failed); else `passed` (`n` = total).
  - `prCell` state: icon `git-pull-request-draft` / `git-pull-request` / `git-merge` / `git-pull-request-closed`; tone `muted` / `ansi2` / `ansi5` / `ansi1`; `word` `"Draft"` / `"Open"` / `"Merged"` / `"Closed"`, null in compact.
  - `prCell` review: icon `user-check` / `user-x` / `user`; tone `ansi2` / `blocked` / `dim`, and `dim` whenever `stale`; `count` as a string; `word` only in words mode: `"Approved"`, `"Changes requested"`, `"No review yet"`.
  - `prCell` checks: icon `circle-x` / `clock` / `circle-check`; tone `blocked` / `working` / `muted`. `text` and `of`: failed full `"2"` + `"/5"`, compact `"2"` + null, words `"2 of 5 failed"` + null; running full `"2"` + `"/4"`, compact `"2"`, words `"2 of 4 done"`; passed `"5"`, words `"5 passed"`.
  - `prLines`: `"Changes requested by @alex · 1 review since the last commit"` (or `"Approved by @alex · 2 reviews since the last commit"`, `"No review since the last commit"`); `"2 of 5 checks failed · lint, test (bun)"`, `"2 of 4 checks done"`, `"All 5 checks passed"`. Null for a part without data.
- Produces, `mod/lib/table.js`: `tableView(…, { …, localOf = () => null, agentsOf = () => [] })`. Each row gains `local` (`Local | null`), `agents` (`AgentRow[]`), `prUrl` (first PR's url or null), and `prs` becomes `{ first: prView(prs[0]), more } | null`. The sort context is `{ progress, local: localOf }`.

- [ ] **Step 1: Write the failing tests.** `pr.test.js` › "linked pr cell": one case per row of the artboard's "Linked PRs cell" list with exact `prCell` output for each mode, including the stale approval (`review: { icon: "user-check", tone: "dim", count: "0" }`), no checks (`checks: null`), merged and closed (`review: null, checks: null`). `pr.test.js` › "old pr rows": `prView({ number: 57, url: "", title: "t", state: "OPEN" })` → `{ state: "open", review: null, checks: null }`, and `prCell` of it does not throw. `table.test.js` › "rows carry local, agents and the pr view": `tableView` with `localOf` and `agentsOf` stubs puts their results on the row and `prs.first.state` is `"draft"` for a draft PR; "orders by local" through `tableView` with `sort = parseSort("local:desc")`.
- [ ] **Step 2:** Run `bun test test/mod/pr.test.js test/mod/table.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement. Update the existing `table.test.js` expectations of `prs.first`.
- [ ] **Step 4:** Run `bun test test/mod`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(mod): PR view with review and checks; table rows carry local and agents`.

### Task 7: Pane: keys, row menu, issue page sections, pane option

**Files:**
- Modify: `mod/lib/keys.js`, `mod/lib/nav.js` (`rowMenuSpec`), `mod/lib/issue-page.js`, `mod/lib/settings.js`
- Test: `test/mod/keys.test.js`, `test/mod/nav.test.js`, `test/mod/issue-page.test.js`, `test/mod/settings.test.js`

**Interfaces:**
- Produces:
  - Keys, in both the board and the issue maps: `g` → `"github"`; `shift-g` and `G` → `"githubPr"`. In the board map only: `shift-a` and `A` → `"agents"`.
  - `rowMenuSpec`: `["github", "Open issue on github.com", "external-link"]` with `key: "g"`, then `["githubPr", "Open PR #57 on github.com", "git-pull-request"]` with `key: "⇧G"` only when `issue.prs?.length`; neither when `issue.number == null`. Order: Copy link, the two github items, Close issue.
  - `properties(issue, ctx)`: `ctx.agents` (`AgentRow[]`) and `ctx.local` (`Local | null`). A section `{ key: "agents", rows }` comes right before Development when there are rows. Development is `{ key: "development", prs: [{ ...pr, view: prView(pr), lines: prLines(pr) }], local }` and shows when there is a PR or a local branch.
  - `parsePrefs`: `fetchBase` boolean, default `true`; the "This pane" switches gain `{ key: "fetchBase", text: "Fetch the base branch every 5 minutes", on }`.

- [ ] **Step 1: Write the failing tests** for each bullet above with those exact strings: key lookups in both views (and that `A` is unmapped in the issue view), the menu with and without a PR and for an `L-3` issue, the section order `[…, "agents", "development"]`, Development present with a local branch and no PR, `parsePrefs({}).fetchBase === true`, `parsePrefs({ fetchBase: false }).fetchBase === false`.
- [ ] **Step 2:** Run those four test files. Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement; update the old "Open on github.com" expectations.
- [ ] **Step 4:** Run `bun test test/mod`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(mod): keys and menu items to open the issue and PR; Agents and Development sections`.

### Task 8: Pane: the collapsed stack on panel rows and board cards

**Files:**
- Modify: `mod/lib/view.js` (`rowView`, the card view)
- Test: `test/mod/view.test.js`

**Interfaces:**
- Consumes: `agentStack`, `stackTooltip` (Task 4).
- Produces: `rowView` / the card view read `ctx.agents` (`AgentRow[]`, default `[]`). With at least one row, the `worker` part is replaced by `{ key: "agents", stack: agentStack(rows, "one"), tip: stackTooltip(rows) }` (width for fitting: 18, plus 14 when `stack.count`), which keeps the worker part's place in the drop order. One-line rows keep `workerDot: true` and gain `workerTone: stack.urgent`. With no rows everything is as today.

- [ ] **Step 1: Write the failing tests** › "agent stack on rows and cards": a claimed issue with three rows (one blocked) → line 2 has a part `agents` with `stack.count === 3` and `stack.urgent === "blocked"` and no `worker` part; one row → `stack.count === null`; no rows → the `worker` part as before (the existing test must still pass); the narrow breakpoint → `workerDot: true, workerTone: "blocked"`; the card's bottom row has the `agents` part in the worker's position.
- [ ] **Step 2:** Run `bun test test/mod/view.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `bun test test/mod`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(mod): collapsed agent stack on panel rows and board cards`.

### Task 9: Pane: drawing and wiring

**Files:**
- Modify: `mod/ui/kit.js` (shared pieces), `mod/ui/table.js`, `mod/ui/fields.js`, `mod/ui/row.js`, `mod/ui/card.js`, `mod/ui/popup.js` (or where pick popups are drawn), `mod/ui/settings.js` only if switches are not data-driven, `mod/actions.js`, `mod/boardtab.js`, `mod/main.js`, `mod/lib/sample.js`
- Create: icons in `mod/icons/` and `docs/pane-icons/` (Lucide, 24-unit viewBox, stroke 2, round caps): `external-link`, `git-branch`, `git-pull-request-draft`, `git-pull-request-closed`, `git-merge`, `user`, `user-check`, `user-x`, `circle-x`, `square-terminal`, `eye`, and `circle-check` / `clock` only if Herdr's set lacks them. The paths are the `<symbol>`s in the artboard file.
- Test: `bun run check` (the gallery), plus `test/mod/gpui-usage.test.js` as it stands.

**Interfaces:**
- Consumes: everything from Tasks 3 to 8.
- Produces (drawing, sizes from the spec and the artboard):
  - `kit.js`: `agentIcon(s, program, status, size)` (the 18 px slot, the dot rules of spec §4, `icon(program)` with the `agent` fallback), `agentStackEl(s, id, stack, { tip, onClick })`, `openButton(s, id, tip, onClick)` (20×20, external-link 12).
  - `table.js`: a `local` cell from `localCell(r.local, col.mode)`; the `prs` cell from `prCell(r.prs.first, col.mode)` plus `+n`; the `agent` cell = `agentStack(r.agents, col.mode)` icons, then the v2.5 count, a **48 px** bar and the label in full mode only; the Start button rule is unchanged. Open buttons on the hovered row (`o.rowHot`) and the selected row: after the id (not when `r.pendingId`) and at the right end of the PR cell. Cell clicks stop propagation. Tooltips: `localTooltip`, `prTooltip`. With no checkout found, every Local cell is empty and the Local header's tooltip is "Open <project> in Herdr to see local changes".
  - `fields.js`: the Agents section rows (icon, name mono 12, role tag, status words, terminal button) and the fuller Development section (PR row with state word and open button, `prLines`, the local-branch row and its counts line).
  - `row.js` / `card.js`: the `agents` part draws `agentStackEl` with the collapsed stack; the narrow dot uses `workerTone`.
  - Agents popup: a new pick/popup kind `agents`, 380 wide, from `agentsPopup(issue, rows)`; ↑↓ move, ↵ go, Space peek, Esc close; each row has an eye button.
- Produces (wiring):
  - `actions.js`: `github` and `githubPr` (`exec("open", [url])`; `githubPr` uses `issue.prs[0].url`); `openAgents(issue, anchor, cx)`; `agentGo(row, how, cx)` which runs `agentAction(row, how, { panes: panes(), terminals: terminals() })` → `run("pane.focus", { pane })`, `run("terminal.peek", { terminal })`, the existing read-output popup, or the toast "That terminal is gone".
  - The reader, in one place shared by the copies (follow the runs heartbeat pattern in `mod/main.js`): it finds the checkout with `startCandidates` + `isCheckoutOf`, calls `readLocal(exec, main, base, numbers, { now })` every `READ_MS` while the Board tab's Table is shown or a shown copy is sorted by `local`, once when that becomes true, and after Start returns; never two at once; never from render. It publishes `localToShared(snapshot)` under `LOCAL_KEY`; every copy reads `localFromShared(shared(LOCAL_KEY), now)`. `fetchDue` gates `fetchBase`; `enabled` is `prefs.fetchBase`; after a successful fetch it reads again.
  - `boardtab.js` and the panel pass `localOf: (i) => localFor(i, snapshot)` and `agentsOf: (i) => issueAgents(i, { lead: runs.agentFor(i), run: runs.runOf(i), panes: panes(), terminals: terminals(), chips: runs.reviewsOf(i) })` to `tableView`, `rowView`, the card view and `properties`. Build the per-render context once, as `runsCtx` does.
  - The Agent cell's click now opens the Agents popup (it replaces the v2.5 `chipFor` click). The key actions `github`, `githubPr`, `agents` act on the selected row.
  - `mod/lib/sample.js`: one sample issue with a dirty local branch, a PR with a review and failed checks, and two agents, so the check's gallery draws the new cells and the popup. Keep the gallery small (first-render time limit).

- [ ] **Step 1:** Add the icons and the `kit.js` pieces; draw the three table cells and the open buttons from sample data. Run `bun run check`. Expected: PASS.
- [ ] **Step 2:** Draw the Agents and Development sections, the stack on rows and cards, and the Agents popup. Run `bun run check`. Expected: PASS.
- [ ] **Step 3:** Wire the actions, the keys, the reader and the fetch. Run `bun run check`. Expected: PASS.
- [ ] **Step 4:** Read your own diff of `mod/main.js`, `mod/boardtab.js` and `mod/actions.js` once against Review Focus 1, 4 and 5 and the "never from render" rule; fix what you find.
- [ ] **Step 5:** Commit: `feat(mod): Local, PR state, open buttons and agents in the Table, panel and cards`.

### Task 10: Docs

**Files:**
- Modify: `docs/pane-design.md`, `docs/HANDOFF.md`, this plan (`## Deviations`)

- [ ] **Step 1:** `pane-design.md`: a "v2.6 (23 Nov)" entry in the changelog; §6a column table and width rules; §8 Development and the new Agents section; §10 the Agents popup and the two menu items; §11 `g`, `⇧G`, `⇧A`; §14 the new icons; a short "Local changes and fetch" note that points to the spec. Keep each edit in place, as the earlier versions did.
- [ ] **Step 2:** `HANDOFF.md`: a short "Table local, PR state, agents (23 Nov)" entry under "What exists" with the spec, plan, branch and worktree, what is built, and what waits for the author: the live check (GitHub cost of a cycle with the wider PR selection and the refresh query; `pane.focus` across Spaces; session names for a launched lead and a hand-started agent; one timed git read on the sandbox).
- [ ] **Step 3:** Fill `## Deviations` below: every place the code differs from the plan or spec, and each "Risks to check early" item with what was found or that it waits for the live check.
- [ ] **Step 4:** Run `bun run check`. Expected: PASS. Commit: `docs: Table local changes, PR state and agents in pane-design and the handoff`.

## Deviations

**General**
- Commit trailer: the commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, the model that wrote them (the session's attribution rule), not the `Claude Fable 5.2` line in the Global Constraints.

**Task 1 (hub PR fields)**
- `test/fixtures/github/PullStatus.json` is written by hand in the `PR_FIELDS` shape (its `request.note` says so), not recorded; nothing here called GitHub. The fields themselves are as the plan states they were checked on 23 Nov; this build did not re-check them live.
- `parsePr` sets `id` only when the node has one; a review with a null commit never counts as on the head; `reviewers` skips null authors and lists each login once, newest first. Extra test: a recorded `Details.json` without the new fields still parses.

**Task 2 (open-PR refresh)**
- The search window overlaps the last pull by 10 minutes, so an issue edited on GitHub is detailed again in the next cycle. The tests therefore run one "drain" cycle (clock +20 min) before setting the review, so the change can only arrive through `pullStatus`; the assertions are the plan's.
- Added: `pullOne` now marks an issue changed (log `{ dir: "pull", field: "prs" }`, `issue.updated`) when a detailed snapshot's PR list differs from the stored one. Without it a PR change that arrived with the issue pull was stored silently. Test "a PR change seen by the issue pull itself is published".
- Added a test that a transient `pullStatus` failure pauses the cycle (`paused: "unreachable"`). `FakeGitHub.pullStatus` costs `max(1, ceil(n / 50))`; `Store.openPrs` lists issues in id order; `ScopedGitHub` passes `pullStatus` through.

**Task 3 (local git state)**
- `ARGV` gains `commonDir(main)` (`rev-parse --path-format=absolute --git-common-dir`), which finds `FETCH_HEAD` for `stat -f %m`. `parseRefs` returns `committedAt` in ms. `readLocal` falls back to the base as given when `rev-parse --abbrev-ref` fails, and also leaves out a branch whose ahead/behind call fails.
- `fetchBase` with a local base returns `{ ok: false }` without calling `run`.
- The snapshot also carries `fetchTryAt` (so copies share the fetch schedule) and, when no Space has the checkout open, `noCheckout: true` with an empty `byIssue` (the header tooltip reads it).
- `localCell`: `files` is null for the clean and not-checked-out states (they show the word in full mode, only the icon and arrows in compact). The tooltip adds "also <other branches>" when there are several, and leaves the fetch part out when nothing is known about it.
- Added `localLine(local, base)` for the Development counts line, with a test.
- Not built: "if the cell is still too tight, the +/− pair goes first". The cell keeps its parts and truncates the word; at the Local widths (200 / 104) the parts fit.

**Task 4 (agents in an issue)**
- `issueAgents` takes an optional `agents` (Herdr `agents()`) to find a hand-started pane's tab name, since `PaneInfo` has only the tab id. Reviewer rows carry `ended` ("Finished" / "Failed (exit 1)") for `agentLine`; popup rows carry their `AgentRow` as `agent`.
- Herdr reports no times, so the artboard's "asked 4 min ago", "started 6 min ago" and "Idle for 12 min · codex · started by hand in the worktree" are left out: the lines are "Needs you · 9/11 Review", "Reviewing · round 1", "Idle".

**Task 5 (columns and sort)**
- A Linked PRs column you narrow below 200 px yourself goes compact but stays resizable at your width; only the `T < 1240` compact form (156) is fixed. Otherwise a narrow drag could never be undone by dragging.
- The Sort menu has one more key, so its height grows from 538 to 569 (tests updated).
- Older tests updated to the v2.6 widths and rules; none were removed. The Title-handle test moved from T 1500 to 1856 so that Title still fills 648 px.

**Task 7 (keys, menu, sections, prefs)**
- The row-menu assertions sit in `nav.test.js` (new) and the existing `edit.test.js`.

**Task 8 (collapsed stack)**
- `DROP_ORDER` gains `agents` right after `worker`; a dropped stack becomes the dot, like the chip. A hand-started agent on an unclaimed issue also shows the stack (and the narrow dot). `workerTone` is null when there are no agents.

**Task 9 (drawing and wiring)**
- The popup and pick kind is `issueAgents`, not `agents`: `agents` is already the My agents popup's pick kind (`applyPickAction`).
- The reader is in a new mixin, `mod/local-reader.js` (`main.js` is over 900 lines). A copy counts as shown while it has rendered within the last 90 s; it reads while it wants Local, and skips a read when the shared snapshot is under 13 s old (another copy just read). The checkout search uses this Mac's Spaces only (Spaces with a `machine` are skipped). An unreadable repo publishes `null`, so every cell is empty; nothing is toasted.
- Every Table row now reports hover (for the open buttons), not only startable rows.
- The Agent cell keeps the v2.5 66 px bar when it has no agent icons; with icons the bar is 48 px. With agents present the Start button is not drawn over them.
- The open button for the issue is also in the issue view's header and the detail pane's header; each Development PR row has one.
- Gallery: the shots with more than 60 rows use the virtual list, whose cells `herdr-app check` never draws. So the customised-table shot changed to a layout that includes `local` and a 380 px Linked PRs column (words form), the filter `q: "slug"` (only #108), 1300 × 500, with #108 selected (open buttons). Checked by making each new cell, the stack, the sections and the popup throw in turn: the check failed each time, then passed once restored. Sample data: `SAMPLE_LOCAL`, `SAMPLE_AGENTS` and a full PR on #108; the sample program has no icon, so it draws `icons/agent.svg`.

**Risks to check early**
- GraphQL fields: as stated in Task 1 (checked by the plan's author on 23 Nov; not re-run here).
- GitHub cost of a cycle with the wider selection and the refresh query: **waits for the author's live check.**
- `pane.focus` across Spaces and tabs: **waits for the author's live check.**
- Session names from `terminals()` for a lead started by `hgs launch` and for a hand-started agent: **waits for the author's live check.**
- Fetch flags: this Mac has git 2.54.0 (`git --version`), so `--no-auto-maintenance` (git 2.29+) is there. Whether a credential helper or the keychain can still prompt: **waits for the author's live check.**
- `exec` cost every 15 s (one timed read on the sandbox with three worktrees): **waits for the author's live check.**

### Review fixes (23 Nov)

A whole-branch review came back "merge with fixes"; the author approved fixing all of it. Test-first, one commit per item except where noted.

1. **Old PR rows backfilled.** `Store.prsWithoutIds()` lists node ids of live issues with an open PR saved without an id; the cycle adds them to `want` (as `labelsStale` forces a re-read). Converges: once detailed, the PRs carry ids. Issues without a node id are skipped.
2. **Local sort in the panel and the Board columns.** `model.sections(f, sort, { local })`; `sectionsNow` passes the per-render `localOf`. (The review found this unrecorded: the first build sorted only the Table.)
3. **Shown is Herdr's state.** `copyShown(role, { spaces, layout, boardTabId, boardTabs, panes })` in `mod/lib/board-tab.js`: board = its tab is the active tab of the active Space; main = right panel shown and `panel-body` on `issues`; split = one of this mod's non-board panes is in the active tab of the active Space (a split copy can't tell which pane is its own, so any of its splits shown counts). The loop re-checks it every pass. The 90 s render heuristic remains only where `copyShown` returns null: a Board tab copy that hasn't found its tab id yet, or no `layout()`. This replaces the Task 9 deviation "a copy counts as shown while it has rendered within the last 90 s".
4. **Fetch single-flight across copies; no needless republish.** Pure `localNext` / `localValue` / `localPublishNeeded` in `mod/lib/local.js`. The try time is published before a fetch, and the published try time is the max of all known ones. An unchanged snapshot is republished only after 45 s. The 13 s read skip stays.
5. **No `origin/HEAD`.** `readLocal` tries `origin/main`, then `origin/master`; none gives a `noBase` snapshot (empty `byIssue`, never fetched) and the header tooltip "Can't find the base branch (<base>). Set launch.base in Settings › Start." Only a base with `refs/remotes/<base>` is fetched (`ARGV.remoteRef`, `canFetch`).
6. **Agents from other repositories.** `issueAgents` takes `roots` (main worktree and every live linked one, from the snapshot via `localRoots`, which ignores age); an "other" counts only when `pane.cwd` equals a root or is inside one (`/rx` is not inside `/r`). No roots, no others.
7. **Review credit.** `PR_FIELDS` selects `author { login }`; the author's reviews never count. `reviewsOnHead` is non-author submitted reviews on the head; `deciders` (replaces `reviewers`) and `decidedOnHead` as ruled. Pane: the icon is dim unless decided on head, the number dim only at 0 (`countTone`); `prLines` per the new wording; a row saved by the first build (no `decidedOnHead`) treats a head count as decided, and `reviewers` is still read as a fallback. Spec §2 updated.
8. **More than 50 checks:** the unread rest counts as running.
9. **FETCH_HEAD per worktree:** the snapshot carries `main` (the first `worktree list` entry); the fetch runs there. `FETCH_HEAD` is stat'ed in `--git-common-dir`, which is the main worktree's git dir, so that part already held. Committed with 4, 5, 10 and 16 (one commit, same reader).
10. **No cache of "none found":** `checkoutCache` / `cachedCheckout` keep only a found folder. (The review found this unrecorded.)
11. **Permanent refresh errors** are logged (`msg: "pr refresh failed"`) and the cycle carries on; transient ones still pause. Each issue the refresh changes counts in `report.pulled`.
12. **Words form** shows the word and the count ("Changes requested 1"; `review.text`). (The review found this unrecorded.)
13. **The claim's worker in the stack tooltip:** "mbp/lead-10 · lead-10 needs you · …". Committed with 14.
14. **All finished:** `dotTone` maps the 5 px dot: idle `muted`, finished `dim`, never `working`.
15. **github.com only:** `githubLink(url)` gates the open buttons, `g` / `⇧G`, the menu items and the Development PR buttons. Markdown links in bodies are unchanged (not in the item).
16. **Prunable worktrees:** `parseWorktrees` marks `prunable`; such a folder is no worktree for its branch (it shows "not checked out") and is not a root.
17. **Compact Agent cell:** `agentBarWidth` gives the bar what 88 px leaves after padding, the 34 px count and the gap (28 px).
18. **Hover:** `hotAfter` ignores a leave from a row that is no longer the hot one.
19. **Fetch hardening:** `--no-recurse-submodules` and `GCM_INTERACTIVE=never`; exact-args test and spec updated.
20. **`agentGo`:** `doAgentAction` (pure, run injected) turns a throwing `pane.focus` / `terminal.peek` into "That terminal is gone".
21. **Dead code:** `chipFor` and its test removed (nothing else used it); the Table's unused `onChip` option removed from `boardtab.js`. Review chips on rows, cards and the issue view keep their handler.
22. **`GraphQLGitHub.pullStatus` chunking:** a test with 120 ids (50, 50, 20; an unknown id left out). Written after the code existed, so it passed at once.
23. **Gallery:** #108 now has four agents (needs you, working, idle, finished) and the customised-table shot filters `q: "u"` (four rows), so #12's clean Local cell draws too. The check stays green.
24. **Docs:** `docs/pane-design.md` §6d (per-copy reads, the shown rule, the base fallback, fetch flags, review rules, roots), the spec (§1 when / fetch / base, §2 review fields and cell, §4 others), `docs/HANDOFF.md`, and this block.

Not in scope, to watch: `PR_FIELDS` stays inside the issue fragment, so a permanent error on the Details query because of the PR selection would block issue pulls; check for it in the live run.
