# herdr-gh-sync — Project structure

Nov 19, 2026. The layout, tools and module rules for the whole repo: the hub, `hgs` and the Herdr mod.
Plans refer to this file for paths; change paths here first.

## Layout

```
herdr-gh-sync/
  README.md                  run the hub, use hgs, install the mod; links to docs/
  package.json               scripts (below); devDependencies: typescript, @types/bun
  tsconfig.json              strict, noEmit, types: bun; includes src, test, scripts
  bunfig.toml                test settings only
  .gitignore                 node_modules, *.sqlite*, gh-token, .env
  bin/
    herdr-gh-sync            2-line shim → src/hub/main.ts   (hub: init | serve | user add | sync run)
    hgs                      2-line shim → src/cli/main.ts   (client CLI)

  src/
    shared/                  no I/O; imported by everything in src/
      types.ts               FieldName lists, FieldMap, HubIssue, GhIssue, Change, Link, HubEvent, Role, SyncState
      errors.ts              StaleVersionError, ForbiddenError, ScopeError, ValidationError, NotFoundError
      config.ts              client config (config.json) and hub config (hub.json): load, save (mode 600)
    store/                   SQLite only
      schema.ts              DDL + migrate(db); one schema version table
      store.ts               Store: issues, items, comments (and local notes), links, history, users, meta, Needs you flag
      drops.ts               pure: the v3 migration's drop summary
    sync/
      fields.ts              normalize, sameValue, canonLink, linkKey   ┐ pure rules:
      plan.ts                the cycle's queries, what to detail, who    │ no I/O, no clock,
                             left, what expired, when Status changed     │ exhaustive unit tests
      needs.ts               the Needs you flag's transitions            ┘
      github.ts              GitHubClient interface (the only seam to GitHub)
      graphql.ts             GraphQLGitHub: the only code that calls api.github.com
      queries.ts             GraphQL documents
      scope.ts               ScopedGitHub: refuses any repo/Project but the configured one
      cycle.ts               runCycle: read → apply → broadcast (read-only; GitHub is the truth)
      init.ts                first import (open issues, plus the last 30 days of closed ones)
    hub/
      auth.ts                tokens (SHA-256 at rest), roles
      events.ts              EventHub: seq numbers, replay buffer, publish
      api.ts                 handle(Request) → Response; maps shared/errors to HTTP codes
      server.ts              Bun.serve (127.0.0.1), WebSocket, cycle scheduling + nightly backup
      main.ts                hub commands; the only place that reads env and wires real deps
    cli/
      client.ts              HubClient over fetch (the API, as any client sees it)
      commands.ts            one function per hgs command
      main.ts                argument parsing, --json, exit codes

  mod/                       the Herdr app mod: plain JS, run by Herdr, imports nothing from src/
    mod.json                 { "place": "right", "size": 340, "focusable": true }
    main.js                  View: screen routing, connection lifecycle, on_size_change
    lib/                     pure logic, no "herdr"/"gpui-kit" imports; unit-tested with bun test
      api.js                 REST calls with fetch
      live.js                WebSocket: token first, since=<seq> replay, backoff
      model.js               board state: apply events, filter, group by Status
      layout.js              breakpoints from {width, height}
      format.js              "synced 4 min ago", ids, counts
      tokens.js              semantic role → theme() token name (from pane-design.md)
      view.js                view models: what each component shows at each breakpoint
      agents.js              claim → live Herdr agent (host + terminal → agents() address)
      nav.js                 view stack, drafts, popup picks (one writer)
      placement.js           an issue's column (Needs you, Status, Archive) and the card drop
      asks.js                the Needs you card's view, the reply target, the hc send args and the 409 retry
      keys.js                key → action per view
    ui/                      render functions, one file per component in pane-design.md
    icons/                   16 px stroke SVGs not shipped by Herdr

  mod-header/                hgs-pane: a copy of Herdr's shipped `pane` header mod (Herdr 0.1.16, mod.clone);
                             installed as mods/hgs-pane; no Herdr updates. Imports nothing from mod/
    main.js                  Herdr's header as shipped, except on the Board tab's pane: its title bar
    lib/kind.js              pure: headerKind (board | default), boardBarView, paneButtons
    mod.json, *.svg          from the clone

  mod-agents/                hgs-agents: a copy of Herdr's `agents` mod (Herdr 0.1.16, mod.clone); installed as
                             mods/hgs-agents; no Herdr updates. Imports nothing from mod/
    main.js                  Herdr's Agents sidebar as shipped, plus a 2 px issue-progress bar under the name
    lib/progress.js          pure: rowBar (segments + tooltip from the shared runs and prefs keys)
    mod.json                 from the clone

  test/
    unit/                    src/shared, src/sync pure rules, store, auth, config
    integration/             real Bun.serve on port 0, :memory: SQLite, FakeGitHub; hgs spawned as a process
    mod/                     bun tests for mod/lib/*.js, plus contract.test.ts (below)
    mod-header/              bun tests for mod-header/lib/*.js; checks its shared keys match mod/lib/board-tab.js
    mod-agents/              bun tests for mod-agents/lib/*.js; checks its shared keys match mod/lib
    live/                    opt-in (HGS_LIVE=1) against the sandbox only
    fakes/                   fake-github.ts, clock.ts
    fixtures/github/         responses recorded once from the sandbox (Assigned.json hand-written until re-recorded)
    fixtures/store/          v2.sql: the v2 DDL, verbatim, for migration tests

  scripts/
    record-fixtures.ts       read-only, ≤ 15 points; refreshes test/fixtures/github
    link-mod.sh              copies mod/ to ~/.config/herdr-app/mods/herdr-gh-sync, mod-header/ to mods/hgs-pane
                             and mod-agents/ to mods/hgs-agents (.hgs-copy marker; --link symlinks), runs herdr-app check on each
    layout-transform.ts      pure: installPane (panel pane, Issues button block, 80 px; the mod re-fits it), setHeaderMod, setAgentsMod
    install-layout.ts        backs up, then applies both to main-issues.json; --restore-header puts `pane` back, --restore-agents puts `agents` back
    dev-hub.ts               the real hub on FakeGitHub (127.0.0.1:7418) for pane work; never calls GitHub

  sandbox/                   seed.py, state.json, README.md (the test repo and Project)
  docs/                      spec, spec changes, pane-design.md, this file, superpowers/plans/
```

## Module rules

Arrows mean "may import". Anything not listed may not.

| Module | May import |
| --- | --- |
| `src/shared` | nothing (only TypeScript types from `bun`) |
| `src/sync` pure rules | `src/shared` |
| `src/store` | `src/shared`, the `src/sync` pure rules (`fields.ts`, `needs.ts`, `plan.ts`), `bun:sqlite` |
| `src/sync/graphql.ts`, `scope.ts` | `src/shared`, `src/sync/github.ts`, `fetch` |
| `src/sync/cycle.ts`, `init.ts` | `src/shared`, pure rules, `src/store`, `github.ts` (interface only), `src/hub/events.ts` |
| `src/hub` | everything in `src/` except `src/cli` |
| `src/cli` | `src/shared` only; it reaches the hub through the API like any client |
| `mod/lib` | nothing (plain JS, `fetch` and `WebSocket` come from Herdr) |
| `mod/ui`, `mod/main.js` | `mod/lib`, `gpui-kit`, `gpui-base`, `herdr` |
| `mod-header/lib` | nothing (it copies the shared key names; `test/mod-header` checks them) |
| `mod-header/main.js` | `mod-header/lib`, `gpui-kit`, `gpui-base`, `herdr` |
| `mod-agents/lib` | nothing (it copies the shared key names; `test/mod-agents` checks them) |
| `mod-agents/main.js` | `mod-agents/lib`, `gpui-kit`, `gpui-base`, `herdr` |

- Nothing in `src/` sends a GraphQL mutation; `test/unit/readonly.test.ts` checks it.
- Time and GitHub are injected (`clock`, `GitHubClient`), so every test of the orchestration runs on `FakeClock` + `FakeGitHub` and makes no network calls.
- Only `src/hub/main.ts` and `src/cli/main.ts` read environment variables, files outside the store, or the real clock.
- Errors are the classes in `src/shared/errors.ts`; only `src/hub/api.ts` turns them into HTTP status codes, and only `src/cli/main.ts` turns them into exit codes.
- The mod can't load TypeScript from `src/`, so the API is the contract. `test/mod/contract.test.ts` checks that the routes and event type names `mod/lib/api.js` and `live.js` use are the ones `src/shared/types.ts` and `src/hub/api.ts` define.

## Read-only hub changes (Nov 27, 2026)

The read-only hub plan (`docs/superpowers/plans/2026-11-27-read-only-hub.md`) moves these paths.

**Deleted:**
- `src/sync/coalesce.ts`, `diff.ts`, `links.ts` (the three-way merge; `canonLink` and `linkKey` move to `fields.ts`), `markers.ts`, `guard.ts`, `reconcile.ts`
- `mod/lib/pr.js`, `mod/ui/editors.js`
- `test/unit/coalesce.test.ts`, `diff.test.ts`, `links.test.ts`, `markers.test.ts`, `guard.test.ts`
- `test/integration/reconcile.test.ts`, `test/integration/scope.test.ts` (the fetch cases move into the rewritten `cycle.test.ts`)
- `test/mod/edit.test.js`, `test/mod/pr.test.js`
- `test/fixtures/github/Items.json`, `Search.json`, `PullStatus.json`

**Added:**
- `src/sync/plan.ts`, `src/sync/needs.ts`, `src/store/drops.ts`, `mod/lib/placement.js`, `mod/lib/asks.js` (all pure; see the layout).
- Tests: `test/unit/plan.test.ts`, `needs.test.ts`, `readonly.test.ts`, `drops.test.ts`, `migrate.test.ts`, `store-needs.test.ts`; `test/integration/needs-api.test.ts`; `test/mod/placement.test.js`, `asks.test.js`.
- Fixtures: `test/fixtures/store/v2.sql` and `test/fixtures/github/Assigned.json`.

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

## Tools

| Tool | Used for |
| --- | --- |
| Bun (latest stable, `brew install oven-sh/bun/bun`) | runtime, `bun test`, `bun:sqlite`, `Bun.serve` |
| TypeScript (`bunx tsc --noEmit`) | type check; no build step, Bun runs `.ts` directly |
| `herdr-app check mod/`, `herdr-app shot` | the mod's load check and visual check |
| `gh` | only `scripts/record-fixtures.ts` and `sandbox/seed.py`; the hub itself uses `fetch` with its token |
| git | local repo, a commit per plan task; no remote unless asked |

No linter, formatter, bundler or framework. Add one only when a task needs it.

`package.json` scripts:

| Script | Runs |
| --- | --- |
| `test` | `bun test test/unit test/integration test/mod test/mod-header test/mod-agents` |
| `test:live` | `HGS_LIVE=1 bun test test/live` (asks first; budget-capped) |
| `typecheck` | `tsc --noEmit` |
| `check` | `typecheck`, then `test`, then `herdr-app check mod`, `mod-header` and `mod-agents` |
| `hub` | `bun bin/herdr-gh-sync serve` |
| `fixtures` | `bun scripts/record-fixtures.ts` |

## Files outside the repo

| Path | What | Written by |
| --- | --- | --- |
| `~/.config/herdr-gh-sync/config.json` (600) | `{ hubUrl, token }` for `hgs` and the mod | `hgs login`, `hgs config set` |
| `~/.config/herdr-gh-sync/hub.json` | repo, repoId, projectId, port 7417, dbPath, intervalMs | by hand, once |
| `~/.config/herdr-gh-sync/gh-token` (600) | GitHub token (or `GH_TOKEN`) | by hand; while testing `gh auth token` |
| `~/.local/share/herdr-gh-sync/hub.sqlite` | the store; `backups/` holds the nightly copy | the hub |
| `~/.config/herdr-app/mods/herdr-gh-sync` | copy of `mod/` | `scripts/link-mod.sh` |
| `~/.config/herdr-app/mods/hgs-pane` | copy of `mod-header/` | `scripts/link-mod.sh` |
| `~/.config/herdr-app/mods/hgs-agents` | copy of `mod-agents/` | `scripts/link-mod.sh` |
| `~/.config/herdr-app/layouts/main-issues.json` | the author's layout: panel pane, Issues button, `hgs-pane` header, `hgs-agents` sidebar | `scripts/install-layout.ts` (backs up first) |

The mod keeps each person's saved filters in its `localStorage`, and reads `config.json` with `readTextFile`.
It saves settings with `exec("hgs", ["config", "set", …])`, because a mod can write files only under `~/.config/herdr-app`.

## Conventions

- File names are lowercase, one word where possible, kebab-case otherwise. A test mirrors its module: `src/sync/plan.ts` → `test/unit/plan.test.ts`.
- One responsibility per file. Split a file when it passes about 400 lines.
- Every behavior lands test-first (superpowers:test-driven-development), with one commit per plan task.
- `bun run check` passes before every commit.
