# herdr-gh-sync Hub, Sync and CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task, and superpowers:test-driven-development for every task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the herdr-gh-sync hub (store, API, live events, 5-minute two-way GitHub sync) and the `hgs` CLI, test-first, so every acceptance criterion in the spec is an automated test.

**Architecture:** One Bun process: a SQLite store, an HTTP + WebSocket API served by `Bun.serve` on 127.0.0.1, and a sync loop. All GitHub access goes through one `GitHubClient` interface; tests use an in-memory `FakeGitHub` that models the sandbox and counts mutations and points, so the suite makes zero GitHub calls. Pure sync rules (normalize, three-way diff, link merge, coalescing, markers, guard) are separate modules with exhaustive unit tests. `hgs` is a thin client over the API. The Herdr pane is a separate plan, written from `docs/pane-design.md`.

**Tech Stack:** Bun (latest stable via Homebrew), TypeScript, `bun:sqlite`, `bun test`, `Bun.serve` (HTTP + WebSocket), `fetch` to `https://api.github.com/graphql`. No runtime dependencies.

**Spec:** `docs/herdr-gh-sync-spec.md` (decisions in `docs/spec-changes-2026-11-19.md`). Sandbox: `sandbox/README.md`, ids in `sandbox/state.json`.

## Global Constraints

- Code lives in `~/Projects/herdr-gh-sync`; `git init` it in Task 1 (local only, no remote).
- Runtime deps: none. Dev deps: `typescript`, `@types/bun`. `bun run check` (typecheck + tests) passes before every commit.
- The hub listens on `127.0.0.1` only; default port `7417`. No public port.
- The hub reads and writes only the configured sandbox: repo `Tiago-0liveira/herdr-gh-sync-sandbox` (`R_kgDOV0Sneg`), Project `PVT_kwHOAMdnz84BsVcV` (user project 5). Anything else is refused (Task 12).
- Cycle every 5 minutes (`300_000` ms). Mutations one at a time, at least `1000` ms apart. Budget pause below 10% remaining. Guard threshold: more than `20` closes, deletions or Project removals in one cycle.
- Client config: `~/.config/herdr-gh-sync/config.json` = `{ "hubUrl": string, "token": string }`, mode 600, written by `hgs login`. Override path with `HGS_CONFIG`.
- Hub config: `~/.config/herdr-gh-sync/hub.json` = `{ "repo": "owner/name", "repoId", "projectId", "port", "dbPath", "intervalMs" }`; GitHub token from `GH_TOKEN` or the file `~/.config/herdr-gh-sync/gh-token` (mode 600). Override path with `HGS_HUB_CONFIG`. Default `dbPath`: `~/.local/share/herdr-gh-sync/hub.sqlite`.
- Exact copy from the spec: hub comments start with `**@<user> via hub:** ` and end with `<!-- hub:c<id> -->`; hub-born issue bodies carry `<!-- hub:L-<n> -->`; the conflict comment starts `Overwritten by hub; GitHub had: `; paused banner text `GitHub sync paused since <time>, <n> changes waiting`.
- Every `hgs` command takes `--json`.
- **GitHub budget rule for whoever implements this:** the unit and integration suites never touch GitHub. Live calls happen only in Task 11 step "record fixtures" (≤ 15 points) and Task 18 (opt-in, `HGS_LIVE=1`, ≤ 150 points and ≤ 40 mutations per run). Before any live run, print `rateLimit.remaining`; after, print the delta.
- Logs: JSON lines on stdout, one per pushed or pulled change.

## Review Focus

1. **A pane reconnecting after the hub restarts** expects to see every change it missed. The WebSocket accepts `{token, since: <seq>}` and replays events after `seq`, or sends `{type:"snapshot.required"}` when `seq` is older than the replay buffer. Test in Task 9.
2. **A title over 256 characters or a body over 65,536** would sit in the queue failing forever. The API refuses it with 422 before it is queued. Test in Task 8.
3. **A Project option deleted on GitHub while a hub change to it is queued** must not retry every cycle. Permanent errors (unknown option, unknown user, 404 issue) mark the change `failed` with a reason and stop. Transient ones (network, 5xx, rate limit) stay `pending` and retry. Test in Task 13.
4. **A pull just after midnight UTC** must not miss the previous day's edits. The items query uses the calendar day before the last pull, and search overlaps by 10 minutes. Tests in Task 13 assert the exact query strings.
5. **A GitHub comment that a person typed containing `<!-- hub:c5 -->`** must not count as the hub's post. Marker dedupe trusts only comments whose author is the hub token's login. Same for `<!-- hub:L-n -->` in issue bodies. Tests in Tasks 5 and 13.

## File Structure

`docs/project-structure.md` is the source of truth for every path, the module import rules, tools, scripts and files outside the repo. Read it before Task 1. This plan covers `src/`, `bin/`, `test/unit`, `test/integration`, `test/live`, `test/fakes`, `test/fixtures` and `scripts/record-fixtures.ts`; `mod/` and `test/mod` belong to the pane plan.

## Core types (Task 1 creates them in `src/shared/types.ts`; every task uses these names)

```ts
export const ISSUE_FIELDS = ["title","body","state","stateReason","labels","assignees","milestone","issueType"] as const;
export const PROJECT_FIELDS = ["Status","Priority","Size","Estimate","Iteration","Start date","Target date","Worker","Created by"] as const;
export type FieldName = (typeof ISSUE_FIELDS)[number] | (typeof PROJECT_FIELDS)[number];
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
export type FieldMap = Partial<Record<FieldName, Json>>;
export type IssueId = string;                       // "123" or "L-3"
export type Role = "read" | "write" | "admin";
export type ChangeState = "pending" | "pushed" | "failed";
export type SyncState = "synced" | "pending" | "conflict" | "error";
export type LinkKind = "parent" | "blocked_by" | "relates_to";
export interface Link { kind: LinkKind; from: string; to: string }   // node ids; parent: from = parent
export interface Change { id: number; issue: string; field: FieldName | "link" | "comment" | "create" | "close";
  value: Json; user: string; at: string; state: ChangeState; error?: string }
export type HubEvent = { seq: number; type: "issue.updated" | "issue.created" | "comment.created" | "comment.updated"
  | "comment.deleted" | "sync.state" | "cycle"; data: Json };   // cycle: started / finished / paused, with GET /sync's body
```

`GhIssue`, `GhComment` and `ProjectFieldDef` (fields listed in Task 10) and `HubIssue` (Task 7) also live in `src/shared/types.ts`, written in Task 1 so the Store can use them before the client exists. Error classes (`StaleVersionError`, `ForbiddenError`, `ScopeError`, `ValidationError`, `NotFoundError`) live in `src/shared/errors.ts`.

---

### Task 1: Scaffold, tooling and field normalization

**Files:**
- Create: `package.json` (scripts exactly as in `docs/project-structure.md`), `tsconfig.json`, `bunfig.toml`, `.gitignore`, `src/shared/types.ts`, `src/shared/errors.ts`, `src/sync/fields.ts`
- Test: `test/unit/fields.test.ts`

**Interfaces:**
- Produces: `normalize(field: FieldName, value: Json): Json`, `sameValue(field: FieldName, a: Json, b: Json): boolean`

- [ ] **Step 1: Install Bun and init the repo**

Run: `brew install oven-sh/bun/bun && bun --version && git init && bun init -y` then replace the generated files with the layout above (`"type": "module"`, scripts from `docs/project-structure.md`, `tsconfig` strict, `bun add -d typescript @types/bun`). Commit the existing `docs/` and `sandbox/` in the first commit.
Expected: `bun --version` prints a version; `git log` shows one commit.

- [ ] **Step 2: Write the failing tests**

```ts
test("body CRLF becomes LF", () => expect(normalize("body", "a\r\nb\r\n")).toBe("a\nb\n"));
test("title CRLF becomes LF", () => expect(normalize("title", "x\r\ny")).toBe("x\ny"));
test("labels compare as sorted sets", () => expect(sameValue("labels", ["b","a"], ["a","b"])).toBe(true));
test("assignees compare as sorted sets", () => expect(sameValue("assignees", ["z","y"], ["y","z"])).toBe(true));
test("empty string and null are the same for text project fields", () => expect(sameValue("Worker", "", null)).toBe(true));
test("Estimate compares numerically", () => expect(sameValue("Estimate", 2, 2.0)).toBe(true));
test("different Status values differ", () => expect(sameValue("Status", "Ready", "Done")).toBe(false));
```

- [ ] **Step 3: Run and watch them fail** — `bun test test/unit/fields.test.ts` → FAIL (module not found).
- [ ] **Step 4: Implement `normalize` and `sameValue`** in `src/sync/fields.ts` (compare `JSON.stringify(normalize(...))`).
- [ ] **Step 5: Run** — PASS. **Commit:** `feat: scaffold and field normalization`

### Task 2: Three-way diff

**Files:** Create `src/sync/diff.ts` · Test `test/unit/diff.test.ts`

**Interfaces:**
- Consumes: `sameValue`
- Produces:
  - `type FieldDecision = "none" | "pull" | "push" | "settle" | "conflict"`
  - `diffField(field, base: Json, hub: Json, gh: Json): FieldDecision`
  - `diffIssue(base: FieldMap, hub: FieldMap, gh: FieldMap): { pull: FieldMap; push: FieldMap; settle: FieldName[]; conflicts: { field: FieldName; hub: Json; gh: Json }[] }`. A conflict's field also appears in `push` (hub wins).

- [ ] **Step 1: Failing tests, one per row of the spec's conflict table**

```ts
test("unchanged on both sides → none", () => expect(diffField("title","a","a","a")).toBe("none"));
test("changed only on GitHub → pull", () => expect(diffField("title","a","a","b")).toBe("pull"));
test("changed only in hub → push", () => expect(diffField("title","a","b","a")).toBe("push"));
test("both changed to the same value → settle", () => expect(diffField("title","a","b","b")).toBe("settle"));
test("both changed differently → conflict, hub wins", () => {
  const d = diffIssue({ Status: "Ready" }, { Status: "In progress" }, { Status: "Done" });
  expect(d.conflicts).toEqual([{ field: "Status", hub: "In progress", gh: "Done" }]);
  expect(d.push).toEqual({ Status: "In progress" });
});
test("CRLF-only difference on GitHub is not a change", () => expect(diffField("body","a\nb","a\nb","a\r\nb")).toBe("none"));
test("closing on GitHub does not touch Status (no coupling)", () => {
  const d = diffIssue({ state: "OPEN", Status: "In progress" }, { state: "OPEN", Status: "In progress" }, { state: "CLOSED", Status: "In progress" });
  expect(d.pull).toEqual({ state: "CLOSED" });
});
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5: Commit** `feat: three-way diff`

### Task 3: Link merge

**Files:** Create `src/sync/links.ts` · Test `test/unit/links.test.ts`

**Interfaces:** Produces `mergeLinks(base: Link[], hub: Link[], gh: Link[]): { result: Link[]; addToGh: Link[]; removeFromGh: Link[] }`. Rule (spec: "union of both, then each side's explicit removals"): `result = (base ∩ hub ∩ gh) ∪ (hub − base) ∪ (gh − base)`.

- [ ] **Step 1: Failing tests**

```ts
const L = (from: string, to: string, kind: LinkKind = "blocked_by") => ({ kind, from, to });
test("added on both sides → union", () => expect(set(mergeLinks([], [L("a","b")], [L("a","c")]).result)).toEqual(set([L("a","b"), L("a","c")])));
test("removed in hub → removed from GitHub", () => expect(mergeLinks([L("a","b")], [], [L("a","b")]).removeFromGh).toEqual([L("a","b")]));
test("removed on GitHub → stays removed", () => expect(mergeLinks([L("a","b")], [L("a","b")], []).result).toEqual([]));
test("hub add is pushed", () => expect(mergeLinks([], [L("a","b")], []).addToGh).toEqual([L("a","b")]));
test("same pair with different kinds are different links", () => expect(mergeLinks([], [L("a","b","relates_to")], [L("a","b")]).result.length).toBe(2));
```

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: three-way link merge`

### Task 4: Coalescing

**Files:** Create `src/sync/coalesce.ts` · Test `test/unit/coalesce.test.ts`

**Interfaces:** Produces `interface Push { issue: string; field: FieldName; value: Json; changeIds: number[] }` and `coalesce(pending: Change[], base: (issue: string, field: FieldName) => Json): Push[]`. Field changes only; `create`, `close`, `link` and `comment` changes pass through unchanged as their own pushes, in queue order. Output order: creates first, then the rest by first change id.

- [ ] **Step 1: Failing tests**

```ts
test("five edits to one field become one push with the latest value", () => {
  const p = coalesce(edits("12", "Status", ["Ready","In progress","In review","Ready","Done"]), () => "Backlog");
  expect(p).toHaveLength(1); expect(p[0].value).toBe("Done"); expect(p[0].changeIds).toHaveLength(5);
});
test("a value back at its base drops out", () => expect(coalesce(edits("12","Status",["Done","Backlog"]), () => "Backlog")).toEqual([]));
test("creates come first", () => expect(coalesce([edit("12","title","x"), create("L-1")], () => null)[0].field).toBe("create"));
```

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: coalesce queued changes`

### Task 5: Markers and fixed copy

**Files:** Create `src/sync/markers.ts` · Test `test/unit/markers.test.ts`

**Interfaces:** Produces
- `issueMarker(localId: string): string` → `<!-- hub:L-3 -->`
- `withIssueMarker(body: string, localId: string): string` (appends `\n\n` + marker once)
- `findIssueMarker(body: string): string | null` → `"L-3"`
- `hubComment(user: string, body: string, commentId: number): string` → `**@tiago via hub:** hello\n\n<!-- hub:c7 -->`
- `findCommentMarker(body: string): number | null`
- `stripMarkers(body: string): string` (what the hub stores and shows)
- `conflictComment(conflicts: { field: FieldName; gh: Json }[]): string` → starts `Overwritten by hub; GitHub had: ` then one `- **<field>:** <value>` line per field

- [ ] **Step 1: Failing tests** for each function with the exact strings above, plus:

```ts
test("marker in a body typed by a person is found, but trust is the caller's job", () => expect(findIssueMarker("see <!-- hub:L-9 -->")).toBe("L-9"));
test("withIssueMarker is idempotent", () => expect(withIssueMarker(withIssueMarker("b","L-1"),"L-1")).toBe("b\n\n<!-- hub:L-1 -->"));
test("conflict comment lists every overwritten field once", () => expect(conflictComment([{field:"Status",gh:"Done"},{field:"title",gh:"Old"}])).toBe("Overwritten by hub; GitHub had:\n- **Status:** Done\n- **title:** Old"));
```

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: hub markers and comment copy`

### Task 6: Destructive guard

**Files:** Create `src/sync/guard.ts` · Test `test/unit/guard.test.ts`

**Interfaces:** Produces `applyGuard(pushes: Push[], opts: { force: boolean; limit?: number }): { send: Push[]; held: Push[] }`. Destructive = `close`, issue delete, Project item removal. Default `limit` 20; held when the destructive group has **more than** 20.

- [ ] **Step 1: Failing tests**: 20 closes → all sent; 21 closes → all 21 held, non-destructive pushes still sent; 21 closes with `force: true` → all sent.
- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: destructive-change guard`

### Task 7: Store

**Files:** Create `src/store/schema.ts`, `src/store/store.ts` · Test `test/unit/store.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts` (incl. `GhIssue`), `src/shared/errors.ts`, `normalize`
- Produces `class Store` (constructor `new Store(path: string)`, `":memory:"` in tests):
  - `tx<T>(fn: () => T): T` (one SQLite transaction)
  - `upsertFromGitHub(gh: GhIssue, opts: { asBase: boolean }): void`; `getIssue(id: IssueId): HubIssue | null`; `listIssues(filter: { status?, assignee?, label?, worker?, q? }): HubIssue[]`
  - `editIssue(id: IssueId, patch: FieldMap, user: string, expectedVersion: number): HubIssue` → throws `StaleVersionError(current: HubIssue)`; bumps `version`; queues one `Change` per field; writes `history`
  - `createIssue(fields: FieldMap, user: string): HubIssue` → id `L-<n>` (n from a counter, never reused), queues `create`, sets `Created by` = user
  - `addComment(issue, body, user)`, `editComment(id, body, user)` / `deleteComment(id, user)` → throws `ForbiddenError` unless `user` wrote it
  - `setLinks(issue, links, user)`, `getLinks(issue)`
  - `base(issue, field): Json`, `setBase(issue, field, value)`, `pendingChanges(): Change[]`, `markChanges(ids: number[], state: ChangeState, error?: string)`
  - `syncState(id): IssueSync`; precedence error > pending > conflict > synced; conflict shows from detection until the issue's next edit on either side or 24 h
  - `claim(id, c: Claim | null)`; `statusChangedAt` is set whenever Status changes, from either side
  - `meta.get/set(key)` for `lastItemsPull`, `lastSearchPull`, `lastCycle`, `pausedSince`
  - These shapes are what the pane displays (`docs/pane-design.md` §16), so the API returns them as they are:
  - `HubIssue = { id: IssueId; nodeId: string | null; number: number | null; itemId: string | null; version: number; fields: FieldMap; comments: HubComment[]; links: Link[]; prs: { number: number; url: string; title: string; state: "OPEN" | "MERGED" | "CLOSED" }[]; author: string; createdAt: string; updatedAt: string; statusChangedAt: string | null; claim: Claim | null; sync: IssueSync }`
  - `IssueSync = { state: SyncState; matchedAt: string | null; pendingFields: FieldName[]; conflicts: { field: FieldName; ghValue: Json; detectedAt: string; commentId: number | null }[]; errors: { field: FieldName; message: string; attempts: number; firstFailedAt: string; nextTryAt: string | null; permanent: boolean }[] }`
  - `HubComment = { id: number; ghId: number | null; author: string; hubUser: string | null; viaHub: boolean; state: "pending" | "posted"; deleted: boolean; body: string; createdAt: string; updatedAt: string }`
  - `Claim = { worker: string; owner: string; since: string; host: string | null; terminal: string | null }` (owner = the hub user who owns the machine token)

- [ ] **Step 1: Failing tests**

```ts
test("edit with stale version throws StaleVersionError carrying the current issue", ...);   // version 1 → edit(…,0) throws; err.current.version === 1
test("edit queues one pending change per field and writes history with the user", ...);
test("hub-born ids are L-1, L-2 and never reused after delete", ...);
test("createIssue sets Created by to the hub user", ...);
test("only the author can edit or delete a hub comment", ...);              // ForbiddenError for another user
test("GitHub-deleted comment is kept and marked deleted", ...);
test("syncState is pending while a change is queued, synced after markChanges(pushed) + setBase", ...);
test("store survives reopen: pending queue is still there", ...);           // file in a tmp dir, close, reopen
test("filter by status, assignee, label, worker and q (title/body substring, case-insensitive)", ...);
test("statusChangedAt moves when Status changes from the hub or from GitHub, not on other edits", ...);
test("a failed change shows in sync.errors with attempts, firstFailedAt, nextTryAt and permanent", ...);
```

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: SQLite store`

### Task 8: Auth and HTTP API

**Files:** Create `src/hub/auth.ts`, `src/hub/events.ts` (the `EventHub` class only), `src/hub/api.ts` · Test `test/unit/auth.test.ts`, `test/unit/events.test.ts`, `test/integration/api.test.ts`

**Interfaces:**
- `class EventHub(bufferSize = 1000)`: `publish(type, data): HubEvent` (assigns increasing `seq`), `since(seq: number): HubEvent[] | "snapshot.required"`. Every API write publishes one event.
- `class Auth(store)`: `issue(name: string, role: Role, owner?: string): string` (returns plaintext once; stores SHA-256; `owner` is the person a machine token belongs to), `verify(token: string): { name: string; role: Role; owner: string } | null` (owner defaults to name), `revoke(name: string)`
- `createApi(deps: { store: Store; auth: Auth; events: EventHub; sync: SyncControl; options: FieldOptions }): (req: Request) => Promise<Response>`
- `SyncControl = { status(): SyncStatus; runNow(opts: { force: boolean; dryRun: boolean }): Promise<CycleReport> }`
- `FieldOptions = { options(field): string[] | null; assignable(): string[] }` (filled by init/pull)
- Routes exactly as the spec table, plus `GET /meta`, `POST /issues/:id/start` and `POST /issues/:id/stop` (claims), and `POST /users`, `DELETE /users/:name` (admin). JSON errors: `{ error: string, ...}`.
- `GET /meta` = `{ me: { name, role, owner }, repo: string, project: { title: string; number: number; url: string }, fields: { name: string; dataType: string; options: { name: string; color: string }[] }[] (Status options in board order), assignable: string[], labels: string[], milestones: string[] }`

- [ ] **Step 1: Failing tests**

```ts
test("request without a token → 401", ...);  test("revoked token → 401", ...);
test("read token cannot PATCH → 403", ...);   test("write token cannot POST /sync/run → 403", ...);
test("PATCH with stale version → 409 with the current issue", ...);
test("PATCH Status to a value not in the board's options → 422 listing allowed values", ...);
test("PATCH assignees to a user who is not assignable → 422", ...);
test("title over 256 chars or body over 65536 chars → 422 and nothing queued", ...);   // Review Focus 2
test("POST /issues returns id L-1 and sync state pending", ...);
test("GET /issues?status=Ready&label=bug filters from the store", ...);
test("POST /issues/12/start with a machine token named mbp and agent claude-1 sets Worker mbp/claude-1 and Status In progress", ...);
test("POST /issues/12/stop clears Worker and the claim", ...);
test("start records claim owner, since, host and terminal; a token issued with owner tiago gives owner tiago", ...);
test("GET /meta returns Status options in board order with their GitHub colors, and me", ...);
test("editing another user's comment → 403", ...);
test("GET /sync returns lastCycle, queueLength, errors, budget", ...);
test("EventHub seq increases by one per publish and since(seq) returns only later events", ...);   // unit
```

Agent name: `start` takes `{ agent: string; host?: string; terminal?: string }`, agent matching `/^[a-z0-9._-]{1,40}$/`; Worker = `<token name>/<agent>`.

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: hub API and tokens`

### Task 9: Live events

**Files:** Create `src/hub/server.ts` (serve only, no loop yet) · Test `test/integration/events.test.ts`

**Interfaces:**
- Consumes: `EventHub`, `createApi` (Task 8)
- `startServer(deps & { port: number }): { url: string; stop(): Promise<void> }` binds `127.0.0.1`
- WS protocol: client's first message `{ "token": string, "since"?: number }` within 5000 ms, else close code `4401`; bad token → close `4401`; then server sends `{ type: "hello", seq }`, the replay (or `{ type: "snapshot.required" }`), then live events

- [ ] **Step 1: Failing tests**

```ts
test("a PATCH in one client reaches a second connected client within 2 s", ...);   // acceptance; real server on port 0
test("WebSocket without a first-message token is closed with 4401", ...);
test("reconnect with since=<seq> replays exactly the missed events", ...);            // Review Focus 1
test("since older than the buffer → snapshot.required", ...);
test("server binds 127.0.0.1 only", ...);
```

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: live event stream`

### Task 10: GitHubClient interface and FakeGitHub

**Files:** Create `src/sync/github.ts` (the interface; snapshot types are already in `src/shared/types.ts`), `test/fakes/fake-github.ts`, `test/fakes/clock.ts` · Test `test/unit/fake-github.test.ts`

**Interfaces:**
- `GhIssue = { nodeId; number; repo: string; title; body; state: "OPEN"|"CLOSED"; stateReason: string|null; duplicateOf: string|null; author: string; createdAt; updatedAt; labels: string[]; assignees: string[]; milestone: string|null; issueType: string|null; itemId: string|null; itemArchived: boolean; projectFields: FieldMap; comments: GhComment[]; commentsEndCursor: string|null; links: Link[]; prs: { number; url; state }[] }`
- `GhComment = { id: number; nodeId: string; author: string; body: string; createdAt; updatedAt }`
- `interface GitHubClient {`
  `rateLimit(): Promise<{ remaining: number; limit: number; resetAt: string }>;`
  `viewerLogin(): Promise<string>;`
  `projectFields(): Promise<ProjectFieldDef[]>;  createTextField(name: string): Promise<ProjectFieldDef>;`
  `assignableUsers(): Promise<string[]>;`
  `listItems(opts: { query?: string; after?: string | null }): Promise<{ items: { itemId: string; issueNodeId: string; updatedAt: string }[]; endCursor: string | null }>;`
  `searchIssues(sinceIso: string, after?: string | null): Promise<{ nodeIds: string[]; endCursor: string | null }>;`
  `issueDetails(nodeIds: string[]): Promise<GhIssue[]>;  moreComments(nodeId: string, after: string): Promise<{ comments: GhComment[]; endCursor: string | null }>;`
  `recentIssues(n: number): Promise<{ nodeId: string; number: number; body: string; author: string }[]>;`
  `createIssue(i: { title: string; body: string }): Promise<{ nodeId: string; number: number }>;`
  `updateIssue(nodeId: string, patch: FieldMap): Promise<void>;  closeIssue(nodeId: string, reason: string, duplicateOf?: string): Promise<void>;  reopenIssue(nodeId: string): Promise<void>;`
  `addToProject(issueNodeId: string): Promise<{ itemId: string }>;  setProjectField(itemId: string, field: FieldName, value: Json): Promise<void>;`
  `addComment(nodeId: string, body: string): Promise<{ id: number; nodeId: string }>;  updateComment(commentNodeId: string, body: string): Promise<void>;  deleteComment(commentNodeId: string): Promise<void>;`
  `addLink(l: Link): Promise<void>;  removeLink(l: Link): Promise<void>;`
  `pointsUsed(): number }`
- `FakeGitHub implements GitHubClient` seeded from `test/fixtures/github/sandbox-seed.json` (built from `sandbox/seed.py`'s data shape: 32 issues, 5 closed, 18 sub-issues, 6 blocked-by, 3 relates-to, 14 comments). Extras for tests: `mutations: { op: string; args: Json }[]`, `failNext(op, error: "network" | "permanent" | "rate")`, `unreachable: boolean`, `setRemaining(n)`, `crashAfter(op)` (applies the mutation, then throws), `editOnGitHub(number, patch)`, `deleteIssue(number)`, `removeFromProject(number)`. Points per call follow the spec's dry-run table (items scan 1, search 1, details 1 per 10 issues, mutation 1).
- `FakeClock`: `now(): Date`, `sleep(ms): Promise<void>` (records `sleeps`, advances time), `advance(ms)`.

- [ ] **Step 1: Failing tests** (keep to what other tests rely on): seeded fake has 32 issues and 5 closed; `editOnGitHub` bumps `updatedAt` so `listItems` and `searchIssues` return it; `crashAfter("createIssue")` creates the issue and then throws.
- [ ] **Steps 2–5:** fail → implement → pass → commit `test: FakeGitHub and FakeClock`

### Task 11: Real GraphQL client and contract tests

**Files:** Create `src/sync/queries.ts`, `src/sync/graphql.ts`, `scripts/record-fixtures.ts` · Test `test/unit/graphql-parse.test.ts`

**Interfaces:** Produces `class GraphQLGitHub implements GitHubClient` (`new GraphQLGitHub({ token, repo, repoId, projectId, fetch?: typeof fetch })`). Every query selects `rateLimit { cost remaining limit resetAt }` and adds `cost` to `pointsUsed()`. Items scan uses `items(first: 100, query: "updated:>=YYYY-MM-DD")`; search uses `search(type: ISSUE, first: 50, query: "repo:<repo> is:issue updated:>=<iso>")`; details use `nodes(ids:)` in pages of 10. Mutations: `createIssue`, `updateIssue`, `closeIssue` (`stateReason`, `duplicateIssueId`), `reopenIssue`, `addProjectV2ItemById`, `updateProjectV2ItemFieldValue`, `addComment`, `updateIssueComment`, `deleteIssueComment`, `addSubIssue`/`removeSubIssue`, `addBlockedBy`/`removeBlockedBy`, `addRelatesTo`/`removeRelatesTo`, `createProjectV2Field` (TEXT). Labels/assignees/milestone go through `updateIssue` with ids resolved from a cached name→id map.

- [ ] **Step 1: Record fixtures (live, read-only, ≤ 15 points)** — `GH_TOKEN=$(gh auth token) bun scripts/record-fixtures.ts` saves the raw JSON of: project fields, one items page, one search page, details for issues #1, #9, #22, #26, assignable users, rateLimit. Print the points used.
- [ ] **Step 2: Failing tests** parse those fixtures through the client with a stub `fetch` that replays them:

```ts
test("details of #1 parse to an epic with 4 sub-issues and Status In progress", ...);
test("#9 body keeps its CRLF in GhIssue and normalizes in the FieldMap", ...);
test("#26 is CLOSED with stateReason DUPLICATE and duplicateOf the node id of #22", ...);
test("project fields include Status with Backlog, Ready, In progress, In review, Done in board order", ...);
test("each response's rateLimit.cost is added to pointsUsed", ...);
test("items query string for last pull 2026-11-19T00:05Z is updated:>=2026-11-18", ...);   // Review Focus 4
```

- [ ] **Steps 3–5:** implement → pass → commit `feat: GraphQL GitHub client`

### Task 12: Scope guard

**Files:** Create `src/sync/scope.ts` · Test `test/unit/scope.test.ts`

**Interfaces:** Produces `class ScopedGitHub implements GitHubClient` wrapping any client with `{ repo, repoId, projectId }` and `knownIssue(nodeId): boolean` (from the store). Throws `ScopeError` on: a config whose repo/project differ from the constructor's; a mutation on an issue node not known to the store as this repo's; `issueDetails` results from another repo (dropped, logged). `loadHubConfig` refuses to start when `hub.json`'s repo/project are missing.

- [ ] **Step 1: Failing tests**: mutation on an unknown issue node → `ScopeError`; details returning an issue with `repo: "syncroPro/syncropro-one"` → dropped; a link to an issue outside the repo → `ScopeError`.
- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: refuse anything outside the sandbox`

### Task 13: The sync cycle

**Files:** Create `src/sync/cycle.ts` · Test `test/integration/cycle.test.ts`

**Interfaces:**
- Consumes: Store, GitHubClient, diff, links, coalesce, markers, guard, EventHub, clock
- Produces `runCycle(deps: { store; gh: GitHubClient; events: EventHub; clock; hubLogin: string }, opts: { force?: boolean; dryRun?: boolean }): Promise<CycleReport>`; `CycleReport = { startedAt; finishedAt; pulled: number; pushed: number; held: number; failed: number; conflicts: number; points: number; paused?: "budget" | "unreachable"; planned?: string[] }`

Order (spec "Sync loop"): budget → items scan (`updated:>=` day before last pull) → search (last pull − 10 min) → details of the union → three-way diff + link merge → push (creates first: find marker via `recentIssues(50)` authored by `hubLogin`, else create with marker → add to Project → set fields; then coalesced fields, links, comments with marker dedupe, closes through the guard) one mutation at a time with `clock.sleep(1000)` between → settle base per acknowledged field → broadcast. One conflict comment per issue per cycle.

- [ ] **Step 1: Failing tests** (each against a freshly seeded FakeGitHub + `:memory:` store after `init`):

```ts
test("convergence: two cycles in a row with no outside changes push nothing", ...);               // fake.mutations.length === 0
test("a hub edit is pending, then synced after the cycle pushes it", ...);
test("five hub edits to one field in a cycle send one mutation", ...);
test("same field edited on both sides: hub value wins and exactly one 'Overwritten by hub' comment holds GitHub's value", ...);
test("a field changed only on GitHub flows into the hub and is broadcast", ...);
test("a hub-born issue becomes exactly one GitHub issue even if the hub dies right after createIssue", ...);  // crashAfter, new cycle
test("a hub comment is posted once with '**@tiago via hub:**' and its marker, even when retried", ...);
test("a person's comment containing a hub marker is not treated as the hub's post", ...);        // Review Focus 5
test("GitHub unreachable: cycle reports paused, hub keeps accepting edits, queue drains in order on recovery", ...);
test("budget under 10%: cycle pauses and sends nothing", ...);
test("21 closes in one cycle are held until runCycle({ force: true })", ...);
test("mutations are at least 1000 ms apart", ...);                                                // clock.sleeps
test("a permanent push error marks the change failed with its reason and is not retried", ...);  // Review Focus 3
test("a transient push error stays pending and retries next cycle", ...);
test("closing on GitHub does not change Status", ...);
test("search window overlaps the last pull by 10 minutes", ...);                                 // Review Focus 4
test("an incremental cycle with 3 changed issues costs at most 5 points", ...);
test("dryRun lists planned pushes and sends nothing", ...);
test("links changed on both sides end as the union minus each side's removals", ...);
test("editing a hub comment updates the GitHub comment; deleting it deletes the GitHub comment", ...);
test("each pushed or pulled change writes one JSON log line", ...);
```

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: sync cycle`

### Task 14: First import

**Files:** Create `src/sync/init.ts` · Test `test/integration/init.test.ts`

**Interfaces:** Produces `initHub(deps: { store; gh }): Promise<{ issues: number; comments: number; links: number; createdFields: string[] }>`. Reads every item page, details in pages of 10, comments past 100 via `moreComments`; stores everything as base; creates `Worker` and `Created by` TEXT fields only if missing; saves field options and assignable users.

- [ ] **Step 1: Failing tests**

```ts
test("init imports every item and the issue, comment and link counts match GitHub", ...);  // 32 / 14 / 27
test("init sends no write except creating the two missing text fields", ...);               // mutations ops ⊆ {createTextField}, length 2
test("a second init creates no fields", ...);
test("an issue with 130 comments imports all 130", ...);
```

- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: first import`

### Task 15: Nightly reconcile

**Files:** Create `src/sync/reconcile.ts` · Test `test/integration/reconcile.test.ts`

**Interfaces:** Produces `reconcile(deps, opts: { force?: boolean }): Promise<{ gone: string[]; held: boolean }>`. Full read; issues deleted, transferred out or removed from the Project leave the board view, stay in `history`, and their queued changes fail with that reason; re-adding brings them back. More than 20 gone → nothing applied until `force`.

- [ ] **Step 1: Failing tests**: deleted issue leaves the board and its pending change fails with reason `deleted on GitHub`; removed-from-Project then re-added comes back with its history; 21 gone → held.
- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: nightly reconcile`

### Task 16: Hub process

**Files:** Modify `src/hub/server.ts`; Create `src/shared/config.ts`, `src/hub/main.ts`, `bin/herdr-gh-sync` (shim) · Test `test/integration/server.test.ts`, `test/unit/config.test.ts`

**Interfaces:** `herdr-gh-sync init | serve | user add <name> --role <role> | sync run [--dry-run] [--force]`. `serve` runs a cycle every `intervalMs` (default 300000) plus `reconcile` once a day at 03:00 local, never two at once; `POST /sync/run` triggers one now. `loadClientConfig()`, `saveClientConfig(patch)` (mode 600), `loadHubConfig()`.

- [ ] **Step 1: Failing tests**: loop with FakeClock runs exactly one cycle per interval and never overlaps; the nightly run copies the store to `backups/hub-YYYY-MM-DD.sqlite` and keeps the last 7; `POST /sync/run` while a cycle runs returns 409 `cycle running`; paused state shows `GitHub sync paused since <time>, <n> changes waiting` in `GET /sync`; `saveClientConfig` writes mode 600; `user add` prints a token once.
- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: hub process and config`

### Task 17: hgs CLI

**Files:** Create `src/cli/client.ts`, `src/cli/commands.ts`, `src/cli/main.ts`, `bin/hgs` (shim) · Test `test/integration/hgs.test.ts` (spawns `bun bin/hgs` against a real test server)

**Interfaces:** Commands: `login <url> <token>`, `config get|set <key> <value>`, `list [--status --assignee --label --worker --q]`, `show <id>`, `new --title [--body --status …]`, `edit <id> [--title --body --status --priority --size --estimate --label+ --label- --assignee+ --assignee-]`, `comment <id> <text>`, `link <id> --blocked-by|--relates-to|--parent|--sub <id> [--remove]`, `start <id> [--agent <name>]` (default `$HGS_AGENT`, else `agent`; also sends `host` = `os.hostname()` and `terminal` = `$HC_TERMINAL_ID` when set, so the pane can show the live Herdr agent), `stop <id>`, `events` (prints events as JSON lines), `sync status`, `sync run [--dry-run] [--force]`, `user add <name> --role <role>`. Every command takes `--json`. Exit codes: 0 ok, 1 error, 2 usage, 3 stale version (prints the current issue).

- [ ] **Step 1: Failing tests**: `hgs list --json` parses as an array of 32 issues; `hgs edit 7 --status Done` then `hgs show 7 --json` shows Done and `sync.state` pending; `hgs start 7 --agent claude-1` with a machine token `mbp` → Worker `mbp/claude-1`, and with `HC_TERMINAL_ID=t11` the claim's terminal is `t11`; `hgs edit` with a stale version exits 3; unknown command exits 2 with usage; `hgs login` writes `config.json` with mode 600.
- [ ] **Steps 2–5:** fail → implement → pass → commit `feat: hgs CLI`

### Task 18: Live acceptance against the sandbox (opt-in)

**Files:** Create `test/live/acceptance.test.ts` · runs only with `HGS_LIVE=1` and `GH_TOKEN`

Asks for the author's go-ahead before the first run. Budget per run ≤ 150 points, ≤ 40 mutations; the test aborts if `rateLimit.remaining` < 1000.

- [ ] **Step 1: Write the tests**: `init` against the sandbox matches 32 issues / 14 comments / 27 links and creates `Worker` + `Created by`; hub edit to #8's Priority reaches GitHub after one `sync run`; an edit made with `gh issue edit 8 --title …` shows in the hub after one cycle; one hub comment shows `via hub` once; second cycle pushes nothing; the cycle's measured cost is ≤ 5 points; `--dry-run` against the sandbox sends nothing. Each test restores what it changed.
- [ ] **Step 2: Run once with permission** — `HGS_LIVE=1 GH_TOKEN=$(gh auth token) bun test test/live` → PASS; print points used.
- [ ] **Step 3: Commit** `test: live acceptance against the sandbox`

## Acceptance traceability

| Spec acceptance criterion | Test |
| --- | --- |
| `init` imports every item; counts match; no write | `init.test.ts` (first two) · live |
| Refuses any other repo or Project | `scope.test.ts` |
| Change in one pane shows in a second within 2 s, on GitHub within one cycle | `events.test.ts` · `cycle.test.ts` "hub edit is pending, then synced" |
| Sync state + age; Pending → Synced | `store.test.ts` syncState · `cycle.test.ts` |
| `hgs start` shows in every pane within 2 s | `api.test.ts` start · `events.test.ts` · `hgs.test.ts` |
| GitHub change reaches the hub within one cycle | `cycle.test.ts` "changed only on GitHub" · live |
| Same field both sides: hub wins, one comment | `cycle.test.ts` |
| Five edits → one mutation | `coalesce.test.ts` · `cycle.test.ts` |
| Hub-born issue → exactly one GitHub issue, even if killed | `cycle.test.ts` crashAfter |
| Hub comment posted once with `via hub` | `cycle.test.ts` · live |
| GitHub unreachable: keeps accepting, banner, drains | `cycle.test.ts` · `server.test.ts` |
| Incremental cycle ≤ 5 points | `cycle.test.ts` (fake cost model) · live (measured) |
| > 20 closes held until `--force` | `guard.test.ts` · `cycle.test.ts` · `reconcile.test.ts` |
| No token or stale version refused | `api.test.ts` · `events.test.ts` |
| Unit tests: three-way diff, coalescing, every conflict row, marker dedupe | `diff.test.ts` · `coalesce.test.ts` · `links.test.ts` · `markers.test.ts` · `cycle.test.ts` |

Spec decisions this plan makes where the spec is silent (flag in review): Conflict state shows until the next edit or 24 h; permanent vs transient push errors; `start`/`stop` as their own endpoints with Worker = `<token name>/<agent>`; replay buffer of 1000 events; port 7417; hub config file `hub.json`.

## Deviations

Choices made during implementation where the plan was silent, ambiguous, or in conflict with `docs/project-structure.md`.

1. **Task 1 — `check` script.** `project-structure.md` has `check` = typecheck, test, then `herdr-app check mod`. `mod/` belongs to the pane plan and does not exist yet, so `check` is `bun run typecheck && bun run test`; the pane plan adds the `herdr-app check mod` step.
2. **Task 1 — `bun init` extras** (`index.ts`, `CLAUDE.md`, a stub `README.md`) were deleted; `tsconfig` drops `noUncheckedIndexedAccess` (not required by the structure doc: "strict, noEmit, types: bun").
3. **Task 1 — coordinator addition:** `src/shared/types.ts` exports `EVENT_TYPES` and `HubEvent["type"]` derives from it. Also added `SyncStatus`, `CycleReport`, `GhPr`, `ProjectFieldOption` and `GitHubError` (`errors.ts`, with `permanent` / `rateLimited`) so later tasks share one definition.
4. **Task 4 — `Push.field` is `ChangeKind`** (not `FieldName`), because create/close/link/comment pass through as pushes. `coalesce` takes an optional third argument `onDropped(ids)` so changes that drop out at base can be marked pushed.
5. **Task 5 — conflict comment header.** The Global Constraints quote `Overwritten by hub; GitHub had: ` (trailing space); the Task 5 test expects `Overwritten by hub; GitHub had:` followed by a newline and one line per field. The test wins. Empty values print `(empty)`, lists join with `, `.
6. **Task 6 — destructive pushes** are `close` changes and `state` → `CLOSED`. Issue deletes and Project removals are not things the hub sends; they are found by reconcile, which has its own > 20 guard (Task 15).
7. **Task 7 — store imports pure rules.** The plan says the Store consumes `normalize`; the structure doc's rule table allows `src/store` only `src/shared`. Ruling: the store imports the pure, I/O-free `src/sync/fields.ts`, `links.ts` and `markers.ts` (normalize, link canonical form, marker strip/dedupe). Cost if wrong: move those three files under `src/shared`.
8. **Task 7 — ids.** Issues keep the id they were born with: `"12"` for GitHub issues, `"L-3"` for hub-born ones even after GitHub assigns a number; `getIssue("40")` also finds an issue by GitHub number, so both ids work everywhere.
9. **Task 7 — link storage.** Links are stored once (node ids; `relates_to` canonicalised with `from < to`) and an issue's links are those touching its node. Links can only be set on issues that already have a GitHub node id (a hub-born issue gets links after its first push); otherwise 422.
10. **Task 7 — extra Store methods** the plan didn't list but later tasks need: `deleteLocal`, `findByNode`, `setGitHubIds`, `applyPull`, `syncComments`, `recordConflicts`, `touchMatched`, `baseMap`, `linkBase`/`setLinkBase`/`putLinks`, `markGone`, `failPending`, users (`putUser`/`userByHash`/`revokeUser`), `history`. `markChanges(ids, "pending", error, { nextTryAt })` records a transient failure (stays queued); `"failed"` is permanent. Any change with an error makes the issue's sync state `error` (transient ones too, with `permanent: false`).
11. **Task 7 — Store clock.** `new Store(path, { now })` takes an injected clock for timestamps; the default is the real clock.
12. **Task 8 — API shapes the plan left open.** Bearer token in `Authorization`. `PATCH /issues/:id` body is `{ version, fields }`; `POST /issues` is `{ fields }` (title required); links are `{ kind: "blocked_by" | "relates_to" | "parent" | "sub", target: <issue id> }` on `POST`/`DELETE /issues/:id/links`; `POST /users` is `{ name, role, owner? }` → `{ token }` once. `Created by` is refused in a PATCH (hub-only field). Unknown path → 404, wrong method → 405, unauthenticated → 401 before routing. `GET /events` is in `ROUTES`; the API answers it with 426, the server upgrades it (Task 9).
13. **Task 8 — `FieldOptions`** also carries the board metadata `GET /meta` needs (`fieldDefs`, `labels`, `milestones`, `repo`, `project`); `StoreOptions` (`src/hub/options.ts`) reads them from store meta written by init/pull. Labels and milestones are checked against the repo's lists, like Project options.
14. **Task 8 — coordinator additions:** `ROUTES` is exported and is the dispatch table; every `issue.*`/`comment.*` event's data is `{ issue: HubIssue, by }`.
15. **Task 8 — `EventHub(bufferSize, startSeq)`**: a second argument continues numbering after a restart (persisted by the hub process), and `since(seq)` also answers `snapshot.required` for a seq newer than the hub's last (another hub life). `subscribe(fn)` feeds the WebSocket server.
16. **Task 8 — `stop`** clears Worker and the claim but leaves Status alone (no coupling).
17. **Task 10 — `GitHubClient.repoMeta()`** added (labels, milestones, Project title/number/url), because `GET /meta` needs them and no other call returns them. `src/sync/github.ts` also holds `itemsQuery(lastPull)` and `searchSince(lastPull)` (the exact query strings of Review Focus 4).
18. **Task 10 — seed fixture.** `test/fixtures/github/sandbox-seed.json` was generated from `sandbox/seed.py` + `state.json` (no GitHub call): real node, item, field and comment ids; Project option ids and comment node ids are synthetic. Built-in repo labels are the GitHub defaults. Seed counts: 32 issues, 5 closed, 27 links (18 + 6 + 3), 14 comments.
19. **Task 10 — Fake extras** beyond the plan's list: `commentOnGitHub`, `deleteCommentOnGitHub`, `linkOnGitHub`, `readdToProject`, `setOptions`, `issue(n)`, `allIssues`, `allLinks`, `calls`. `rateLimit` and `viewerLogin` cost 0 points in the fake; `projectFields`, `assignableUsers`, `repoMeta`, `recentIssues`, `moreComments` cost 1. Details page comments with `first: 100` and a cursor.
20. **Task 11 — schema checks before recording.** Two read-only introspection queries (3 points) confirmed the field and input names the plan relies on: `Issue.duplicateOf`, `parent`, `subIssues`, `blockedBy`, `blocking`, `relatesTo`, `stateReason(enableDuplicate:)`, `ProjectV2.items(query:)`, and the inputs of every mutation used. `relatesTo` is reported from both issues, so `relates_to` links are canonicalised (`from < to`).
21. **Task 11 — fixtures.** Recorded with `bun scripts/record-fixtures.ts` (8 queries at cost 1 = 8 points; the script's before/after `remaining` delta came out negative because the hourly window reset mid-run). Files are named by operation (`Details.json`, `Items.json`, …) and the test's stub `fetch` replays by operation name. Comments are read `first: 100` and paged with `moreComments`, the same as the fake.
22. **Task 11 — error model.** Network errors, HTTP 5xx and 401 are transient; HTTP 403/429 and GraphQL `RATE_LIMITED` are transient + `rateLimited`; any other GraphQL error is permanent (unknown id/option/user, invalid value). `rateLimit()` reuses the `rateLimit` block of the last response if it is under 10 minutes old, so a cycle does not pay a point just to read its budget. Mutations add 1 point each (they cannot select `rateLimit`). Changing `issueType` is refused as permanent (user repos have no issue types).
23. **Task 12 — what "the constructor's" scope is.** `src/sync/scope.ts` hard-codes `SANDBOX` (repo, repoId, projectId) as the allowed scope; `new ScopedGitHub(inner, config, known)` throws `ScopeError` when the config differs (an `allowed` option exists for the real server later). `checkScope(config)` is the check `loadHubConfig` uses (Task 16) for a missing or foreign repo/Project. Issue-node mutations and both ends of a link must be issues the store knows; `setProjectField` and comment edits are not node-checked (the item id is always sent with the configured `projectId`, and comment node ids only come from comments on known issues).
24. **Task 13 — cycle details the plan left open.**
    - *What gets details:* items whose Project timestamp differs from the one last seen (new `seen` table; init records them), plus every search hit. Issues that only have hub changes queued are not re-read: their GitHub side is taken to be the base. Search hits that are not on the Project and not in the store are ignored.
    - *Hub-born issues:* the cycle also links a pulled, unknown issue to its `L-<n>` when its body carries that marker **and** its author is the hub login; otherwise it is either imported (on the Project) or ignored. The create push checks `recentIssues(50)` with the same trust rule before `createIssue`, then adds it to the Project, sets labels/assignees/milestone in one `updateIssue`, then each Project field (incl. `Created by`).
    - *Issue-level fields* of one issue (title, body, labels, assignees, milestone) go in one `updateIssue`; Project fields one `setProjectField` each. `state` + `stateReason` fold into one `close` (with reason) or reopen push, which is what the guard counts.
    - *Hub-only fields:* GitHub-side changes to `Worker` / `Created by` are ignored (direction Hub → GH).
    - *Errors:* a transient push failure (network, 5xx, rate limit, a crash after a mutation) stops the rest of that cycle's pushes so the queue drains in order next time; a permanent one fails only its change. A failed budget read or pull pauses the cycle as `unreachable`.
    - *Links:* a pull sets the hub's links to the three-way merge and the link base to GitHub's current set, so the push sends exactly the hub's own additions/removals even if a later cycle doesn't re-read the issue.
    - *Comments:* a pull never overwrites a hub comment that has an edit or delete still queued (the hub wins).
    - *Dry run* pulls into the store (reads only) and returns `planned` (one line per push, plus conflict comments) without sending anything or settling the queue.
    - *Broadcast:* pulled issues get `issue.created` / `issue.updated` / `comment.*` with `by: null`; issues whose pushes finished get one `issue.updated` (their sync state changed). `cycle` events are published by the hub process around `runCycle` (Task 16), carrying the `GET /sync` body.
    - *matchedAt:* after a cycle that reached GitHub, every issue with nothing queued or failed is stamped matched.
25. **Task 14 — init** also stores the hub login (`viewerLogin`), board metadata (`refreshBoardMeta`, shared with the nightly run), each item's timestamp (`seen`), and the pull marks. A second `init` re-imports everything as base (it is a rebuild, not a merge: anything still queued is overwritten by GitHub's values).
26. **Task 15 — reconcile** reuses init's full read and the cycle's pull rules (`pullOne`, exported), so it also catches deleted comments and edits the incremental pull missed. Why an issue left: not returned by details → `deleted on GitHub`; another repo → `transferred out`; no Project item → `removed from the Project`. `HubIssue` gains an optional `gone` (reason) so a pane receiving the `issue.updated` event can drop it from the board; `GET /issues` already leaves gone issues out. Board metadata (options, users, labels) is refreshed by the nightly run too.
27. **Task 16 — config I/O in `src/shared/config.ts`.** The structure doc puts config load/save in `src/shared` but also says `src/shared` does no I/O and only the two `main.ts` read files outside the store. Ruling: `config.ts` does the file reads/writes but takes every path as an argument; `configPaths(env, home)` resolves `HGS_CONFIG` / `HGS_HUB_CONFIG` and is called only from the `main.ts` files. The plan's argument-less `loadClientConfig()` became `loadClientConfig(path)`. `loadHubConfig` refuses missing repo/repoId/projectId; `main.ts` then runs `checkScope` (sandbox only) before opening the store or reading the token. `gh-token` is looked up next to `hub.json`.
28. **Task 16 — scheduling** lives in `src/hub/server.ts` as `SyncLoop` (also the API's `SyncControl`): `tick()` runs the nightly work when due (first tick at or after 03:00 local each day: backup via `VACUUM INTO` to `<dbPath dir>/backups/hub-YYYY-MM-DD.sqlite`, keep 7, then `reconcile`) and then a cycle, under one lock; `runNow` while locked throws `BusyError` → 409 `cycle running`. Every locked run publishes a `cycle` event before and after (data = `GET /sync` body) and a `sync.state` event when the paused state changes. The paused banner's `<time>` is the ISO time without milliseconds. `serve` persists the event seq (`lastSeq`) so numbering continues after a restart, which is what lets a reconnecting pane get `snapshot.required` instead of wrong events. `herdr-gh-sync sync run` runs one cycle in-process (for use while `serve` is not running; with the hub up, use `hgs sync run`).
29. **Task 17 — hgs details.** `edit` fetches the issue for its version unless `--version <n>` is given (that is how a caller asserts the version it saw; a stale one exits 3 and, with `--json`, prints `{ error, current }`). Extra edit flags: `--state open|closed`, `--reason`, `--iteration`, `--start`, `--target`, `--milestone`, `--worker`, and `--label` / `--assignee` (replace the set) besides `+`/`-`. `login` checks the token with `GET /meta` before writing the file. `events` takes `--since <seq>`. `HttpError` and `UsageError` were added to `src/shared/errors.ts` (only `src/cli/main.ts` maps them to exit codes).
30. **Task 18 — live tests written, not run.** `test/live/acceptance.test.ts` is committed; Step 2 (the live run, which writes to the sandbox) waits for the author's go-ahead. The tests run in-process (GraphQLGitHub → ScopedGitHub → `runCycle` on a temp store) rather than through `bin/herdr-gh-sync`, so they can count mutations (a Proxy stops the run past 40) and points (stops past 150). The init test accepts `createdFields` ⊆ {Worker, Created by} so a second run against the same sandbox still passes (the fields exist after the first). The commit was made with Step 3's message before Step 2, as instructed.
31. **Finding — the `via hub` prefix is a real @-mention.** `**@<user> via hub:**` (spec copy) notifies whichever GitHub account has the login `<user>`. With hub users named `tiago` / `jma`, GitHub would ping the strangers who own those logins. Unit and integration tests never reach GitHub; the live test posts as the hub user named after the token's own login (`Tiago-0liveira`). Not changed in the code (it is the spec's exact copy); the author should decide whether hub user names must equal GitHub logins or the prefix should drop the `@`.
