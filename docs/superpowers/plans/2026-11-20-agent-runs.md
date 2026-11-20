# Agent runs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start a sandbox issue with an agent from the pane or `hgs launch`, store the loop step as a hub-only progress property, start Claude reviewers with `hgs review`, and show the progress, Needs-you state and reviews on the pane and in Herdr's Agents sidebar.

**Architecture:** The hub gains an assignee scope and a `progress` column next to `claim`. Neither is a `FieldName`, so the sync never sees them. `hgs` gains `step`, `launch`, `review` and `stop --clean`. The last three drive `git`, `hc` and `herdr-app` through an injected runner, so tests never start a process. The pane computes everything in a new pure `mod/lib/runs.js`, then draws it. A copy of Herdr's `agents` mod (`mod-agents/`, installed as `hgs-agents`) reads a shared key the pane publishes.

**Tech Stack:** TypeScript on Bun (`bun:test`, `bun:sqlite`); the pane and the sidebar copy are plain JS on gpui-kit and the `herdr` module.

**Spec:** `docs/superpowers/specs/2026-11-20-agent-runs-design.md`. The canvas artboards are `#artboard-V2AgentSidebar` and `#artboard-V2AgentRuns` in https://claude.ai/artifact/DPzadWx9ZWaexxdyV2VdLU. Read both before Task 9.

## Global Constraints

- Sandbox only. `src/sync/scope.ts` keeps refusing every other repo and Project. Never write to `syncroPro/syncropro-one`.
- No new GitHub reads or writes. Progress, reviewers and agent state never reach GitHub.
- Unit and integration tests never touch the network or start `git`, `hc` or `herdr-app`. They use the injected runner (Task 6) and fakes.
- Module rules (`docs/project-structure.md`): `mod/lib` and `mod-agents/lib` import nothing; `src/cli` reaches the hub only through the API; only `src/cli/main.ts` and `src/hub/main.ts` read env, files or the real clock.
- Agent names match `^[a-z0-9._-]{1,40}$` (`AGENT_RE` in `src/hub/api.ts`).
- Shared-state writes in the mods never happen during render. Use `afterRender` (`mod/lib/nav.js`): a write during render caused the picker bug.
- Only Herdr's six shipped themes. Colors come from theme tokens: `working` for agent steps, `blocked` for Needs you, `ansi5` stays Sub-issues only.
- Copy, exactly: "Start with agent", "Needs you", "Needs you first", "Show issue progress in Herdr's Agents sidebar", "Stopped at <n>/<total> <Label> · no live agent", "starting…".
- `bun run check` passes before every commit. Each task ends with one commit.

## Review Focus

1. **Re-running `hgs start` in the same terminal** (an agent retries after a crash): it must succeed on an In progress issue and keep the progress. Task 4 test `start re-run from the same host and terminal passes and keeps progress`.
2. **Titles with accents, emoji, punctuation or more than 30 characters**: these become branch and folder names. Task 1 test `slugify keeps a-z 0-9 and dashes`.
3. **`hgs launch` run by an agent sitting inside a lead's worktree**: the new worktree must go under the main checkout, never nested. Task 6 test `launch from inside a worktree uses the main checkout`.
4. **A hub-born issue (`L-3`)**: the claim name, branch and reviewer terminal names must be valid. Task 1 test `claimName lowercases L-3`, and Task 7 test `review names a hub-born issue's terminal review-claude-l-3`.
5. **An issue unassigned while an agent holds it** stays on the board until `hgs stop`, then leaves. Task 3 test `an unassigned claimed issue stays until stop`.

## Decided while planning

These follow the spec's intent but change how one part is built. Task 13 writes them into the spec.

- **Out of scope means hidden, not `gone`.** The store keeps an unassigned issue. `Store.view()` presents it to clients with `gone: "not assigned to <list>"` (the pane already drops `gone` issues), and `listIssues` leaves it out. Pushes keep working, because `isGone` reads only the real column. This replaces the spec §1 note about waiting for pending pushes.
- **The shared key is `herdr-gh-sync.runs`.** It follows the existing `herdr-gh-sync.*` keys; the spec wrote `hgs.runs`.
- **Reviewers are matched by terminal name** (`review-<reviewer>-<id>[-r<round>]`). `hc ls --all --json` carries neither labels nor exit codes, so the pane reads a finished reviewer's exit code once with `hc get`. The labels are still set.
- **Unknown step → 422.** It is a `ValidationError` like every other bad value. "Not Ready" and "start it first" are a new `StateError` → 409.
- **The optional Reviews table column is deferred.** Nothing in the Table adds columns today ("+" has no menu). It was off by default, so nothing visible changes. Review state in the Table shows in the Agent cell's tooltip.
- **There is no reduced-motion check.** Herdr exposes no such setting, so the pulse always runs.
- **"Needs you first" defaults to on**, like the canvas.

---

### Task 1: Agent-run rules (shared, pure)

**Files:**
- Create: `src/shared/agent-runs.ts`
- Modify: `src/shared/types.ts` (add `Step`, `Progress`, and `HubIssue.progress`)
- Test: `test/unit/agent-runs.test.ts`

**Interfaces:**
- Produces, in `types.ts`:
  - `interface Step { id: string; label: string }`
  - `interface Progress { step: string; label: string; index: number; total: number; round: number; at: string; by: string }`
  - `HubIssue.progress: Progress | null`
- Produces, in `agent-runs.ts`:
  - `DEFAULT_STEPS: Step[]`
  - `nextProgress(steps: Step[], prev: Progress | null, step: string, o: { round?: number; at: string; by: string }): Progress`
  - `slugify(title: string, max?: number): string`
  - `fill(template: string, vars: Record<string, string>): string`
  - `claimName(template: string, id: string): string`
  - `reviewTerminalName(reviewer: string, id: string, round: number): string`
  - `branchName(issue: { id: string; number: number | null; fields: { title?: unknown } }): string`
  - `interface LaunchConfig { program?: string; argv?: string[]; name?: string; prompt?: string; base?: string }`
  - `interface Reviewer { name: string; argv: string[] }`
  - `DEFAULT_CLAIM_NAME`, `DEFAULT_START_PROMPT`, `DEFAULT_REVIEW_PROMPT`, `DEFAULT_REVIEWERS`, `DEFAULT_BASE = "origin/HEAD"`

- [ ] **Step 1: Write the failing tests**

```ts
import { test, expect } from "bun:test";
import { DEFAULT_STEPS, nextProgress, slugify, fill, claimName, reviewTerminalName, branchName, DEFAULT_START_PROMPT } from "../../src/shared/agent-runs.ts";
import { ValidationError } from "../../src/shared/errors.ts";
const at = "2026-11-20T10:00:00.000Z", by = "tiago/lead-24";

test("DEFAULT_STEPS are the 11 factory-lead steps in order", () => {
  expect(DEFAULT_STEPS.map((s) => s.id)).toEqual(["intake", "design", "plan", "tree", "assign", "implement", "pr", "verify", "review", "merge", "close"]);
  expect(DEFAULT_STEPS.map((s) => s.label)).toEqual(["Intake", "Design", "Plan", "Issue tree", "Assign", "Implement", "PR", "Verify", "Review", "Merge queue", "Close"]);
});
test("nextProgress gives index, total, label and round 1 for a new step", () => {
  expect(nextProgress(DEFAULT_STEPS, null, "verify", { at, by })).toEqual({ step: "verify", label: "Verify", index: 8, total: 11, round: 1, at, by });
});
test("repeating the current step adds a round; a new step resets it", () => {
  const v1 = nextProgress(DEFAULT_STEPS, null, "verify", { at, by });
  const v2 = nextProgress(DEFAULT_STEPS, v1, "verify", { at, by });
  expect(v2.round).toBe(2);
  expect(nextProgress(DEFAULT_STEPS, v2, "review", { at, by }).round).toBe(1);
  expect(nextProgress(DEFAULT_STEPS, v2, "verify", { round: 5, at, by }).round).toBe(5);
});
test("an unknown step throws ValidationError listing the valid ids", () => {
  try { nextProgress(DEFAULT_STEPS, null, "deploy", { at, by }); throw new Error("no throw"); }
  catch (e) { expect(e).toBeInstanceOf(ValidationError); expect((e as ValidationError).details.allowed).toEqual(DEFAULT_STEPS.map((s) => s.id)); }
});
test("a round below 1 or not an integer throws ValidationError", () => {
  expect(() => nextProgress(DEFAULT_STEPS, null, "verify", { round: 0, at, by })).toThrow(ValidationError);
  expect(() => nextProgress(DEFAULT_STEPS, null, "verify", { round: 1.5, at, by })).toThrow(ValidationError);
});
test("slugify keeps a-z 0-9 and dashes", () => {
  expect(slugify("Add slugify(text)")).toBe("add-slugify-text");
  expect(slugify("Café — naïve 🚀 title")).toBe("cafe-naive-title");
  expect(slugify("wordCount counts a CRLF line break as an extra word")).toBe("wordcount-counts-a-crlf-line");
  expect(slugify("!!!")).toBe("issue");
});
test("fill replaces known placeholders and leaves unknown ones", () => {
  expect(fill("#{n} {title} {nope}", { n: "24", title: "T" })).toBe("#24 T {nope}");
});
test("claimName lowercases L-3 and refuses names outside the agent pattern", () => {
  expect(claimName("lead-{n}", "24")).toBe("lead-24");
  expect(claimName("lead-{n}", "L-3")).toBe("lead-l-3");
  expect(() => claimName("Lead {n}!", "24")).toThrow(ValidationError);
});
test("reviewTerminalName adds -r<round> from round 2", () => {
  expect(reviewTerminalName("Claude", "31", 1)).toBe("review-claude-31");
  expect(reviewTerminalName("Claude", "31", 2)).toBe("review-claude-31-r2");
  expect(reviewTerminalName("Claude", "L-3", 1)).toBe("review-claude-l-3");
});
test("branchName is <number>-<slug>, or the lowercased local id", () => {
  expect(branchName({ id: "24", number: 24, fields: { title: "Add slugify(text)" } })).toBe("24-add-slugify-text");
  expect(branchName({ id: "L-3", number: null, fields: { title: "New thing" } })).toBe("l-3-new-thing");
});
test("the default start prompt names hgs start, step, review and stop --clean", () => {
  for (const s of ["hgs start {n} --agent {name}", "hgs step {n}", "hgs review {n} --pr", "hgs stop {n} --clean", "factory-lead"]) expect(DEFAULT_START_PROMPT).toContain(s);
});
```

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/unit/agent-runs.test.ts`
Expected: FAIL (the module isn't found).

- [ ] **Step 3: Implement `src/shared/agent-runs.ts` and the types**

- **`slugify`:** NFKD-normalize, drop combining marks, lowercase, turn each run of anything outside `[a-z0-9]` into `-`, trim the dashes, cut at `max` (30), then trim a trailing dash. Empty → `"issue"`.
- **`claimName`:** `fill(template, { n: id.toLowerCase() })`. If the result fails `^[a-z0-9._-]{1,40}$`, throw `ValidationError("claim name … must match ^[a-z0-9._-]{1,40}$", { field: "name" })`.
- **The two prompts are fixed copy.** `DEFAULT_START_PROMPT` is the spec's §6 text, exactly. `DEFAULT_REVIEW_PROMPT` is:

```
Review PR {pr} for issue #{n} "{title}" ({url}). Check it against the issue's acceptance criteria and the design doc it links. Report each finding with file and line, most severe first; say "no findings" if there are none. Do not change any file.
```

`DEFAULT_REVIEWERS = [{ name: "Claude", argv: ["claude", "-p", "{prompt}"] }]`; `DEFAULT_CLAIM_NAME = "lead-{n}"`.

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun test test/unit/agent-runs.test.ts && bun run typecheck`
Expected: PASS. The typecheck fails wherever a `HubIssue` literal lacks `progress`; add `progress: null` to those fixtures (`test/mod/fixtures.js` takes plain objects and needs no change).

- [ ] **Step 5: Commit**

```bash
git add src/shared/agent-runs.ts src/shared/types.ts test/unit/agent-runs.test.ts
git commit -m "feat(shared): agent-run rules: steps, progress, slugs, names, default prompts"
```

---

### Task 2: Store: the progress column and assignee scope

**Files:**
- Modify: `src/store/schema.ts` (bump `SCHEMA_VERSION` to 2, add `progress TEXT` to the issues DDL, and an `ALTER TABLE` for an old store)
- Modify: `src/store/store.ts`
- Test: `test/unit/store-runs.test.ts`

**Interfaces:**
- Consumes: `Progress`, `Step`, `DEFAULT_STEPS` (Task 1).
- Produces, on `Store`:
  - `setProgress(id: IssueId, p: Progress | null, user: string): HubIssue`: bumps the version and writes history field `"progress"` (old and new as JSON).
  - `steps(): Step[]`: meta `"steps"` (a JSON array), else `DEFAULT_STEPS`.
  - `scope(): string[] | null`: meta `"assignees"` (a JSON array), else `null`.
  - `inScope(assignees: string[]): boolean`: true when the scope is null or the lists overlap.
  - `visible(i: HubIssue): boolean`: `inScope(assignees) || i.claim != null`.
  - `view(i: HubIssue): HubIssue`: when `!visible(i) && !i.gone`, returns `{ ...i, gone: "not assigned to " + scope.join(", ") }`; otherwise `i` unchanged.
  - `build()` fills `progress`, and `listIssues()` leaves out issues that aren't `visible`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/unit/store-runs.test.ts
import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { DEFAULT_STEPS, nextProgress } from "../../src/shared/agent-runs.ts";
import { ghIssue } from "../fakes/factory.ts";
const mk = () => { const s = new Store(":memory:", { now: () => new Date("2026-11-20T10:00:00Z") }); s.upsertFromGitHub(ghIssue(24, { assignees: ["Tiago-0liveira"] }), { asBase: true }); s.upsertFromGitHub(ghIssue(25, { assignees: ["jma"] }), { asBase: true }); return s; };
const P = nextProgress(DEFAULT_STEPS, null, "implement", { at: "2026-11-20T10:00:00.000Z", by: "tiago/lead-24" });

test("setProgress stores progress, bumps the version and writes history", () => {
  const s = mk(); const v = s.getIssue("24")!.version;
  const i = s.setProgress("24", P, "mbp");
  expect(i.progress).toEqual(P); expect(i.version).toBe(v + 1);
  expect(s.history("24").at(-1)).toMatchObject({ field: "progress", user: "mbp", source: "hub" });
});
test("progress never enters the push queue", () => { const s = mk(); s.setProgress("24", P, "mbp"); expect(s.queueLength()).toBe(0); });
test("steps() reads meta steps, else the defaults", () => {
  const s = mk(); expect(s.steps()).toEqual(DEFAULT_STEPS);
  s.meta.set("steps", JSON.stringify([{ id: "a", label: "A" }])); expect(s.steps()).toEqual([{ id: "a", label: "A" }]);
});
test("with no scope every issue is listed; with a scope only assigned ones", () => {
  const s = mk(); expect(s.listIssues().map((i) => i.id)).toEqual(["24", "25"]);
  s.meta.set("assignees", JSON.stringify(["Tiago-0liveira"])); expect(s.listIssues().map((i) => i.id)).toEqual(["24"]);
});
test("view marks an out-of-scope issue gone, and a claimed one stays visible", () => {
  const s = mk(); s.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  expect(s.view(s.getIssue("25")!).gone).toBe("not assigned to Tiago-0liveira");
  s.claim("25", { worker: "jma/lead-25", owner: "jma", since: "2026-11-20T10:00:00.000Z", host: null, terminal: null });
  expect(s.view(s.getIssue("25")!).gone).toBeUndefined();
  expect(s.isGone("25")).toBeNull(); // the real column is untouched
});
test("a version-1 store gains the progress column on open", () => {
  const p = join(mkdtempSync(join(tmpdir(), "hgs-v1-")), "hub.sqlite");
  const db = new Database(p); db.exec("CREATE TABLE schema_version (version INTEGER NOT NULL); INSERT INTO schema_version VALUES (1); CREATE TABLE issues (id TEXT PRIMARY KEY, node_id TEXT UNIQUE, number INTEGER UNIQUE, repo TEXT, version INTEGER NOT NULL DEFAULT 1, author TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, status_changed_at TEXT, matched_at TEXT, claim TEXT, prs TEXT NOT NULL DEFAULT '[]', gone TEXT, gh_updated_at TEXT);"); db.close();
  const s = new Store(p);
  expect((s.db.query("PRAGMA table_info(issues)").all() as { name: string }[]).some((c) => c.name === "progress")).toBe(true);
  expect((s.db.query("SELECT version FROM schema_version").get() as { version: number }).version).toBe(2);
});
```

If `history(id)` or `queueLength()` has another name in `store.ts`, use the existing one. Don't add an accessor only for the test.

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/unit/store-runs.test.ts`
Expected: FAIL (`setProgress` is not a function).

- [ ] **Step 3: Implement**

- **Migration:** after the DDL, `migrate` reads `PRAGMA table_info(issues)`. When `progress` is missing it runs `ALTER TABLE issues ADD COLUMN progress TEXT`, then sets `schema_version` to 2.
- **Shape:** `IssueRow` gains `progress: string | null`. `build()` parses it into `progress`, which is `null` when the column is empty.

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun test test/unit && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/store test/unit/store-runs.test.ts
git commit -m "feat(store): hub-only progress column and assignee scope"
```

---

### Task 3: Scope in the hub config, the sync and the events

**Files:**
- Modify: `src/shared/config.ts` (add `HubConfig.assignees` and `HubConfig.steps`, validated)
- Modify: `src/hub/main.ts` (`openStore` writes meta `"assignees"` and `"steps"`)
- Modify: `src/sync/cycle.ts`:
  - `pullOne` skips a new out-of-scope issue;
  - the `publish` closure sends `store.view(issue)`.
- Modify: `src/sync/init.ts` (skip out-of-scope snapshots; `issues` counts only the imported ones)
- Modify: `src/sync/reconcile.ts` (`publish` sends `store.view(issue)`)
- Modify: `src/hub/api.ts`:
  - `publishIssue` and `GET /issues/:id` use `store.view`;
  - `POST /issues` defaults `assignees` to `[me.owner]` when a scope is set;
  - `/meta` adds `steps`.
- Test: `test/integration/scope.test.ts`, `test/unit/config.test.ts`

**Interfaces:**
- Consumes: `Store.inScope`, `view`, `scope` and `steps` (Task 2).
- Produces:
  - `HubConfig { …; assignees: string[] | null; steps: Step[] | null }`;
  - `GET /meta` → `{ …, steps: Step[] }`.

- [ ] **Step 1: Write the failing tests**

```ts
// test/integration/scope.test.ts (setupCycle from cycle-helpers.ts; makeHub from helpers.ts)
test("a pull skips a new issue assigned to someone else", async () => {
  const c = await setupCycle(); c.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const gi = c.fake.createOnGitHub("Tiago-0liveira", "Theirs", ""); c.fake.editOnGitHub(gi.number, { assignees: ["jma"] });
  await c.run();
  expect(c.store.getIssue(String(gi.number))).toBeNull();
});
test("a pull takes a new issue assigned to a scope login", async () => {
  const c = await setupCycle(); c.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const gi = c.fake.createOnGitHub("Tiago-0liveira", "Mine", ""); c.fake.editOnGitHub(gi.number, { assignees: ["Tiago-0liveira"] });
  await c.run();
  expect(c.store.getIssue(String(gi.number))?.fields.title).toBe("Mine");
});
test("unassigning on GitHub publishes the issue as gone within one cycle, and reassigning brings it back", async () => {
  const c = await setupCycle(); c.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const n = c.fake.allIssues()[0]!.number; c.fake.editOnGitHub(n, { assignees: ["Tiago-0liveira"] }); await c.run();
  c.fake.editOnGitHub(n, { assignees: [] }); await c.run();
  expect((c.got.filter((e) => e.type === "issue.updated").at(-1)!.data as any).issue.gone).toBe("not assigned to Tiago-0liveira");
  expect(c.store.listIssues().some((i) => i.number === n)).toBe(false);
  c.fake.editOnGitHub(n, { assignees: ["Tiago-0liveira"] }); await c.run();
  expect(c.store.listIssues().some((i) => i.number === n)).toBe(true);
});
test("an unassigned claimed issue stays until stop", async () => {
  const h = makeHub(); h.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  await h.call("PATCH", "/issues/12", h.tokens.admin, { version: h.store.getIssue("12")!.version, fields: { assignees: ["Tiago-0liveira"] } });
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12" });
  await h.call("PATCH", "/issues/12", h.tokens.admin, { version: h.store.getIssue("12")!.version, fields: { assignees: [] } });
  expect((await h.call("GET", "/issues", h.tokens.read)).body.map((i: any) => i.id)).toContain("12");
  await h.call("POST", "/issues/12/stop", h.tokens.mbp, {});
  expect((await h.call("GET", "/issues", h.tokens.read)).body.map((i: any) => i.id)).not.toContain("12");
});
test("POST /issues gives a hub-born issue its creator as assignee when a scope is set", async () => {
  const h = makeHub(); h.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const me = h.auth.issue("Tiago-0liveira", "write"); // a person's hub name is their GitHub login
  const r = await h.call("POST", "/issues", me, { fields: { title: "Local" } });
  expect(r.body.fields.assignees).toEqual(["Tiago-0liveira"]);
  expect((await h.call("POST", "/issues", h.tokens.write, { fields: { title: "Other" } })).body.fields.assignees ?? []).toEqual([]); // jma isn't assignable: left empty
});
test("GET /meta lists the steps", async () => {
  const h = makeHub(); expect((await h.call("GET", "/meta", h.tokens.read)).body.steps.map((s: any) => s.id)).toContain("verify");
});
// test/unit/config.test.ts
test("loadHubConfig reads assignees and steps and refuses malformed ones", () => { /* write hub.json files to a temp dir:
  { assignees: ["Tiago-0liveira"] } → cfg.assignees equals ["Tiago-0liveira"];
  no key → cfg.assignees is null and cfg.steps is null;
  { assignees: "x" } and { steps: [{ id: "Bad Id", label: "x" }] } → throw ValidationError */ });
```

The scope uses GitHub logins, while the hub user `tiago` is the mbp token's owner. In the stop test, the PATCH to `assignees: ["Tiago-0liveira"]` needs that login to be assignable. `makeHub` already sets `assignable` to `["Tiago-0liveira"]`.

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/integration/scope.test.ts test/unit/config.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- **Validation:** step ids must match `^[a-z][a-z0-9-]{0,20}$`, labels must be non-empty strings, and `assignees` must be a list of strings.
- **`pullOne`:** after `if (!s.itemId) return null;` add `if (!store.inScope(s.assignees)) return null;`.
- **`POST /issues` default:** only when the scope is set, no `assignees` were given, and `me.owner` is assignable.
- **`init`:** inside the transaction, `continue` past out-of-scope snapshots.

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun run test`
Expected: PASS, including every existing cycle, init, reconcile and api test (no scope means no change).

- [ ] **Step 5: Commit**

```bash
git add src test/integration/scope.test.ts test/unit/config.test.ts
git commit -m "feat(hub): mirror only issues assigned to the hub.json assignees"
```

---

### Task 4: API: Start needs Ready, and POST /issues/:id/step

**Files:**
- Modify: `src/shared/errors.ts` (add `StateError`, with `details`)
- Modify: `src/hub/api.ts` (add `toResponse` StateError → 409 `{ error, ...details }`, the start rule, and the step route)
- Test: `test/integration/runs-api.test.ts`

**Interfaces:**
- Consumes: `nextProgress` (Task 1), and `Store.setProgress` and `steps` (Task 2).
- Produces:
  - `POST /issues/:id/start {agent, host?, terminal?, force?}`: 409 `{ error, status }` unless Ready, the same claim re-run, or `force` from an admin. A fresh start sets progress to `intake` (round 1, `by` the worker); a re-run keeps the progress.
  - `POST /issues/:id/step {step, round?}` (role write) → the issue. 409 `{ error }` with no claim; 422 `{ error, field: "step", allowed }` for an unknown step.

- [ ] **Step 1: Write the failing tests** (with `makeHub()`; #7 is Backlog, #12 and #13 are Ready)

```ts
test("start refuses an issue that isn't Ready with 409 and its status", async () => {
  const h = makeHub(); const r = await h.call("POST", "/issues/7/start", h.tokens.mbp, { agent: "lead-7" });
  expect(r.status).toBe(409); expect(r.body.status).toBe("Backlog");
});
test("start on a Ready issue sets progress to 1/11 Intake", async () => {
  const h = makeHub(); const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect(r.body.progress).toMatchObject({ step: "intake", index: 1, total: 11, round: 1, by: "mbp/lead-12" });
});
test("start re-run from the same host and terminal passes and keeps progress", async () => {
  const h = makeHub(); await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "design" });
  const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect(r.status).toBe(200); expect(r.body.progress.step).toBe("design");
});
test("a second lead in another terminal is refused even with the same claim name", async () => {
  const h = makeHub(); await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect((await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t99" })).status).toBe(409);
});
test("force starts a non-Ready issue for an admin only", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues/7/start", h.tokens.write, { agent: "x", force: true })).status).toBe(409);
  expect((await h.call("POST", "/issues/7/start", h.tokens.admin, { agent: "x", force: true })).status).toBe(200);
});
test("step on a claimed issue sets 8/11 Verify and publishes issue.updated", async () => {
  const h = makeHub(); const got: any[] = []; h.events.subscribe((e) => got.push(e));
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12" });
  const r = await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "verify" });
  expect(r.body.progress).toMatchObject({ step: "verify", label: "Verify", index: 8, total: 11, round: 1 });
  expect(got.at(-1).type).toBe("issue.updated");
  expect((await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "verify" })).body.progress.round).toBe(2);
});
test("step refuses an unclaimed issue with 409 and an unknown step with 422 and the list", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues/13/step", h.tokens.mbp, { step: "verify" })).status).toBe(409);
  await h.call("POST", "/issues/13/start", h.tokens.mbp, { agent: "lead-13" });
  const r = await h.call("POST", "/issues/13/step", h.tokens.mbp, { step: "deploy" });
  expect(r.status).toBe(422); expect(r.body.allowed).toContain("verify");
});
test("step works on a closed issue", async () => { /* start #12, PATCH state CLOSED, then step close → 200, progress.index 11 */ });
test("a cycle after hgs step pushes nothing for it", async () => { /* setupCycle: claim plus setProgress on an issue, c.run() → c.fake.mutations is empty */ });
```

Existing tests start #12 (Ready) and keep passing. `test/integration/hgs.test.ts` starts #7 and #8: give those two Status Ready in that file's setup, or pass `--force` with the admin token. Keep each test's intent.

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/integration/runs-api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

"The same claim" means `cur.claim.worker === worker && cur.claim.host === host && cur.claim.terminal === terminal`. The step handler passes `by: cur.claim.worker`.

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun run test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "feat(hub): start needs Ready; POST /issues/:id/step sets the hub-only progress"
```

---

### Task 5: hgs: step, start --force, and the start settings in config.json

**Files:**
- Modify: `src/cli/client.ts` (add `step(id, step, round?)`, and `force` on `start`)
- Modify: `src/cli/commands.ts`:
  - add `step` and `config unset`;
  - `config get|set` takes the new keys;
  - update `USAGE`.
- Modify: `src/shared/config.ts`:
  - `ClientConfig` gains `launch?: LaunchConfig; reviewers?: Reviewer[]; reviewPrompt?: string`;
  - `loadClientConfig` parses them, ignoring malformed values.
- Test: `test/integration/hgs.test.ts`, `test/unit/config.test.ts`

**Interfaces:**
- Produces:
  - `hgs step <id> <step> [--round n] [--json]`: prints `#24 → 8/11 Verify · round 2`, without the round part when it is 1.
  - `hgs config get|set|unset <key> [value]`. Keys: `hubUrl`, `token`, `launch.program`, `launch.argv` (a JSON array), `launch.name`, `launch.prompt`, `launch.base`, `reviewPrompt`. `get` prints the effective value, so an unset `launch.name`, `launch.prompt`, `launch.base` or `reviewPrompt` prints its default. `unset` removes the key.
  - `HubClient.step(id: string, step: string, round?: number): Promise<HubIssue>`
  - `HubClient.start(id, agent, host, terminal, force = false)`

- [ ] **Step 1: Write the failing tests**

```ts
// beforeAll: put #9 in Ready (store.editIssue) so the mbp token can start it
test("hgs step 9 verify prints the step and --json returns the issue", async () => {
  await hgs(["start", "9", "--agent", "lead-9"], { token: tokens.mbp, env: { HC_TERMINAL_ID: "t12" } });
  const r = await hgs(["step", "9", "verify"], { token: tokens.mbp });
  expect(r.code).toBe(0); expect(r.out.trim()).toBe("#9 → 8/11 Verify");
  expect(JSON.parse((await hgs(["step", "9", "verify", "--json"], { token: tokens.mbp })).out).progress.round).toBe(2);
});
test("hgs step with an unknown step exits 1 and lists the steps", async () => {
  const r = await hgs(["step", "9", "deploy"], { token: tokens.mbp }); expect(r.code).toBe(1); expect(r.err).toContain("allowed: intake, design");
});
test("hgs config set/get/unset launch.prompt; get falls back to the default", async () => {
  const cfg = cfgFor(tokens.tiago!);
  await hgs(["config", "set", "launch.prompt", "Hi {n}"], { config: cfg });
  expect((await hgs(["config", "get", "launch.prompt"], { config: cfg })).out.trim()).toBe("Hi {n}");
  await hgs(["config", "unset", "launch.prompt"], { config: cfg });
  expect((await hgs(["config", "get", "launch.prompt"], { config: cfg })).out).toContain("factory-lead");
  await hgs(["config", "set", "launch.argv", '["claude"]'], { config: cfg });
  expect(JSON.parse(readFileSync(cfg, "utf8")).launch.argv).toEqual(["claude"]);
});
test("hgs config set launch.argv refuses anything but a JSON list of strings", async () => { /* '"claude"' → exit 2 */ });
// config.test.ts
test("loadClientConfig keeps launch, reviewers and reviewPrompt and drops malformed ones", () => { /* argv not a list → launch.argv undefined */ });
```

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/integration/hgs.test.ts test/unit/config.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`config set launch.<k>` loads the file, merges `launch: { ...cur.launch, [k]: v }` and saves. `unset` saves the merged object without the key. Bad usage throws `UsageError` (exit 2).

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun run test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cli src/shared/config.ts test
git commit -m "feat(hgs): step, start --force, start settings in config.json"
```

---

### Task 6: hgs launch

**Files:**
- Create: `src/cli/launch.ts` (`launch()`, `issueUrl()`, and the `Runner` type)
- Modify: `src/cli/commands.ts`:
  - `Ctx` gains `run: Runner`, and `env.cwd: string`;
  - add a `launch` command;
  - `BOOLS` gains `--focus` and `--clean`.
- Modify: `src/cli/main.ts` (a real `Runner` on `Bun.spawn` that captures stdout and stderr; `env.cwd = process.cwd()`)
- Test: `test/unit/launch.test.ts`

**Interfaces:**
- Produces:
  - `type Runner = (cmd: string, args: string[], opts?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>`
  - `issueUrl(repo: string, i: HubIssue): string` → `https://github.com/<repo>/issues/<n>`, or `"not on GitHub yet"`
  - `launch(o: { issue: HubIssue; repo: string; cfg: LaunchConfig; cwd: string; terminal: string | null; focus: boolean; run: Runner }): Promise<{ tab: string; worktree: string; branch: string; reused: boolean }>`
  - `hgs launch <id> [--focus] [--cwd <path>] [--json]`

- [ ] **Step 1: Write the failing tests**

Use a fake runner that records `[cmd, ...args]` and answers from a table keyed by `"cmd arg1 arg2"` prefixes.

```ts
const M = "/r/sandbox"; // main checkout
const issue = { id: "24", number: 24, version: 3, fields: { title: "Add slugify(text)", Status: "Ready" }, claim: null, progress: null } as any;
const cfg = { program: "claude", argv: ["claude"] };
function fake(over: Record<string, { code?: number; stdout?: string; stderr?: string }> = {}) {
  const calls: string[][] = [];
  const answers: Record<string, { code?: number; stdout?: string; stderr?: string }> = {
    "git -C /r/sandbox/worktrees/7-x rev-parse --path-format=absolute --git-common-dir": { stdout: `${M}/.git\n` },
    "git -C /r/sandbox rev-parse --path-format=absolute --git-common-dir": { stdout: `${M}/.git\n` },
    "git -C /r/sandbox check-ignore -q worktrees/": { code: 0 },
    "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\nHEAD abc\nbranch refs/heads/main\n` },
    "git -C /r/sandbox fetch origin": { code: 0 },
    "git -C /r/sandbox rev-parse --verify --quiet refs/heads/24-add-slugify-text": { code: 1 },
    "hc get t11": { stdout: JSON.stringify({ labels: { "herdr.space": "s3", "herdr.tab": "b1" } }) },
    "herdr-app do": { stdout: '{"tab":"b9"}' }, ...over };
  const run = async (cmd: string, args: string[]) => { calls.push([cmd, ...args]); const k = Object.keys(answers).filter((p) => [cmd, ...args].join(" ").startsWith(p)).sort((a, b) => b.length - a.length)[0]; const a = (k && answers[k]) || {}; return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" }; };
  return { calls, run };
}

test("launch creates worktrees/24-add-slugify-text from origin/HEAD and opens a tab there", async () => {
  const f = fake();
  const r = await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: true, run: f.run });
  expect(f.calls).toContainEqual(["git", "-C", M, "worktree", "add", "worktrees/24-add-slugify-text", "-b", "24-add-slugify-text", "origin/HEAD"]);
  const tab = f.calls.find((c) => c[0] === "herdr-app")!;
  expect(tab.slice(0, 3)).toEqual(["herdr-app", "do", "tab.new"]);
  const p = JSON.parse(tab[3]!);
  expect(p).toMatchObject({ name: "#24 Add slugify(text)", folder: `${M}/worktrees/24-add-slugify-text`, argv: ["claude"], focus: true });
  expect(p.space).toBeUndefined();
  expect(p.task).toContain("hgs start 24 --agent lead-24");
  expect(p.task).toContain("https://github.com/o/sandbox/issues/24");
  expect(r).toMatchObject({ worktree: `${M}/worktrees/24-add-slugify-text`, branch: "24-add-slugify-text", reused: false });
});
test("launch from an agent's terminal opens the tab in that terminal's Space", async () => {
  const f = fake(); await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: "t11", focus: false, run: f.run });
  expect(JSON.parse(f.calls.find((c) => c[0] === "herdr-app")![3]!)).toMatchObject({ space: "s3", focus: false });
});
test("launch from inside a worktree uses the main checkout", async () => {
  const f = fake(); await launch({ issue, repo: "o/sandbox", cfg, cwd: `${M}/worktrees/7-x`, terminal: null, focus: false, run: f.run });
  expect(f.calls.some((c) => c.join(" ").startsWith(`git -C ${M} worktree add`))).toBe(true);
});
test("launch reuses an existing worktree and skips fetch and add", async () => {
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\n\nworktree ${M}/worktrees/24-add-slugify-text\nbranch refs/heads/24-add-slugify-text\n` } });
  const r = await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run });
  expect(r.reused).toBe(true); expect(f.calls.some((c) => c.includes("fetch") || c.includes("add"))).toBe(false);
});
test("launch checks out an existing branch without -b", async () => {
  const f = fake({ "git -C /r/sandbox rev-parse --verify --quiet refs/heads/24-add-slugify-text": { code: 0 } });
  await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run });
  expect(f.calls).toContainEqual(["git", "-C", M, "worktree", "add", "worktrees/24-add-slugify-text", "24-add-slugify-text"]);
});
test("launch refuses a non-Ready or claimed issue before running anything", async () => {
  const f = fake();
  await expect(launch({ issue: { ...issue, fields: { ...issue.fields, Status: "Backlog" } }, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run })).rejects.toThrow("is Backlog, not Ready");
  await expect(launch({ issue: { ...issue, claim: { worker: "x/y" } }, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run })).rejects.toThrow("already claimed by x/y");
  expect(f.calls).toEqual([]);
});
test("launch refuses when worktrees/ isn't ignored, or no agent is set", async () => {
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: fake({ "git -C /r/sandbox check-ignore -q worktrees/": { code: 1 } }).run })).rejects.toThrow("add worktrees/ to .gitignore");
  await expect(launch({ issue, repo: "o/sandbox", cfg: {}, cwd: M, terminal: null, focus: false, run: fake().run })).rejects.toThrow("pick an agent");
});
test("a failing git or herdr-app command stops launch with its stderr", async () => {
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: fake({ "git -C /r/sandbox fetch origin": { code: 128, stderr: "no remote" } }).run })).rejects.toThrow("no remote");
});
test("the hgs launch command reads --cwd, the issue and meta.repo, and --json prints the result", async () => { /* COMMANDS.launch with a fake ctx: client.show → issue, client.meta → { repo }, config.load → { launch: cfg }, run → fake; ctx.out receives JSON with worktree */ });
```

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/unit/launch.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`launch` runs the order the tests pin:

1. Validate the issue and the config.
2. Find the main checkout: `rev-parse --git-common-dir`, then its parent.
3. `check-ignore`.
4. `worktree list`.
5. Unless the worktree exists, `fetch`, then `rev-parse --verify`, then `worktree add`.
6. `hc get` when a terminal is set.
7. `herdr-app do tab.new <json>`.

The prompt and claim come from `fill`/`claimName` with `cfg.prompt ?? DEFAULT_START_PROMPT` and `cfg.name ?? DEFAULT_CLAIM_NAME`, and the vars `{ n, title, url, name }`. The tab name is `#<n> <title>`, cut to 40 characters with `…`. The result's `tab` is whatever `herdr-app do` printed, trimmed.

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun run test && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cli test/unit/launch.test.ts
git commit -m "feat(hgs): launch: a worktree per issue and a Herdr tab running the configured agent"
```

---

### Task 7: hgs review and hgs stop --clean

**Files:**
- Modify: `src/cli/launch.ts` (add `review()` and `cleanWorktree()`)
- Modify: `src/cli/commands.ts` (add a `review` command; `stop` takes `--clean`)
- Test: `test/unit/launch.test.ts`

**Interfaces:**
- Consumes: `Runner` and `issueUrl` (Task 6); `reviewTerminalName`, `fill`, `DEFAULT_REVIEWERS` and `DEFAULT_REVIEW_PROMPT` (Task 1).
- Produces:
  - `review(o: { issue: HubIssue; repo: string; pr: number; reviewers: Reviewer[]; prompt: string; terminal: string; run: Runner }): Promise<{ terminals: string[] }>`
  - `cleanWorktree(o: { issue: HubIssue; cwd: string; run: Runner }): Promise<{ removed: string | null; branchDeleted: boolean }>`
  - `hgs review <id> --pr <n> [--json]`: needs `$HC_TERMINAL_ID`, else exit 2 with "run hgs review from the lead's terminal".
  - `hgs stop <id> --clean`: cleans first. When the cleanup fails, it exits 1 and leaves the claim.

- [ ] **Step 1: Write the failing tests**

```ts
test("review starts one claude -p terminal under the lead that outlives it", async () => {
  const f = fake();
  const r = await review({ issue: { ...issue, id: "31", number: 31, fields: { title: "wordCount counts CRLF twice" } }, repo: "o/sandbox", pr: 61, reviewers: DEFAULT_REVIEWERS, prompt: DEFAULT_REVIEW_PROMPT, terminal: "t11", run: f.run });
  const c = f.calls[0]!;
  expect(c.slice(0, 16)).toEqual(["hc", "run", "--bg", "--parent", "t11", "--outlive-parent", "--no-notify", "--label", "hgs.issue=31", "--label", "hgs.review=Claude", "--name", "review-claude-31", "--", "claude", "-p"]);
  expect(c[16]).toContain("Review PR #61 for issue #31");
  expect(r.terminals).toEqual(["review-claude-31"]);
});
test("a second review round names the terminal -r2", async () => { /* issue.progress = { step: "review", round: 2, … } → --name review-claude-31-r2 */ });
test("review names a hub-born issue's terminal review-claude-l-3", async () => { /* issue id "L-3", number null */ });
test("cleanWorktree removes the issue's worktree and deletes its merged branch", async () => {
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\n\nworktree ${M}/worktrees/24-add-slugify-text\nbranch refs/heads/24-add-slugify-text\n` } });
  const r = await cleanWorktree({ issue, cwd: `${M}/worktrees/24-add-slugify-text`, run: f.run });
  expect(f.calls).toContainEqual(["git", "-C", M, "worktree", "remove", `${M}/worktrees/24-add-slugify-text`]);
  expect(f.calls).toContainEqual(["git", "-C", M, "branch", "-d", "24-add-slugify-text"]);
  expect(r).toEqual({ removed: `${M}/worktrees/24-add-slugify-text`, branchDeleted: true });
});
test("cleanWorktree refuses a worktree with uncommitted changes and keeps the branch", async () => { /* worktree remove → code 128, stderr "contains modified or untracked files" → rejects with that text; no branch -d call */ });
test("cleanWorktree finds the worktree by number even after a title change", async () => { /* list has worktrees/24-old-title on branch 24-old-title → removes that */ });
test("hgs stop --clean leaves the claim when cleanup fails", async () => { /* fake ctx: cleanup rejects → client.stop never called, exit 1 */ });
```

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/unit/launch.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- **The PR in the prompt:** `{pr}` fills as `#<n>`. The review prompt comes from `config.reviewPrompt ?? DEFAULT_REVIEW_PROMPT`, and the reviewers from `config.reviewers ?? DEFAULT_REVIEWERS`.
- **Round:** `issue.progress?.step === "review" ? issue.progress.round : 1`.
- **Finding the worktree:** a worktree path under `<main>/worktrees/` whose branch starts with `<number or lowercased id>-`.
- **A branch `-d` that fails** (not merged) gives `branchDeleted: false`, and the command prints "kept branch <b>: not merged yet".

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun run test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/cli test/unit/launch.test.ts
git commit -m "feat(hgs): review starts Claude reviewers under the lead; stop --clean removes the worktree"
```

---

### Task 8: Pane rules for agent runs (pure)

**Files:**
- Create: `mod/lib/runs.js`
- Test: `test/mod/runs.test.js`, `test/mod/contract.test.js` (defaults match `src/shared/agent-runs.ts`)

**Interfaces:**
- Consumes: issues as the API returns them (`claim`, `progress`, `fields`); Herdr `agents()` entries (`address`, `status`); terminal rows `{ address, name, state: "live" | "finished", exitCode?: number | null }`.
- Produces, all exported:
  - `RUNS_KEY = "herdr-gh-sync.runs"`, `STARTING_MS = 120000`, plus `DEFAULT_START_PROMPT`, `DEFAULT_REVIEW_PROMPT` and `DEFAULT_CLAIM_NAME`, mirrored from Task 1.
  - `segments(index, total, tone)` → `string[]` of length `total`; the first `index` are `tone` (`"on" | "blk" | "dim"`), the rest `""`.
  - `runView(issue, agent, owner)` → `null`, or `{ text, label, index, total, round, segs, live, blocked, mine, tooltip, stopped }`:
    - `text` is `"6/11 Implement"`, plus `" · round 2"` when round > 1;
    - `blocked` = `mine && agent?.status === "blocked"`;
    - the tone is `blk` when blocked, `on` when live, else `dim`;
    - `tooltip` is `"#24 Add slugify(text) · 6/11 Implement"`, plus `" · no live agent here"` when not live;
    - `stopped` is `"Stopped at 8/11 Verify · no live agent"` when there's progress but no claim, else `null`;
    - it returns `null` when there is neither a claim nor progress.
  - `blockedIds(issues, agentFor)` → `Set` of ids, where `agentFor(issue)` returns the matched Herdr agent or null.
  - `needsYouFirst(sections, blocked, mode)`. `mode` is `"section"` or `"top"`:
    - `"section"` takes blocked issues out of their sections and prepends `{ status: "Needs you", color: "RED", needsYou: true, count, issues }`, but only when there is at least one;
    - `"top"` moves blocked issues first inside each section and keeps the rest's order;
    - counts follow.
  - `reviewChips(issue, terms)` → `[{ reviewer, name, round, state, text, address, live }]`, one per reviewer, its highest round:
    - match names with `^review-([a-z0-9]+)-<id lowercased>(?:-r(\d+))?$`;
    - `state` is `reviewing` (live), `done` (finished, exit 0), `failed` (finished, exit ≠ 0) or `finished` (exit code unknown);
    - `text`: `"● reviewing"`, `"✓ done"`, `"✕ failed (exit 1)"`, `"finished"`;
    - `reviewer` is capitalized ("Claude").
  - `canStart(issue)` → Status is `Ready`, there's no claim, and state isn't `CLOSED`.
  - `parseLaunch(cfg)` → `{ program, argv, name, prompt, base, reviewPrompt, ready }`, with defaults filled; `ready` = `argv` is a non-empty list.
  - `startSubtitle(launch, issue)` → `"claude · lead-7 · new tab, this Space"`.
  - `launchArgs(issue, cwd)` → `["launch", "<number or id>", "--focus", "--cwd", cwd]`.
  - `startingText(startedAt, now)` → `"starting…"` within `STARTING_MS`, else `null`.
  - `runsShared(entries, owner)`. `entries` is `[{ issue, agent }]`. It returns an object keyed by `agent.address` (in sorted key order, so the JSON is stable) with `{ issue: "#24", title, label, index, total, round, blocked }`, for `issue.claim.owner === owner` and a matched agent only.
  - `reviewsPending(issues)` → true when some claimed issue's Status is `In review`.
  - `needsYouCount(hubIds, blocked)` → the size of the union of the hub's needs-you ids (sync errors) and `blocked`. This is the Issues button's count (spec §7).

- [ ] **Step 1: Write the failing tests**

```js
import { test, expect } from "bun:test";
import * as R from "../../mod/lib/runs.js";
const prog = (step, index, round = 1) => ({ step, label: step[0].toUpperCase() + step.slice(1), index, total: 11, round, at: "2026-11-20T10:00:00Z", by: "tiago/lead-24" });
const iss = (o = {}) => ({ id: "24", number: 24, fields: { title: "Add slugify(text)", Status: "In progress" }, claim: { worker: "tiago/lead-24", owner: "tiago", since: "2026-11-20T10:00:00Z", host: "mbp", terminal: "t11" }, progress: prog("implement", 6), ...o });

test("runView for a live agent: 6/11 Implement, amber segments", () => {
  const v = R.runView(iss(), { address: "t11", status: "working" }, "tiago");
  expect(v.text).toBe("6/11 Implement"); expect(v.segs.filter((s) => s === "on").length).toBe(6); expect(v.segs.length).toBe(11);
  expect(v.blocked).toBe(false); expect(v.tooltip).toBe("#24 Add slugify(text) · 6/11 Implement");
});
test("runView: my blocked agent turns the segments blocked; someone else's never does", () => {
  expect(R.runView(iss(), { status: "blocked" }, "tiago").segs[0]).toBe("blk");
  expect(R.runView(iss({ claim: { ...iss().claim, owner: "jma" } }), { status: "blocked" }, "tiago").blocked).toBe(false);
});
test("runView with no live agent is dim and says so", () => {
  const v = R.runView(iss(), null, "tiago"); expect(v.segs[0]).toBe("dim"); expect(v.tooltip.endsWith(" · no live agent here")).toBe(true);
});
test("runView after stop: progress without a claim gives the stopped text", () => {
  expect(R.runView(iss({ claim: null, progress: prog("verify", 8) }), null, "tiago").stopped).toBe("Stopped at 8/11 Verify · no live agent");
});
test("runView adds the round from 2", () => { expect(R.runView(iss({ progress: prog("verify", 8, 2) }), null, "tiago").text).toBe("8/11 Verify · round 2"); });
test("needsYouFirst section mode prepends a Needs you section and removes those issues below", () => {
  const a = { id: "12" }, b = { id: "24" };
  const out = R.needsYouFirst([{ status: "In progress", count: 2, issues: [b, a] }], new Set(["12"]), "section");
  expect(out[0]).toMatchObject({ status: "Needs you", needsYou: true, count: 1 }); expect(out[1].issues).toEqual([b]); expect(out[1].count).toBe(1);
});
test("needsYouFirst top mode keeps sections and moves blocked first", () => {
  const out = R.needsYouFirst([{ status: "In progress", count: 3, issues: [{ id: "1" }, { id: "12" }, { id: "2" }] }], new Set(["12"]), "top");
  expect(out[0].issues.map((i) => i.id)).toEqual(["12", "1", "2"]);
});
test("needsYouFirst with nothing blocked returns the sections unchanged", () => { const s = [{ status: "Ready", count: 0, issues: [] }]; expect(R.needsYouFirst(s, new Set(), "section")).toEqual(s); });
test("reviewChips: live is reviewing, exit 0 done, exit 1 failed, the latest round wins", () => {
  const t = [{ address: "t20", name: "review-claude-31", state: "finished", exitCode: 1 }, { address: "t21", name: "review-claude-31-r2", state: "live" }, { address: "t22", name: "review-claude-310", state: "live" }];
  expect(R.reviewChips({ id: "31", number: 31 }, t)).toEqual([{ reviewer: "Claude", name: "review-claude-31-r2", round: 2, state: "reviewing", text: "● reviewing", address: "t21", live: true }]);
  expect(R.reviewChips({ id: "31" }, [{ address: "t20", name: "review-claude-31", state: "finished", exitCode: 1 }])[0].text).toBe("✕ failed (exit 1)");
});
test("canStart only on Ready, unclaimed, open issues", () => { /* Ready+null → true; In progress → false; claimed → false; CLOSED → false */ });
test("parseLaunch fills defaults and ready needs argv", () => { expect(R.parseLaunch({}).ready).toBe(false); expect(R.parseLaunch({ launch: { program: "claude", argv: ["claude"] } }).name).toBe("lead-{n}"); });
test("startSubtitle and launchArgs", () => {
  const L = R.parseLaunch({ launch: { program: "claude", argv: ["claude"] } });
  expect(R.startSubtitle(L, { id: "7", number: 7 })).toBe("claude · lead-7 · new tab, this Space");
  expect(R.launchArgs({ id: "7", number: 7 }, "/r/sandbox")).toEqual(["launch", "7", "--focus", "--cwd", "/r/sandbox"]);
});
test("runsShared has my matched claims only, keyed by address, in stable order", () => {
  const out = R.runsShared([{ issue: iss({ id: "31", number: 31 }), agent: { address: "t9" } }, { issue: iss(), agent: { address: "t11", status: "blocked" } }, { issue: iss({ claim: { ...iss().claim, owner: "jma" } }), agent: { address: "t5" } }], "tiago");
  expect(Object.keys(out)).toEqual(["t11", "t9"]); expect(out.t11).toEqual({ issue: "#24", title: "Add slugify(text)", label: "Implement", index: 6, total: 11, round: 1, blocked: true });
});
test("startingText lasts two minutes", () => { expect(R.startingText(0, 119_999)).toBe("starting…"); expect(R.startingText(0, 120_000)).toBeNull(); });
test("needsYouCount counts an issue once even when it is both a sync error and a waiting agent", () => { expect(R.needsYouCount(["12", "40"], new Set(["12", "24"]))).toBe(3); });
```

Add to `test/mod/contract.test.js`: `RUNS_KEY`, and `DEFAULT_START_PROMPT`, `DEFAULT_REVIEW_PROMPT` and `DEFAULT_CLAIM_NAME` equal the exports of `src/shared/agent-runs.ts`.

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/mod/runs.test.js test/mod/contract.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement `mod/lib/runs.js`** (no imports except `./format.js`'s `issueId`)

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun test test/mod`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add mod/lib/runs.js test/mod/runs.test.js test/mod/contract.test.js
git commit -m "feat(mod): pure rules for agent runs: bar, needs you, reviews, start, shared runs"
```

---

### Task 9: Pane view models: rows, cards, the Agent column, the row menu, prefs

**Files:**
- Modify: `mod/lib/view.js`:
  - `rowView` takes `ctx.run` (a `runView` result), `ctx.starting` (string or null) and `ctx.reviews` (from `reviewChips`);
  - `cardView` takes the same.
- Modify: `mod/lib/columns.js`:
  - `MOVABLE` and `DEFAULT_LAYOUT.order` gain `"agent"` after `"status"`;
  - `W.agent = 200`; `LABEL.agent = "Agent"`;
  - it is compact (96 px, count and segments only) below `T` 800.
- Modify: `mod/lib/sort.js`:
  - `SORT_KEYS` gains `{ id: "agent", text: "Agent step", dir: "desc", labels: { asc: "Earliest step first", desc: "Furthest step first" } }`;
  - `valueOf("agent")` = `index + round / 100` when the issue has a claim and progress, else `null`;
  - `HEADER_KEY.agent = "agent"`, and `OWN_COLUMN.agent = "agent"`.
- Modify: `mod/lib/table.js` (`tableView` option `runOf = () => null`; `rowOf` adds `agent: runOf(i)` and `startable: canStart(i)`)
- Modify: `mod/lib/nav.js`:
  - `rowMenuSpec(issue, repo, start = null)`. `start` is `null`, `{ subtitle }` or `{ setup: true }`;
  - a startable issue gets a first group: `{ value: "start", text: "Start with agent", icon: "play", key: "s", sub: subtitle }`, or `{ value: "setupStart", text: "Set up Start with agent…" }`.
- Modify: `mod/lib/settings.js`:
  - `DEFAULTS` gain `needsFirst: true` and `sidebarProgress: true`;
  - `settingsModel` adds the switch `{ key: "sidebarProgress", text: "Show issue progress in Herdr's Agents sidebar" }`, and a `start` block: `{ agents: [{ key, name, on }], name, prompt, reviewPrompt, promptIsDefault, reviewIsDefault }` from `ctx.launch` and `ctx.knownAgents`.
- Modify: `mod/lib/agents.js` (`myAgentsView` rows gain `step`: the run's `text`, or `null`; the one-line form reads `lead-24 on #24 · 6/11`)
- Add: `mod/icons/play.svg` (16 px stroke, like the other icons)
- Test: `test/mod/view.test.js`, `columns.test.js`, `sort.test.js`, `table.test.js`, `nav.test.js`, `settings.test.js`, `agents.test.js`

**Interfaces:**
- Consumes: `runView`, `reviewChips`, `canStart` and `segments` (Task 8).
- Produces:
  - `rowView` → adds `run: { segs, blocked } | null`, `needsYou: boolean`, and a `line2` part `{ key: "step", text }` right after the worker part. The part's text is `run.text`, or `starting…`. When the issue has reviews, a part `{ key: "review", chips }` follows.
  - `cardView` → adds `progress: { segs, text } | null`, `reviews: chips[]` and `needsYou`.
  - Table rows → `agent: runView | null` and `startable: boolean`.
  - `layoutColumns` → an `agent` column `{ id: "agent", label: "Agent", width, mode: "full" | "compact" }`.

- [ ] **Step 1: Write the failing tests** (with the existing fixtures in `test/mod/fixtures.js`)

```js
test("rowView puts the step after the worker chip and carries the bar", () => {
  const rv = rowView(issue24, { bp: "default", width: 368, now, agent: { status: "working" }, run: runView(issue24, { status: "working" }, "tiago") });
  const keys = rv.line2.map((p) => p.key); expect(keys.indexOf("step")).toBe(keys.indexOf("worker") + 1);
  expect(rv.line2.find((p) => p.key === "step").text).toBe("6/11 Implement"); expect(rv.run.segs.length).toBe(11); expect(rv.needsYou).toBe(false);
});
test("rowView for a blocked run is needsYou", () => { /* run.blocked → rv.needsYou true */ });
test("rowView shows starting… before the claim arrives", () => { /* ctx.starting "starting…", no claim → step part text "starting…", run null */ });
test("cardView adds a progress line and review chips", () => { /* cv.progress.text, cv.reviews[0].text "✓ done" */ });
test("layoutColumns shows Agent after Status at 200 px, compact 96 below 800", () => {
  const a = layoutColumns(1500, DEFAULT_LAYOUT, BOARD_SORT).columns.map((c) => c.id); expect(a.indexOf("agent")).toBe(a.indexOf("status") + 1);
  expect(layoutColumns(1500, DEFAULT_LAYOUT, BOARD_SORT).columns.find((c) => c.id === "agent").width).toBe(200);
  expect(layoutColumns(760, DEFAULT_LAYOUT, BOARD_SORT).columns.find((c) => c.id === "agent")).toMatchObject({ width: 96, mode: "compact" });
});
test("parseLayout appends agent to a layout saved before it existed", () => { expect(parseLayout({ v: 1, order: ["status", "assignees"] }).order).toContain("agent"); });
test("sorting by agent desc puts the furthest step first and issues with no agent last", () => { /* 8/11 r2 > 8/11 r1 > 6/11 > none */ });
test("a header click on Agent sorts by agent", () => { expect(headerClick(BOARD_SORT, DEFAULT_LAYOUT, "agent")).toEqual({ sort: { key: "agent", dir: "desc" } }); });
test("tableView rows carry agent and startable", () => { /* runOf returns a run for #24; a Ready unclaimed row has startable true */ });
test("rowMenuSpec puts Start with agent first for a startable issue", () => {
  const s = rowMenuSpec(readyIssue, "o/r", { subtitle: "claude · lead-7 · new tab, this Space" });
  expect(s.groups[0].options[0]).toMatchObject({ value: "start", text: "Start with agent", key: "s" });
  expect(rowMenuSpec(readyIssue, "o/r", { setup: true }).groups[0].options[0].value).toBe("setupStart");
  expect(rowMenuSpec(inProgressIssue, "o/r", { subtitle: "x" }).groups[0].options[0].value).toBe("open");
});
test("prefs default needsFirst and sidebarProgress on", () => { expect(parsePrefs({})).toMatchObject({ needsFirst: true, sidebarProgress: true }); });
test("settingsModel lists the sidebar switch and the start block", () => { /* m.pane.switches includes sidebarProgress; m.start.agents marks the configured program on; promptIsDefault true when launch.prompt is unset */ });
test("myAgentsView rows carry the step, and the one-line form shows it", () => { /* a claim with progress 6/11 → rows[0].step "6/11 Implement"; line contains "lead-24 on #24 · 6/11" */ });
```

The fixtures above (`issue24`, `readyIssue`, `inProgressIssue`) don't exist yet. Build them in each test file with the helpers in `test/mod/fixtures.js`, and give them `claim` and `progress` as in Task 8.

Check `headerClick`'s first-click direction against the existing tests: other keys start at their `SORT_KEYS` `dir`, and `desc` is the agent default.

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/mod`
Expected: FAIL.

- [ ] **Step 3: Implement** the view-model changes above. `fitRow` may drop the review part before the step part at narrow widths. The step part is never dropped while the worker chip shows.

- [ ] **Step 4: Run the tests to check they pass**

Run: `bun test test/mod`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add mod/lib mod/icons/play.svg test/mod
git commit -m "feat(mod): view models for agent progress, the Agent column, Start in the row menu, prefs"
```

---

### Task 10: Pane drawing: bars, the pulse, Needs you first, the Agent cell

**Files:**
- Modify: `mod/ui/row.js` (the 2 px bar along the bottom edge: absolute, `left` 34, `right` 8, `bottom` 3, 11 segments with 1 px gaps; the step and review parts; the pulse overlay)
- Modify: `mod/ui/card.js` (the third line: a 3 px bar and the step; the review chips; the pulse overlay)
- Modify: `mod/ui/table.js` (`bodyCell` case `"agent"`: mono `6/11`, segments 66×4 px, the step label; a hover/selected "Start" ghost button on startable rows; tooltip `run.tooltip` plus the review text)
- Modify: `mod/ui/filters.js` (a "Needs you first" toggle with the count, in the filter row: `tog.on` style from the canvas, `blocked` tint)
- Modify: `mod/ui/fields.js` and `mod/ui/issue.js` (a "Progress" row and a "Reviews" row, read-only; the stopped text dimmed)
- Modify: `mod/ui/kit.js`: add `pulse(s, radius)`, an absolutely placed overlay with a 1.5 px `blocked` border, `.loop("opacity", { from: 1, to: 0.25, period: 1200 })`; and `reviewChip(s, chip, onClick)`.
- Modify: `mod/main.js`:
  - `boardItems`, `columnItems` and the table builder compute `runView`, `reviewChips` and `blockedIds`, and apply `needsYouFirst` (`"section"` in the panel list, `"top"` in board columns and the table) when `prefs.needsFirst`;
  - `onPref("needsFirst")` wires the toggle.
- Test: `test/mod/gpui-usage.test.js` (it already scans `mod/ui`), plus `bun run check`

**Interfaces:**
- Consumes: Tasks 8 and 9.
- Produces: drawn UI only. No new lib exports.

- [ ] **Step 1: Write the failing test.** In `test/mod/gpui-usage.test.js`, add: `kit.js pulse uses loop("opacity") with period 1200 and no cx.notify`, a source check like the file's existing ones.

- [ ] **Step 2: Run it to check it fails**

Run: `bun test test/mod/gpui-usage.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement the drawing.** Metrics come from `#artboard-V2AgentRuns`: rows stay 52 px; the card's bar is 3 px; the Agent cell is 200 px. Colors:
- step segments `t.working`;
- blocked `t.blocked`;
- the track `s.r.input` (or `t.input`, unchanged if it's already 9 digits);
- the pill is the existing `pill(s, "Needs you", alpha(t.blocked, 15), t.blocked)`.

The pulse sits only on issues in `blockedIds` (your own agents, blocked).

- [ ] **Step 4: Run the checks**

Run: `bun run check`
Expected: PASS, including `herdr-app check mod`.

- [ ] **Step 5: Commit**

```bash
git add mod test/mod/gpui-usage.test.js
git commit -m "feat(mod): draw agent progress, the Needs you pulse and toggle, and the Agent column"
```

---

### Task 11: Pane actions: Start, the settings section, reviewers, shared runs

**Files:**
- Modify: `mod/actions.js`:
  - the row-menu `"start"` runs `startWithAgent(issue)`, and `"setupStart"` opens Settings;
  - `startWithAgent` runs `exec("hgs", launchArgs(issue, cwd))`, where `cwd` is the focused pane's `cwd` (`panes()` / `focused()` from `herdr`). It records `this.starting.set(issue.id, Date.now())`. A non-zero exit shows a toast with hgs's stderr.
- Modify: `mod/ui/issue.js` (the "Start with agent" solid button in a startable issue's header)
- Modify: `mod/ui/settings.js`: a "Start with agent" section, drawn from `m.start`:
  - an agent picker from `knownAgents()`, installed ones only;
  - a claim name input;
  - the start prompt and review prompt as multi-line editors, each with "Reset to default";
  - the `sidebarProgress` switch in the pane card.
- Modify: `mod/main.js`:
  - **Settings saves:** each runs `exec("hgs", ["config", "set", "launch.program", key])`, then `["config", "set", "launch.argv", JSON.stringify(run)]`, `launch.name`, `launch.prompt`, `reviewPrompt`. "Reset to default" runs `["config", "unset", …]`. Re-read `config.json` after each save.
  - **Reviewer terminals:**
    - start from `terminals()` (live ones);
    - while `reviewsPending(issues)`, poll every 15 s: `exec("hc", ["ls", "--all", "--json"])`;
    - for each newly finished `review-*` name, run `exec("hc", ["get", address])` once and cache `exit_code` by address;
    - build the rows `{ address, name, state, exitCode }`.
  - **Publishing runs:** after each model change, through `afterRender`, compute `runsShared(...)`. Call `setShared(RUNS_KEY, value)` only when `JSON.stringify(value) !== JSON.stringify(shared(RUNS_KEY) ?? {})`.
  - **The Issues button's count:** when the pref `badge` is `needsYou`, it shows `needsYouCount(meta.me.needsYou, blockedIds(...))`. That is the number passed to `buttonView` as `needsYou`.
  - **My agents:** the rows draw `row.step` after the title, in sec text (`mod/ui/agents.js`).
- Test: `test/mod/runs.test.js` (one more case), `bun run check`

**Interfaces:**
- Consumes: Tasks 5–10. The pane execs `hgs launch`, `hgs config set|unset`, `hc ls`, `hc get`.
- Produces: the shared key `herdr-gh-sync.runs`, read by Task 12.

- [ ] **Step 1: Write the failing test.** In `test/mod/runs.test.js`: `runsShared output is identical for identical input, so several pane copies never fight over the key`. Two calls with the same entries in different input order give `JSON.stringify`-equal results.

- [ ] **Step 2: Run it to check it fails** (if Task 8 already sorts keys, it passes; keep it as a guard)

Run: `bun test test/mod/runs.test.js`

- [ ] **Step 3: Implement the wiring above.** Rules:
- Every exec runs from an event handler or a `cx.spawn` started outside render.
- Polling stops when `reviewsPending` is false.
- No writes happen in render.

- [ ] **Step 4: Run the checks**

Run: `bun run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add mod test/mod
git commit -m "feat(mod): Start with agent, start settings, Claude reviewer chips, publish runs for the sidebar"
```

---

### Task 12: The Agents sidebar copy (hgs-agents)

**Files:**
- Create: `mod-agents/`, a copy of Herdr's shipped `agents` mod. Run `herdr-app do mod.clone '{"name":"agents","as":"hgs-agents"}'`, copy `~/.config/herdr-app/mods/hgs-agents/` into the repo, and commit it unchanged first ("chore(mod-agents): Herdr's agents mod as shipped").
- Create: `mod-agents/lib/progress.js`:
  - `RUNS_KEY = "herdr-gh-sync.runs"` and `PREFS_KEY = "herdr-gh-sync.prefs"`;
  - `rowBar(address, runs, prefs)` → `null` or `{ segs: string[], tooltip }`. It is `null` when `prefs?.sidebarProgress === false` or the address has no run. `segs` uses `"blk"` when `blocked`, else `"on"`. `tooltip` = `"#24 Add slugify(text) · 6/11 Implement"`, plus `" · round 2"`.
- Modify: `mod-agents/main.js`:
  - in `row()`, the name column becomes a v-flex: the name (line 17 px), then a 2 px bar 3 px below it when `rowBar(...)` is non-null (11 segments, 1 px gaps, `t.working` / `t.blocked`, track `t.input`);
  - the row's tooltip is `bar.tooltip`;
  - the row height stays 30.
- Modify: `scripts/link-mod.sh` (`install mod-agents hgs-agents`)
- Modify: `scripts/layout-transform.ts` (`AGENTS_MOD = "hgs-agents"`, `setAgentsMod(layout, mod)`: switches blocks whose `content.mod` is `"agents"` or `"hgs-agents"`; idempotent)
- Modify: `scripts/install-layout.ts` (the install also applies `setAgentsMod(…, AGENTS_MOD)`; `--restore-agents` puts `"agents"` back)
- Modify: `package.json` (`test` adds `test/mod-agents`; `check` adds `herdr-app check mod-agents`)
- Test: `test/mod-agents/progress.test.js`, `test/unit/layout-transform.test.ts`

**Interfaces:**
- Consumes: the shared `herdr-gh-sync.runs` (Task 11) and `herdr-gh-sync.prefs` (`sidebarProgress`, Task 9).

- [ ] **Step 1: Write the failing tests**

```js
// test/mod-agents/progress.test.js
import { RUNS_KEY, PREFS_KEY, rowBar } from "../../mod-agents/lib/progress.js";
import { RUNS_KEY as PANE_RUNS } from "../../mod/lib/runs.js";
import { PREFS_KEY as PANE_PREFS } from "../../mod/lib/settings.js";
const runs = { t11: { issue: "#24", title: "Add slugify(text)", label: "Implement", index: 6, total: 11, round: 1, blocked: false } };
test("the keys match the pane's", () => { expect(RUNS_KEY).toBe(PANE_RUNS); expect(PREFS_KEY).toBe(PANE_PREFS); });
test("rowBar gives 11 segments, 6 on, and the tooltip", () => {
  const b = rowBar("t11", runs, {}); expect(b.segs.filter((s) => s === "on").length).toBe(6); expect(b.tooltip).toBe("#24 Add slugify(text) · 6/11 Implement");
});
test("rowBar is blocked red when the run needs you", () => { expect(rowBar("t11", { t11: { ...runs.t11, blocked: true } }, {}).segs[0]).toBe("blk"); });
test("rowBar is null for an agent with no run, and when the toggle is off", () => { expect(rowBar("t5", runs, {})).toBeNull(); expect(rowBar("t11", runs, { sidebarProgress: false })).toBeNull(); });
test("rowBar adds the round from 2", () => { expect(rowBar("t11", { t11: { ...runs.t11, round: 2 } }, {}).tooltip.endsWith(" · round 2")).toBe(true); });
```

```ts
// test/unit/layout-transform.test.ts
test("setAgentsMod swaps agents for hgs-agents and back, and is idempotent", () => { /* a layout with { id: "agents", type: "block", content: { mod: "agents" } } → hgs-agents; again → unchanged; "agents" → back */ });
test("setAgentsMod leaves other mods alone", () => { /* content.mod "files" untouched */ });
```

- [ ] **Step 2: Run the tests to check they fail**

Run: `bun test test/mod-agents test/unit/layout-transform.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement.** Then update `docs/project-structure.md`:
- add `mod-agents/` to the layout, with the note "copy of Herdr's `agents` mod; installed as mods/hgs-agents";
- add module-rule rows: `mod-agents/lib` imports nothing; `mod-agents/main.js` imports `mod-agents/lib`, gpui-kit, gpui-base and herdr;
- add `~/.config/herdr-app/mods/hgs-agents` to the "Files outside the repo" table.

- [ ] **Step 4: Run the checks**

Run: `bun run check`
Expected: PASS, including `herdr-app check mod-agents`.

- [ ] **Step 5: Commit**

```bash
git add mod-agents scripts package.json test/mod-agents test/unit/layout-transform.test.ts docs/project-structure.md
git commit -m "feat(mod-agents): slim issue progress bar in Herdr's Agents sidebar (hgs-agents copy)"
```

---

### Task 13: Docs, and the live check (waits for the author's go)

**Files:**
- Modify: `docs/pane-design.md` (a new section "Agent runs (v2.5, 20 Nov)": the metrics and copy from the canvas, plus the two artboard links)
- Modify: `docs/superpowers/specs/2026-11-20-agent-runs-design.md` (the "Decided while planning" items from this plan)
- Modify: `docs/HANDOFF.md` (what exists now; `hub.json` `assignees`; the new hgs commands; `hgs-agents`; how to restore the stock Agents sidebar)
- Modify: `README.md` (`hgs step | launch | review`, `stop --clean`)

- [ ] **Step 1: Write the docs and commit**

```bash
git add docs README.md
git commit -m "docs: agent runs in pane-design, the spec, the handoff and the README"
```

- [ ] **Step 2: Stop and ask the author for the live check.** It writes to the sandbox and starts real agents. Nothing in this step runs without their go.

- [ ] **Step 3: The live check (after the go).** Sandbox only:
1. Add `"assignees": ["Tiago-0liveira"]` to `~/.config/herdr-gh-sync/hub.json` and restart the hub (HANDOFF "Restart"). `hgs list` shows only assigned issues.
2. Make sure the sandbox checkout ignores `worktrees/`. If it doesn't, add it there and commit on its branch with the author's OK.
3. `scripts/link-mod.sh`, then `bun scripts/install-layout.ts`, then quit and reopen Herdr.
4. In the pane's Settings, pick Claude Code. Check that `hgs config get launch.argv` prints its command.
5. On a Ready sandbox issue, choose "Start with agent". Check:
   - a focused tab named `#<n> <title>` opens in `worktrees/<n>-<slug>`;
   - within about a minute the issue is In progress with Worker `tiago/lead-<n>` and 1/11 Intake;
   - the sidebar row shows the slim bar.
6. In that agent's terminal, `hgs step <n> verify` updates the pane and sidebar within 2 seconds.
7. Let the agent ask you something: its row and card pulse red, and "Needs you first" puts it on top.
8. `hgs review <n> --pr <a sandbox PR>` from the agent's terminal starts `review-claude-<n>`, a child of the lead. The chip reads reviewing, then done.
9. Turn off "Show issue progress in Herdr's Agents sidebar": the bars disappear. Turn it back on.
10. Restore anything switched for screenshots. Record the results and any platform facts in a `## Deviations` section at the end of this plan.
