# herdr-gh-sync

An issue hub per GitHub repo, with a native Herdr pane and a CLI.

Each hub is a read-only window onto your own work in one repo (and its GitHub Project, if it has one). Every 5 minutes it reads the issues assigned to its own login (open, plus closed in the last 30 days), with their comments, native links and Project Status. It never writes to GitHub. GitHub stays the source of truth, and agents keep working with issues their own way.

People use the Herdr pane and agents use the `hgs` CLI, and both talk only to the hub. Clients never call GitHub themselves, so API use stays at a few points per cycle.

The board has a column for each Status option of the Project, plus two local ones:
- **Needs you** (first): issues where an agent asked something with `hgs ask`, or whose agent's terminal is blocked.
- **Archive**: issues that reached Done before today. **Done** shows only today's.

Notes (questions, answers, comments) are local too. They live only in the hub and show in the issue's timeline with a "local" tag.

Any GitHub repo opened in a Herdr Space can be synced. You turn a repo on from the pane (or with `hgs repo on owner/name`); it then gets its own hub process with its own port, store and token, listed in the registry (`~/.config/herdr-gh-sync/hubs.json`). Spaces of the same repo share its hub. A hub drops anything that comes back from another repo (`ScopedGitHub` in `src/sync/scope.ts`).

## What's in the repo

| Part | Where | What it does |
| --- | --- | --- |
| **Hub** | `src/hub`, `src/sync`, `src/store`, `src/shared`; started by `bin/herdr-gh-sync` | A long-running server with a REST API, live events over WebSocket and a SQLite store. A loop reads from GitHub every 5 minutes, and once a night it backs up the store (nothing else). It never writes to GitHub. |
| **`hgs` CLI** | `src/cli`; started by `bin/hgs` | The client for people and agents: list and show issues, ask (`ask`), add local notes (`note`), clear the Needs you flag after an answer given in the terminal (`resume`), claim (`start`/`stop`), launch an agent on an issue, report progress (`step`), and start reviewers. |
| **Issues pane** | `mod/` | A Herdr app mod docked in the right panel, with a list, a board and a table, plus a read-only issue page that answers asks, local branch state and the agents running on each issue. |
| **`hgs-pane`** | `mod-header/` | A copy of Herdr's `pane` header mod (Herdr 0.1.16), changed only on the Board tab's pane. |
| **`hgs-agents`** | `mod-agents/` | A copy of Herdr's `agents` sidebar mod (Herdr 0.1.16), plus a 2 px progress bar for each agent's issue. |
| **Scripts** | `scripts/` | One-time setup (`setup.sh`), starting and stopping hubs (`start.sh`, `stop.sh`), installing the mods and the layout, running a fake hub for pane work, and recording test fixtures. |
| **Sandbox** | `sandbox/` | The test repo, the Project ids and the seed scripts (Python 3, stdlib, calling `gh`). |
| **Tests** | `test/` | Unit, integration and mod tests (no network), plus opt-in live tests. |
| **Docs** | `docs/` | The spec, the design, the project structure and the build plans (see [Docs](#docs)). |

```
 Herdr pane (mod/)  ─┐                                   ┌─ GitHub GraphQL API
 hgs CLI (agents)   ─┼─ REST + WebSocket ─ hub per repo ─┤   (read-only, one token, 5-minute cycle)
 other people       ─┘    127.0.0.1:<port from hubs.json> └─ SQLite store per repo
```

The hub only reads. A card's column is its GitHub Status, and a move made on GitHub shows within one cycle. Needs you and Archive are local and never reach GitHub.

## What it uses

There are no runtime npm dependencies, frameworks, linters or bundlers.

| Tool | Used for |
| --- | --- |
| [Bun](https://bun.sh) 1.4+ | Runtime and test runner. The hub uses `Bun.serve` (HTTP and WebSocket), `bun:sqlite` (the store) and `bun test`. Bun runs `.ts` directly, so there's no build step. |
| TypeScript | Type checking only (`tsc --noEmit`). `typescript` and `@types/bun` are the only dev dependencies. |
| GitHub GraphQL API | Called with plain `fetch` from `src/sync/graphql.ts`, the only code that talks to `api.github.com`. |
| [`gh`](https://cli.github.com) | Provides the token while testing (`scripts/run-hub.sh`), and runs the fixture and sandbox scripts. |
| Herdr app 0.1.16+ and `herdr-app` | Runs the mods. They are plain JS on Herdr's `gpui-kit`, `gpui-base`, `herdr` and `websocket` modules. `herdr-app check` is the mods' load check. |
| Python 3 | Only the sandbox seed scripts. |

### Prior art and credits

- **[shepherdr](https://github.com/eliasstravik/shepherdr/tree/b2797aaa5d0e8bf7f733ffaeed1bfe8fb52ba6ce)** (v3.1.44, MIT) was read for reference and not run. Its `service/` (a Bun web server with login) is the model for the hub, and its `mods/tasks` panel is the model for the pane.
- **Herdr's `pane` and `agents` mods** are the base of `mod-header/` and `mod-agents/`, cloned with `mod.clone`.
- **[Lucide](https://lucide.dev)** (ISC): the pane's new icons are drawn in Lucide's style to match Herdr's shipped icons.

## Quick start

```sh
git clone <this repo> ~/Projects/herdr-gh-sync
cd ~/Projects/herdr-gh-sync
scripts/setup.sh        # once: tools, GitHub login, hgs on your PATH, the registry, Herdr pane
```

Then quit and reopen Herdr, open a repo in a Space and turn it on in the pane. Its hub starts on its own: the first start imports your issues. Without the pane:

```sh
hgs repo on owner/name  # adds it to the registry and starts its hub
cd ~/code/name && hgs list
```

| Script | Does |
| --- | --- |
| `scripts/start.sh [owner/name]` | Starts the hub of every repo that is on (or just that one) and waits until each answers. Running hubs are left alone. |
| `scripts/start.sh --restart [owner/name]` | Restarts them, for example after pulling new code. |
| `scripts/stop.sh [owner/name]` | Stops them. Stores are kept. |
| `scripts/setup.sh --no-herdr` | Sets up only `hgs`, without the Herdr mods and layout. |

`setup.sh` is safe to re-run, because every step checks first and skips what's already done. Here's what it does:
- installs Bun, `gh` and git with Homebrew if they're missing
- asks `gh` for the `project` scope
- links `~/.local/bin/hgs` to the **main checkout**'s `bin/hgs`, never a worktree (run from a worktree, it says so and links the main checkout)
- reads the registry, which migrates an older `hub.json` (and `config.json`'s token) into `hubs.json`
- installs the mods and the `main-issues` layout

It no longer writes `hub.json`, imports or creates users: each hub imports on its first start and makes the registry's token its admin token.

Both `start.sh` and the pane go through `hgs hub start`. Inside Herdr it runs the hub in a detached terminal labelled `app=herdr-gh-sync-hub` and `repo=owner/name`; `hc read <t>` shows its log. Without Herdr it uses `nohup`, with a pid file and a log per repo in `~/.local/state/herdr-gh-sync/` (`owner__name.pid`, `owner__name.log`).

The steps below are the same setup done by hand.

## Manual setup

These steps set up everything on one machine: the hub, `hgs` and the Herdr pane. Paths are the defaults.

### 1. Install the tools

```sh
brew install oven-sh/bun/bun gh
gh auth login                      # the account that owns, or can write to, the repo and Project
gh auth refresh -s project         # the hub needs the "project" scope as well as "repo"
```

Install the Herdr app as well, and check that `herdr-app --version` works in a terminal.

### 2. Get the code and check it

```sh
git clone <this repo> ~/Projects/herdr-gh-sync
cd ~/Projects/herdr-gh-sync
bun install                        # dev dependencies only (typescript, @types/bun)
bun run check                      # tsc, every offline test, and herdr-app check on the three mods
```

### 3. Turn a repo on

```sh
ln -s ~/Projects/herdr-gh-sync/bin/hgs ~/.local/bin/hgs   # the main checkout, never a worktree
hgs repo on owner/name [--project <PVT_…|none>] [--no-start]
```

`hgs repo on` adds the repo to the registry, `~/.config/herdr-gh-sync/hubs.json` (mode 600, written only by `hgs`):

```jsonc
{
  "version": 1,
  "sleepAfterMin": 30,               // 0 = never; a hub sleeps after this long unused while Herdr is open
  "repos": {
    "owner/name": {
      "answer": "on",                // "on" | "off" | "never"
      "repoId": "R_kg…",             // from a GitHub lookup; null until known
      "port": 7420,                  // the lowest free one from 7420 up, fixed once assigned
      "dbPath": "~/.local/share/herdr-gh-sync/repos/owner__name/hub.sqlite",
      "token": "hgs_…",              // the admin token of this hub's local user
      "project": null,               // null = not chosen, "none", or { "id": "PVT_…", "number": 4, "title": "…" }
      "answeredAt": "2026-11-30T…Z"
    }
  }
}
```

With `project` null the hub uses the repo's one linked Project, if it has exactly one. `"none"` runs without a Project: no Status column, only Open, Done and Archive. Change it with `hgs repo project owner/name <PVT_…|none>`.

#### What the hub reads

The hub only fetches the issues assigned to the GitHub login it runs as.
- **Open issues, plus issues closed in the last 30 days**, with title, body, labels, assignees, comments, native links (parent, sub-issues, blocked by, blocking, relates to) and the Project Status.
- **Nothing else.** Linked PRs and the other Project fields aren't read. Other people's issues are never fetched.
- **Links to other people's issues** show as `#number` only.
- **Unassigned issues leave cleanly.** An open issue that drops out of both searches (open, and closed since the last cycle) is hidden on that cycle, with no extra read; its last copy stays in the store, hidden, in case it comes back. A claimed issue (`hgs start`) stays until `hgs stop`. Closed issues leave the store for good 30 days after they closed.
- **With a bot token, the login is the bot's.** A bot account's own login is rarely assigned to anything.

**GitHub token.** The hub takes `GH_TOKEN` from the environment, or reads `~/.config/herdr-gh-sync/gh-token` (mode 600). `scripts/run-hub.sh` sets `GH_TOKEN` from `gh auth token`, so you don't need a token file.

### 4. Start, stop and list hubs

```sh
hgs hub start owner/name     # idempotent; waits up to 30 s for the port
hgs hub stop owner/name
hgs hub restart owner/name   # new code, and a fresh gh auth token (after gh auth refresh -s project, gh auth login)
hgs hubs                     # every repo: answer, port, running, state (no state while running: an older hub)
hgs repo off owner/name      # stops its hub; the store is kept (repo never: don't ask again)
```

`hgs hub start` reports `started: true` only once the port answers. When the process exits or stays quiet for 30 s it prints `started: false` with an `error` (the log's last lines without Herdr) and exits 1.

A hub can also run in the foreground: `scripts/run-hub.sh serve --repo owner/name`. It logs JSON lines and runs until it gets Ctrl-C or SIGTERM. The first serve on an empty store imports the board. One cycle by hand: `scripts/run-hub.sh sync run --repo owner/name` (`--json` prints the report on one line). `hgs sync status` shows the last cycle.

### 5. Users

The registry's token is the hub's admin user (your GitHub login): `hgs` and the pane use it. For other people and agent machines:

```sh
hgs user add <github-login> --role write [--owner <person>] --repo owner/name
```

It prints the hub token **once**. Roles are `read`, `write` and `admin`. On an agent machine without a registry, `hgs login http://<host>:<port> <token>` saves the hub in `config.json`.

### 6. Use `hgs`

`hgs` finds its hub: `--repo owner/name`, else the git `origin` of the current folder looked up in the registry, else (outside a GitHub checkout, or on a machine with no registry) `config.json`'s `hubUrl` and `token`. In a checkout of a repo that is off, never or not in the registry it stops with `hgs sync is off for owner/name: turn it on in the pane or run hgs repo on owner/name`. Every request carries `x-hgs-client: cli`, which wakes a sleeping hub.

Run `hgs ask <id> "<text>" [--option <choice>]…` to flag an issue as waiting on you (it stores the text as a local note, and each `--option` is an answer you can pick in the pane). Run `hgs note <id> "<text>"` to add a local note. Once you've answered in the agent's terminal, `hgs resume <id>` clears the Needs you flag (on an issue that isn't flagged it prints `nothing was waiting on #<n>`). Put `--` before text that holds `--words`: `hgs ask 12 -- use --force?`. The commands `hgs new`, `edit`, `comment` and `link` are gone, because the hub no longer writes issues. Use GitHub for that.

Run `hgs` with no arguments to see every command, and add `--json` for machine-readable output. The pane runs `hgs repos scan <folder>…`, `hgs repo on|off|never|project`, `hgs hub start|stop|restart`, `hgs hubs`, `hgs config set sleepAfterMin <0|10|20|30|60>` and `hgs config set chooseReposShown true` (after it has shown Choose repos once) with `--json`.

Defaults for starting agents can be changed with `hgs config set`. For example, `hgs config set launch.argv '["claude"]'` picks the program. The keys are `launch.program`, `launch.argv`, `launch.name`, `launch.prompt`, `launch.base` and `reviewPrompt` (in `config.json`), and `sleepAfterMin` (in the registry). With nothing set, ▶ Start with agent runs Claude.

### 7. Install the Herdr pane

```sh
scripts/link-mod.sh                  # copies mod/, mod-header/ and mod-agents/ into ~/.config/herdr-app/mods
```

This installs three mods: `herdr-gh-sync` (the pane), `hgs-pane` and `hgs-agents`, and runs `herdr-app check` on each one. **Re-run it after every change to a mod**, because Herdr runs the copies, not the repo. Herdr's hot reload doesn't follow symlinks, so `--link` installs, but edits made after that won't show up.

The new mods dock only into a **personal** layout, because Herdr replaces its shipped layouts (`main`, `terminals`, `win98`) at start:

```sh
herdr-app do layout.clone '{"name":"main","as":"main-issues"}'   # once; switches to the clone (palette: Duplicate layout)
bun scripts/install-layout.ts                                     # adds the pane, hgs-pane and hgs-agents; backs up first
```

Quit and reopen Herdr afterwards. After a live reload, the copied mods stop handling commands until Herdr restarts.

To undo:

| To get back | Run |
| --- | --- |
| Herdr's own pane header | `bun scripts/install-layout.ts --restore-header` |
| Herdr's own Agents sidebar | `bun scripts/install-layout.ts --restore-agents` |
| The stock layout | `herdr-app do layout.switch '{"name":"main"}'` |

The pane is read-only toward GitHub: issues open on GitHub for editing. The pane's gear opens its Settings: the hub URL, the token and the connection state. It saves changes through `hgs config set`, because a mod can only write files under `~/.config/herdr-app`.

## Upgrading to per-repo hubs

The first `hgs` command after the upgrade (or `scripts/setup.sh`) finds no `hubs.json` and migrates the old single hub: one entry, on, with `hub.json`'s repo, port (7417), store, repoId and Project, and `config.json`'s token. `hub.json` and `config.json` stay where they are; the hub no longer reads `hub.json`. Restart it with `scripts/start.sh --restart`.

## Upgrading to the read-only hub

The first start of this version migrates the store to schema v3.
1. It copies the store to `backups/hub-pre-v3.sqlite` next to it.
2. It drops unpushed work: pending changes and comments, hub-born `L-<n>` issues never pushed to GitHub, and conflicts. A hub-born issue that was pushed is kept under its GitHub number.
3. It prints what it dropped.
4. The first cycle after it reads each issue the searches still list in full once (about a point per 10 issues), and closed issues older than 30 days leave the store.

Anything you still need from those, copy it to GitHub from the backup first.

## Working on it

| Command | Does |
| --- | --- |
| `bun run check` | Runs typecheck, then the tests, then `herdr-app check` on all three mods. Run it before every commit. |
| `bun run test` | Runs unit, integration and mod tests. They use `FakeGitHub` and `FakeClock` and make no network calls. |
| `bun run typecheck` | Runs `tsc --noEmit`. |
| `bun run test:live` | Runs live tests against the sandbox (`HGS_LIVE=1`). They spend real GitHub points, so ask first. |
| `bun scripts/dev-hub.ts` | Starts a real hub on `FakeGitHub` at `127.0.0.1:7418`, with a temp store and a cycle every 20 s. It's for pane work and never reads a GitHub token. `--store <dir>` keeps the store and tokens across restarts. |
| `bun run fixtures` | Records GraphQL fixtures from the sandbox with `gh`. |

Module rules (what may import what), the file layout and every config file are in `docs/project-structure.md`. The short version:
- Pure sync rules live in `src/sync` and do no I/O.
- Only the two `main.ts` files read the environment or the real clock.
- The mods import nothing from `src/`; the hub API is the contract, and `test/mod/contract.test.js` checks it.

## Files outside the repo

| Path | Holds | Written by |
| --- | --- | --- |
| `~/.config/herdr-gh-sync/hubs.json` (600) | The registry: each repo's answer, port, store, token and Project; `sleepAfterMin` | `hgs` only |
| `~/.config/herdr-gh-sync/hub.json` | The old single hub's config; read only by the migration | Older versions |
| `~/.config/herdr-gh-sync/config.json` (600) | Launch settings; `hubUrl` and `token` for machines without a registry | `hgs login`, `hgs config set` |
| `~/.config/herdr-gh-sync/gh-token` (600) | The GitHub token, if `GH_TOKEN` isn't set | You |
| `~/.local/share/herdr-gh-sync/repos/<owner>__<name>/hub.sqlite` | A repo's store, with nightly copies in `backups/` (the migrated hub keeps `~/.local/share/herdr-gh-sync/hub.sqlite`) | Its hub |
| `~/.local/state/herdr-gh-sync/<owner>__<name>.{pid,log}` | A hub started without Herdr | `hgs hub start` |
| `~/.config/herdr-app/mods/{herdr-gh-sync,hgs-pane,hgs-agents}` | The installed mod copies | `scripts/link-mod.sh` |
| `~/.config/herdr-app/layouts/main-issues.json` | The personal layout with the pane | `scripts/install-layout.ts` |

## Docs

| Doc | Holds |
| --- | --- |
| `docs/HANDOFF.md` | The current state, what's running and the decisions still open. Start here. |
| `docs/herdr-gh-sync-spec.md` | The product spec: sync rules, field mapping, API, costs and acceptance criteria |
| `docs/spec-changes-2026-11-19.md` | The decisions taken on 19 Nov |
| `docs/project-structure.md` | Layout, module rules, tools and scripts |
| `docs/pane-design.md` | The pane's design source of truth |
| `docs/superpowers/specs/`, `docs/superpowers/plans/` | The design spec and build plan for each feature |
| `sandbox/README.md` | The test repo, the Project and their ids |

## License

Copyright 2026 Tiago-0liveira. Licensed under the [Apache License, Version 2.0](LICENSE).
