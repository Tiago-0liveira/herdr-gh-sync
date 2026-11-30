# Per-repo hubs, GitHub usage and sleep: spec and interface contract (30 Nov)

The look and every pane state: `docs/pane-design.md` § "Per-repo hubs and GitHub usage (v4, 30 Nov)" (the design). This file fixes the interfaces between the hub, `hgs`, and the pane so four people can build in parallel. Where the design and this file disagree on an interface, this file wins; on looks, the design wins.

## Goal

Any GitHub repo opened in a Herdr Space can be synced. One hub process per repo (own port, own store, own token). Spaces of one repo share it. Repos are turned on from the pane (first-run dialog, New repo prompt, Settings). The hub still never writes to GitHub. Hubs sleep when nobody uses the repo and wake on use. GitHub points are shown per repo and for the account.

## Non-goals

- Spaces on another machine (shown as "runs on <machine>", nothing more).
- Deleting a repo's data. Off keeps the store.
- Capturing Claude Code's native question picker (later).
- Any GitHub write.

## Global constraints (bind every part)

- Tests never touch the network. `test/live` only with the author's permission.
- Never type into terminals you didn't start. No `hc send --force`.
- Mod rules: `mod/lib` is pure (no `herdr`/`gpui` imports); `mod/ui` renders; no exec/run/notify/`cx.notify()` during render (side effects go through afterRender / `cx.spawn`); `writeTextFile` is compare-and-swap.
- Activity is sensed coarsely: no per-keystroke or per-event tracking (see "Sleep").
- Points estimate per live repo: 12 fetches an hour × 5–10 points = 60–120 an hour. Account limit 5,000 an hour; hubs pause when `remaining < 500` (the existing `BUDGET_FLOOR` 0.1). GitHub has no daily limit.
- Default sleep: 30 minutes (`sleepAfterMin`), presets 10, 20, 30, 60, 0 (= never). Herdr closed: 10 minutes without an `hgs` command, fixed.
- The existing sandbox hub (hub.json + its store + config.json token) keeps working: it is migrated into the registry, not re-imported.

## 1. The registry

`~/.config/herdr-gh-sync/hubs.json` (honour `HGS_REGISTRY` for tests), mode 600. **Only `hgs` writes it** (write to `<file>.tmp`, then rename). The hub and the pane read it.

```jsonc
{
  "version": 1,
  "sleepAfterMin": 30,                 // 0 = never; applies while Herdr is open
  "repos": {
    "owner/name": {
      "answer": "on",                  // "on" | "off" | "never"
      "repoId": "R_kg…",               // from the lookup; null until known
      "port": 7420,                    // fixed once assigned
      "dbPath": "/Users/…/.local/share/herdr-gh-sync/repos/owner__name/hub.sqlite",
      "token": "hgs_…",                // admin token of this hub's local user
      "project": null,                 // null = not chosen (auto: one linked → use it, several → pane asks), "none", or { "id": "PVT_…", "number": 4, "title": "…" }
      "answeredAt": "2026-11-30T…Z"
    }
  }
}
```

- No registry file = first run (the pane shows Choose repos). Any answer saved creates it.
- Ports: the migrated sandbox keeps 7417; new repos get the lowest free port from 7420 up that no other entry holds and nothing answers on.
- `dbPath` default: `~/.local/share/herdr-gh-sync/repos/<owner>__<name>/hub.sqlite`. The migrated sandbox keeps its existing `dbPath` (`~/.local/share/herdr-gh-sync/hub.sqlite` or hub.json's).
- Migration (done by `hgs` when hubs.json is missing and hub.json exists): one entry for hub.json's repo with answer "on", hub.json's port, dbPath, repoId, `project: { id: hub.json.projectId, number, title }` (number/title may be null), and config.json's token. hub.json and config.json are left in place.
- Shared module: `src/shared/registry.ts` (types, `loadRegistry(path)`, `saveRegistry(path, reg)`, `migrateFromHubJson(...)`, `allocatePort(...)`, `defaultDbPath(home, repo)`). The pane has its own pure parser `mod/lib/registry.js` mirroring the shape.

## 2. The hub process

`herdr-gh-sync serve --repo owner/name` (also `init --repo`, `sync run --repo`, `user add … --repo`). It reads its entry from the registry: port, dbPath, repoId, project, token. `hub.json` is no longer read (except by the migration). **The sandbox lock goes**: `src/sync/scope.ts` keeps `ScopedGitHub`'s "drop anything from another repo" filter, scoped to the registry entry's repo; `SANDBOX`/`checkScope` against a fixed repo are removed.

- First serve on an empty store runs the import (`initHub`) itself; no separate `init` step.
- On start it ensures a local admin user for the GitHub login holding the registry token (`Auth.ensure(name, token, "admin")`: stores sha256(token); replaces that user's hash if it differs).
- `repoId` null in the registry: the hub reads it from GitHub at start and logs it (hgs writes it on the next registry save from a lookup).
- GitHub token: `GH_TOKEN` env (from `gh auth token` via `scripts/run-hub.sh`), as today.
- The hub re-reads the registry once a minute (only `sleepAfterMin` and its own `project`) — a file read, no GitHub call.

### Hub state (new) — `src/hub/state.ts` (pure rules) + `SyncLoop`

`state`: `"starting" | "live" | "asleep" | "waking" | "paused" | "error"`, with `since` (ISO).
- `starting`: process up, no fetch finished since start.
- `live`: last fetch ok, awake.
- `asleep`: no GitHub calls; the loop keeps ticking locally. Everything local (Needs you, notes, steps, ask/answer) still works.
- `waking`: woken; a fetch is running now. → `live` when it ends.
- `paused`: the existing budget pause (`remaining < 500`), `pausedUntil` = the reading's `resetAt`.
- `error`: `cause` one of `"no_access" | "no_project_scope" | "not_logged_in" | "unreachable" | "other"` and `message`. The loop keeps retrying every cycle interval.

### Sleep and wake

- **Activity** = (a) `POST /activity` (the pane's "still here"), (b) any request carrying header `x-hgs-client: cli` (every `hgs` command sends it). `lastActionAt` = the newest of these; `lastCliAt` = the newest (b).
- **Herdr open** = at least one WebSocket on `/events` whose hello message has `"client": "pane"` is open now.
- **Sleep rule** (pure: `sleepDue({ now, lastActionAt, lastCliAt, herdrOpen, sleepAfterMin })`): Herdr open → due when `sleepAfterMin > 0` and `now − lastActionAt ≥ sleepAfterMin`; Herdr closed → due when `now − lastCliAt ≥ 10 min` (`lastCliAt` falls back to `lastActionAt`, then process start).
- `sleepsAt` (for display): the time the rule would fire if nothing happens; null when never.
- **Wake**: any activity while asleep → state `waking`, run one fetch at once (skip if one runs), then the normal 5-minute rhythm.
- Asleep hubs make zero GitHub calls (no rateLimit read either).

### Points (new)

- The hub keeps every fetch's `{ at, points }` for the last 48 h (meta `fetchLog`, JSON) and the newest rateLimit reading `{ limit, used, remaining, resetAt, at }` (meta `account`).
- `points.thisHour` = sum of fetch points with `at ≥ account.resetAt − 60 min` (0 when no reading); `points.today` = since local midnight; `points.byHour` = 24 numbers, local hours of today; `points.avgPerFetch` = mean of the last 12 fetches (null if none).

### Projects (new)

- `project` null or "none" in the registry → the hub runs **without a Project**: issues have `status: null`, no `projectFields` read, no Status in the listing query. Board shows Open / Done / Archive.
- Linked Projects are read with the repo (`repository.projectsV2(first: 20)`: id, number, title, Status field options with colour) at start and when `project` is null, at most once an hour; ≤ 1 extra point. One linked and `project` null → the hub uses it (in memory; hgs may save it). `projects[].held` = how many held issues are on it (from the listing's projectItems, any project).
- `POST /project { project: { id, number, title } | "none" }` (admin): switch now, save in store meta, run one fetch. (`hgs` saves the registry first, then calls this.)

### HTTP additions (`src/hub/api.ts`)

- `GET /sync` gains: `state`, `stateSince`, `error: { cause, message } | null`, `lastActionAt`, `sleepsAt`, `herdrOpen`, `pausedUntil`, `account: { limit, used, remaining, resetAt, at } | null`, `points: { thisHour, today, byHour: number[24], avgPerFetch }`, `project: { id, number, title } | "none" | null`, `projects: [{ id, number, title, statusOptions: [{ name, color }], held }]`. **Reading `/sync` never counts as activity.**
- `POST /activity` (read role) → `{ state }`; counts as activity.
- `POST /project` (admin) as above.
- Event `hub.state` with the `/sync` payload on every state change. v3's `needs_you` unchanged.
- WS hello accepts `{ token, since, client?: "pane" | "cli" }`.

## 3. GitHub lookup (new) — `src/sync/lookup.ts`

`lookupRepos({ token, repos: string[], fetch? }) → Promise<{ login, scopes: string[], hasProjectScope, points, results: [{ repo, readable, repoId | null, projects: [{ id, number, title, statusOptions: [{ name, color }] }], error?: { cause, message } }] }>`. One GraphQL request for all repos (aliases), plus the rateLimit cost from the response; `scopes` from the `x-oauth-scopes` response header. A repo the login can't read → `readable: false, error.cause: "no_access"`. Fixture-tested.

## 4. `hgs` (new and changed commands)

Every command: sends `x-hgs-client: cli`. **Hub resolution**: `--repo owner/name` flag → else the git `origin` of the current folder (walk up) mapped through the registry → else legacy `config.json` hubUrl/token. A repo that is off/never/unknown: error "hgs sync is off for owner/name: turn it on in the pane or run hgs repo on owner/name" (exit 1).

| Command | Does | `--json` output |
|---|---|---|
| `hgs repos scan <folder>…` | For each folder: its GitHub repo from `git remote get-url origin` (local); then one `lookupRepos` for the distinct repos; adds the registry's measured average (from the hub's `/sync` when running, else null). | `{ login, hasProjectScope, points, repos: [{ repo, folders: [..], readable, repoId, projects: [...], answer: "on"\|"off"\|"never"\|null, measuredPerHour: number\|null, error? }], notRepos: [folder…] }` |
| `hgs repo on <owner/name> [--project <id\|none>] [--no-start]` | Saves answer on (creates the entry: port, dbPath, token; repoId from a lookup), then `hub start` unless `--no-start`. | `{ repo, answer, port, started: bool }` |
| `hgs repo off <owner/name>` / `hgs repo never <owner/name>` | Saves the answer; stops its hub if running. Store kept. | `{ repo, answer }` |
| `hgs repo project <owner/name> <projectId\|none>` | Saves to the registry; if the hub runs, `POST /project`. | `{ repo, project }` |
| `hgs hub start <owner/name>` | Idempotent: if its port answers, nothing. Else starts `scripts/run-hub.sh serve --repo owner/name` in a detached Herdr terminal (`hc run --bg --no-parent --cwd <install dir> --label app=herdr-gh-sync-hub --label repo=<owner/name>`), or nohup without Herdr; waits ≤ 30 s for the port. Refuses unless answer is on. | `{ repo, port, url, started: bool, terminal? }` |
| `hgs hub stop <owner/name>` | Kills that repo's hub terminal/pid. | `{ repo, stopped: bool }` |
| `hgs hubs` | Every registry repo: answer, port, running (port answers), state from `/sync` (status read). | `[{ repo, answer, port, running, state? }]` |
| `hgs config set sleepAfterMin <0\|10\|20\|30\|60>` | Writes the registry. (Other `config set` keys unchanged.) | `{ sleepAfterMin }` |

- `scripts/start.sh` / `stop.sh` take an optional `owner/name` (default: every repo that is on); `scripts/setup.sh` installs tools, `gh` login with the `project` scope, deps, `hgs` on PATH (always pointing at the main checkout, never a worktree), the mods and the layout, and runs the migration. It no longer writes hub.json or imports.
- `install dir` = the repo root `hgs` runs from (`bin/hgs`'s real path's parent).

## 5. The pane

Pure modules (mod/lib, unit-tested):
- `mod/lib/registry.js`: `parseRegistry(text) → { exists, sleepAfterMin, repos: { [repo]: { answer, port, token, project } } }`.
- `mod/lib/spaces.js`: `spaceRepos(spaces, remotes)` → per Space `{ spaceId, name, kind: "repo"|"notRepo"|"otherMachine", repo?, folder, machine? }`; `reposOf(...)` grouped with their Spaces. `remotes` = folder → origin URL (the pane execs `git -C <folder> remote get-url origin` once per new folder and caches it).
- `mod/lib/activity.js`: `activityCheck(prev, cur, { usedFlag, now, lastPing: {[repo]: ms} })` → `{ ping: repo[], snapshot }`: counts for repo X when the shown Space changed to X's, focus moved to a pane/terminal in X's Spaces, an agent in X's Spaces is `working`, or the used flag is set for the shown repo; drops repos pinged < 5 min ago unless `immediate`.
- `mod/lib/usage.js`: `hourView(account, hubsThisHour, history)` (bar parts, pace, keep, landing, tooFast, paused), `todayView(byHour, now)` (forecast), `estimate(avgPerFetch)` ("≈ 60–120" or measured), `chooseTotals(rows)`.
- `mod/lib/hubstate.js`: `paneState({ space, registryEntry, sync, connection })` → `"new"|"off"|"never"|"notRepo"|"otherMachine"|"starting"|"live"|"asleep"|"waking"|"paused"|"error"` plus strip text; `issuesButtonMark(...)`.

Behaviour (main.js and friends):
- Reads the registry every 10 s (`readTextFile`, as config.json today). No registry and ≥ 1 GitHub Space → opens Choose repos once.
- On load and whenever `spaces()` changes: maps Spaces to repos; for each repo that is on with ≥ 1 Space open → `hgs hub start <repo> --json` unless its hub answers; when the last Space of a repo closes → `hgs hub stop <repo>`.
- The shown copy connects to the shown Space's repo hub (registry port/token); switching Space switches the connection. It keeps a light WebSocket (hello `client: "pane"`) to **every** running hub to see `needs_you` and `hub.state` for the "+1" and toast.
- The 60 s timer runs `activityCheck` and `POST /activity` to each repo in `ping`; also at once on Space switch, pane load, and pane use while the shown hub is asleep. The pane's handlers set one `used` flag; nothing is sent per click or key.
- Shared keys (filters, archive fold, sort…) are keyed by `owner/name` instead of hub URL.
- Settings: three tabs (GitHub usage, This repo, This pane). GitHub usage re-reads `/sync` of every running hub once a minute while shown (status read, wakes none).
- Answers go through `hgs repo on|off|never|project` and `hgs config set sleepAfterMin`; the scan through `hgs repos scan <folders> --json`.
- `mod-header` and `mod-agents` follow the same shown-Space hub (they share the registry parser).

## 6. Work split (parallel)

| Part | Owns (only these files change) |
|---|---|
| **B1 registry + hgs + scripts** | `src/shared/registry.ts`, `src/shared/config.ts`, `src/cli/**`, `src/hub/main.ts`, `src/hub/auth.ts`, `src/sync/scope.ts`, `scripts/**`, `bin/**`, README.md, tests for these |
| **B2 hub internals + GitHub** | `src/hub/server.ts`, `src/hub/api.ts`, `src/hub/events.ts`, `src/hub/state.ts` (new), `src/sync/**` except scope.ts, `src/store/**`, `src/shared/types.ts`, `test/fakes/**`, `test/fixtures/github/**`, tests for these |
| **F1 pane core** | `mod/main.js`, `mod/actions.js`, `mod/boardtab.js`, `mod/tabs.js`, `mod/local-reader.js`, `mod/lib/registry.js`, `mod/lib/spaces.js`, `mod/lib/activity.js`, `mod/lib/api.js`, `mod/lib/model.js`, `mod-header/**`, `mod-agents/**`, tests for these |
| **F2 pane UI** | `mod/ui/**`, `mod/lib/usage.js`, `mod/lib/hubstate.js`, `mod/lib/view.js`, `mod/lib/settings.js`, `mod/lib/placement.js`, tests for these |

F2 exports, for F1 to wire (F2 may add arguments with defaults, never rename):
- `reposDialog(s, vm, on)` — vm from `reposDialogView({ scan, picks, switches, cursor })` (in `mod/lib/view.js`); `on`: `{ toggle(repo), pickProject(repo, id), skip(), turnOn() }`.
- `hubStateBody(s, vm, on)` — vm from `hubStateView({ state, repo, spaces, project, error, sync, machine, folder })`; centered states (new prompt, off, never, notRepo, otherMachine, error-nothing-stored, starting skeleton); `on`: `{ turnOn(), notNow(), never(), openSettings(tab), retry(), runTerminal(argv) }`.
- `hubStrip(s, vm)` and `issuesButtonMark(s, vm)` from `hubstate.js` view data.
- `projectPickerCard(s, vm, on)` — `on`: `{ pick(projectOrNone) }`.
- `settingsPane(s, vm, on)` — vm from `settingsView({...existing, tab, usage: { account, repos: [{ repo, answer, sync, running, shown }], sleepAfterMin, login }, thisRepo: {...} })`; `on` adds `{ tab(name), toggleRepo(repo, on), sleepAfter(min), changeProject() }`.
- Placement: `boardColumns`/`columnOf` handle `project === "none"`/no Status → columns Needs you, Open, Done, Archive.

Integration: the controller merges and runs `bun run check` after all four finish; mismatches are fixed then.
