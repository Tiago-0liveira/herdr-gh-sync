# herdr-gh-sync — Spec

Nov 19, 2026 · @Tiago Oliveira

herdr-gh-sync is an issue hub on the VPS: a full mirror of one GitHub Project that people and agents use instead of GitHub. A herdr pane and a CLI talk to the hub's own API, changes show to every client at once, and the hub syncs both ways with GitHub every 5 minutes. Clients never call GitHub, which is where the API saving comes from.

Decided on 19 Nov: the hub has its own API and CLI, not a GitHub-compatible one; the hub wins conflicts; shepherdr is a reference only. GitHub writes go through one token, the author's own login while testing and a bot account later. Every issue on the board is mirrored. This replaces the draft's plan to sync into herdr-projects task files.

Decided later on 19 Nov: real GitHub issues, not draft items. The pane is a native Herdr mod with full editing and no sync button. Agents claim their issue with `hgs start`. Bun and SQLite. One hub token per person and one per agent machine. The bot account and the private network wait for the real server. The names stay. In the test, agents use `hgs` only inside the test worktree, and only once the author orders the implementation.

Test setup, decided 19 Nov: a private sandbox repo and Project under the author's account, with 25 to 40 synthetic issues; the real board is never written to. The hub URL and token are set in the pane's settings and one file shared with `hgs`. The code lives in `~/Projects/herdr-gh-sync`. Polling only for now.

## Goals and non-goals

**Goals**

- The hub holds the Project's issues assigned to its scope, with all fields, comments and links. The scope defaults to the hub's own GitHub login (`hub.json` `assignees`; `"all"` holds every issue). On the team's production board, every issue would be about a thousand (assigned-only sync, 24 Nov: `docs/superpowers/plans/2026-11-24-assigned-only-sync.md`).
- People and agents do every issue action through the hub: list, read, create, edit, move status, assign, label, comment and link.
- A change made in the hub shows in every connected client at once. It reaches GitHub within one cycle (5 minutes plus run time).
- A change made on github.com reaches the hub within one cycle, so the website keeps working for anyone who still uses it.
- Clients make zero GitHub API calls. The hub's own reads stay small enough to fit one token's budget.
- No manual steps once the hub runs.

**Non-goals**

- A GitHub-compatible API. `gh` and existing scripts cannot point at the hub.
- More than one Project per hub.
- Real-time sync with GitHub (webhooks). Polling every 5 minutes is the accepted latency for now; webhooks for the real server are open question 2.
- Pull requests, reviews, Actions and code. They stay on GitHub, and PRs appear in the hub only as links.
- Starting or stopping agents, or syncing their output. Issues are not imported into shepherdr's herdr-task, and no agent is spawned per open issue.
- Exposing the hub to the public internet.

## Architecture

&#91;embedded content: architecture · clients, the VPS hub, GitHub\]

Panes and the CLI talk only to the hub API. The sync worker is the only part that calls GitHub, once every 5 minutes, and all of it runs as one process on the VPS.

## Data model and identity

The hub keeps its own store and keys every issue by its GitHub node id. It needs no `Herdr ID` field: it already knows each issue's GitHub ids. `#PATH_DECISION` SQLite for v1: one file and one writer process, enough for about 1,000 issues and a few users. Postgres is the alternative if the hub ever runs more than one process.

| Table | Holds |
| --- | --- |
| `issues` | Node id, repo, number, title, body, open/closed and reason, author, assignees, labels, milestone, issue type, timestamps |
| `items` | Project item id, archived flag, and every Project field value (`Status`, `Priority`, `Size`, `Estimate`, `Iteration`, dates, `Worker`, `Created by`) |
| `comments` | GitHub comment id, author, body, timestamps, deleted flag, and the hub user who wrote it |
| `links` | Parent / sub-issue, blocked-by, relates-to, and PRs that close the issue |
| `base` | The last value both sides agreed on, per issue and field: the base of the three-way diff |
| `changes` | The push queue: issue, field, new value, hub user, time, and state (`pending`, `pushed`, `failed`) |
| `history` | Every change with who made it, from the hub or from GitHub |

- **Issues born in the hub** get a local id `L-<n>` and show as pending until their first push returns a number. Their body carries a hidden `<!-- hub:L-<n> -->` marker, so a push retried after a crash finds the issue instead of creating a duplicate.
- **First import.** `init` reads every Project item, then each issue's comments past the first 100. It writes nothing to GitHub.
- **Losing the store** costs only changes not yet pushed: a fresh `init` rebuilds the rest from GitHub. Nightly backups cover that gap.

## Hub API, CLI and users

The hub serves its own small JSON API plus a live event stream, and a CLI wraps the API for agents and scripts. Every write lands in the store at once, is broadcast to connected clients, and joins the push queue. Each issue carries a version number. A PATCH with a stale version is refused with 409 and the current issue, so two hub users never overwrite each other silently.

| Endpoint | Does |
| --- | --- |
| `GET /issues?status=&assignee=&label=&worker=&q=` | List and filter, served from the store |
| `GET /issues/:id` | One issue with its fields, comments and links |
| `POST /issues` | Create; returns `L-<n>` until GitHub assigns a number |
| `PATCH /issues/:id` | Title, body, open/closed, Project fields, labels, assignees, `Worker` |
| `POST /issues/:id/comments` · `PATCH` / `DELETE /comments/:id` | Comment; edit or delete your own |
| `POST` / `DELETE /issues/:id/links` | Blocked-by, relates-to, parent / sub-issue |
| `GET /events` | Live stream of every change over WebSocket, for panes and hgs events; the client sends its token as the first message |
| `GET /sync` · `POST /sync/run` | Last cycle, queue length, errors, budget; run a cycle now (admin) |

**CLI** (`hgs` for now; the name is open). It mirrors the API: `hgs list`, `hgs show 123`, `hgs new`, `hgs edit 123 --status "In progress"`, `hgs comment 123 "…"`, `hgs link 123 --blocked-by 98`, `hgs sync status`. Every command takes `--json`. Agents switch from `gh issue …` to `hgs`; PR work stays on `gh`.

**Agent claims.** An agent runs `hgs start 123` when it begins an issue. The hub sets Worker to the agent's machine/agent name, taken from its machine token, and moves the issue to In progress. `hgs stop 123` clears the claim, and every pane shows the change at once.

**Users.** Each person and each agent has its own hub token, issued by an admin and stored with `hgs login`. The hub records who made every change. Each token carries a role (read, write or admin) and can be revoked at once. `#EXPORT_CRITICAL` A request without a valid token is refused, since the hub acts on GitHub with a write token.

**Attribution on GitHub.** All GitHub writes use one token: the author's own login while testing, a bot account later. GitHub therefore shows that account as the actor. The hub keeps the real person in three places:

- comments posted from the hub start with `**@<login> via hub:**`; an agent's comment credits its machine token's owner and names the agent: `**@<owner> via hub (<machine/agent>):**`. The prefix is a real @-mention, so a person's hub name is their GitHub login and a machine token carries its owner's login; the hub refuses any other name (decided 19 Nov)
- issues created in the hub get the Project text field `Created by` = the hub user
- the hub's `history` table holds who changed every field

## herdr pane

The pane is a native Herdr mod, built after shepherdr's `mods/tasks` panel. Each person's mod connects to the same hub with their hub token and stays live through `GET /events`. It never talks to GitHub and has no sync button: the hub's 5-minute cycle does the syncing, and the pane only shows its state.

- **Board.** One column per `Status` option, in the board's own order, with counts.
- **Filters.** Assignee, label, worker, text search; saved per person.
- **Issue view.** Body, fields, comments, links and linked PRs, all editable inline except PRs.
- **Create and comment.** New issues and comments from the pane.
- **Sync state per issue.** Synced, Pending (a hub change not yet on GitHub), Conflict (GitHub's value was overwritten; see its comment) or Error, with how long ago the issue last matched GitHub, e.g. `synced 4 min ago`.
- **Cycle header.** Last cycle time, next cycle, changes waiting and errors. Shown only; nothing in the pane starts a cycle.
- **My agents.** Each of your agents (Worker = machine/agent) with the issue it claimed and since when. Other people's agents show on their issue cards.

**How the mod reaches the hub.** The mod is a Herdr app mod: `main.js` and `mod.json` in `~/.config/herdr-app/mods/herdr-gh-sync/`, docked on the right. The app's mod docs (`~/.config/herdr-app/AGENTS.md`) say: "Mods are trusted code: commands and network access (including `fetch`) are unrestricted." The mod calls the hub's REST API with `fetch`, and gets live changes over the app's `websocket` module, because `fetch` returns whole responses only. WebSocket credential headers are refused, so the mod sends its hub token as the first message.

**Settings.** Herdr's Settings window has no section for mods, so a gear in the pane shows the hub URL, token status and connection. Both values live in one file shared with `hgs`, `~/.config/herdr-gh-sync/config.json`, which `hgs login` writes. The mod reads that file directly and saves changes through `hgs config set`, because a mod can write files only under `~/.config/herdr-app`.

shepherdr is the reference throughout, under its MIT license. Its `service/` is a Bun web server with login (`auth.ts`) served from an always-on machine over a tailnet, which is the shape of the hub server.

## Field mapping and comments

Every field syncs both ways, and the hub wins only when both sides changed the same field in one cycle. The hub never couples fields on its own: closing an issue doesn't move `Status`, because the board's own workflows already do what the team set up. Today 2 open issues sit in `Done`.

| Field | GitHub | Direction | Notes |
| --- | --- | --- | --- |
| Title, body | Issue | Both | Markdown unchanged; CRLF → LF before diffing |
| Open / closed, reason | Issue `state`, `stateReason` | Both | Duplicate closes keep `duplicateIssueId` |
| `Status`, `Priority`, `Size`, `Estimate`, `Iteration`, start and target dates | Project fields | Both | Values are checked against the board's current options |
| Labels, assignees, milestone, issue type | Issue | Both | Assignees must be GitHub users with repo access |
| Parent / sub-issues, blocked-by, relates-to | Native links | Both | `addSubIssue`, `addBlockedBy`, `addRelatesTo` and their removes |
| Linked PRs | `closedByPullRequestsReferences` | GH → hub | Read-only in the hub |
| Author, created, updated | Issue | GH → hub | Read-only |
| `Worker` | New Project text field | Hub → GH | `machine/agent`, set by the CLI an agent runs |
| `Created by` | New Project text field | Hub → GH | Hub-born issues only; for the rest, the author is the creator |

`init` creates only the two new text fields and never changes existing options.

**Comments**

- **From the hub.** Queued and posted at the next cycle as `**@<login> via hub:** …` (an agent's: `**@<owner> via hub (<machine/agent>):** …`), ending with `<!-- hub:c<id> -->`. The marker stops a retried post from doubling, and the returned GitHub id is stored.
- **From GitHub.** Each cycle reads the last 100 comments of every changed issue; longer threads page.
- **Edits and deletes.** A person can edit or delete their own hub comments, and the hub pushes it. A deletion on GitHub marks the hub copy deleted but keeps it.
- **Mentions.** `@login` passes through, so GitHub notifies that person.
- **Agents are not notified** of new comments. Pushing comments into a running agent is left out for now.

## Sync loop and conflict rules

A cycle runs every 5 minutes inside the hub, and an admin can start one early. Pulls are incremental: the hub only reads what changed since the last cycle.

1. **Budget.** Read the token's GraphQL budget. Below 10% the cycle pauses; clients keep working on the store and the queue waits.
2. **Pull changed items.** Project items with `query: "updated:>=<day before the last pull>"`. The filter works by whole day: today it returned 34 of 1,027 items, so each cycle re-reads up to two days of changes (covering the filter's unverified timezone), and the diff skips the unchanged ones.
3. **Pull changed issues.** Search `repo:<repo> is:issue updated:>=<last pull time minus 10 minutes>` catches edits and comments, at 1 point a query. Search is indexed asynchronously, so each window overlaps the last by 10 minutes. `#PLAN_UNCERTAINTY` It's unverified which timestamp moves for which change, so running both covers either case.
4. **Fetch details** of only those issues by node id, then run a three-way diff per issue and field.
5. **Push** the queue, coalesced per field: only the latest value goes, and a value back at its base drops out. New issues go first (create, add to the Project, then set fields; GitHub can't add and update an item in one call). One mutation at a time, at least 1 second apart.
6. **Settle.** The base updates per field once GitHub acknowledges. A failed push stays queued with its error and shows in the pane.
7. **Broadcast** pulled changes to every connected client.

Once a night, a **full reconcile** reads every page. That catches what an incremental pull can't see: deleted issues and comments, removals from the Project, and transfers.

| Case | Result |
| --- | --- |
| Same field changed in the hub and on GitHub since base | Hub wins. GitHub's value goes into one comment, `Overwritten by hub; GitHub had: …` |
| Field changed only on GitHub | Flows into the hub |
| Links changed on both sides | Union of both, then each side's explicit removals |
| Issue deleted, transferred out or removed from the Project | Leaves the board view and stays in `history`. Its queued changes fail with that reason. Re-adding it brings it back |

**Guard.** If one cycle would push more than 20 closes, deletions or Project removals, that group is held. The same applies when a reconcile finds more than 20 issues gone. It waits for an admin to confirm with `hgs sync run --force`.

## GitHub API cost

An incremental cycle costs about 3 points, roughly 36 an hour, against 5,000 an hour for one token. Re-reading the whole board every cycle would cost about 1,050 an hour. Numbers are GitHub dry runs against the team's production board on 19 Nov.

| Query | Cost (points) |
| --- | --- |
| Scan items changed today: ids and timestamps, up to 100 | 1 |
| Search issues changed since the last pull, up to 50 | 1 |
| Full details (fields, labels, 100 comments, links, PRs) for 10 issues | 1 |
| The same for 50 issues | 7 |
| One full board page, 100 items with details (the reconcile reads 11) | 8 |

- **Reads.** Clients cost nothing. A normal cycle is two scans plus details for the few issues that really changed: about 3 points. The nightly reconcile adds about 88.
- **Writes** are not saved the same way: each real change is still one mutation. Coalescing removes the repeats, so five edits to one field in a cycle become one write.
- **The shared ceiling is writes.** GitHub allows 80 content-creating requests a minute and 500 an hour per account, and everything goes through one token. While testing, that token is also the author's own `gh` budget.

## Failure handling and deployment

When GitHub is unreachable, the hub keeps serving and queueing, and every connected pane shows it. That replaces the draft's desktop notification: everyone working sees the same banner.

- **GitHub down.** Panes show "GitHub sync paused since \<time>, \<n> changes waiting". The queue drains in order when GitHub answers again.
- **Crash safety.** Every store write is one transaction, and the queue survives restarts. Creates and comments are idempotent through their markers (`L-<n>`, `c<id>`), so a retried push never doubles.
- **Running it.** A long-running systemd service on the VPS. systemd is Linux's service manager: it starts the hub at boot, restarts it after a crash, and keeps its logs. The 5-minute loop runs inside the hub, so no timer is needed.
- **Network.** `#EXPORT_CRITICAL` No public port. In the test the hub listens on localhost on one machine, and a second person reaches it through an SSH tunnel (`ssh -L`). Clients read the hub URL from config, so moving to the real server changes only that URL. The private network for the real server is chosen then.
- **Token.** One file with mode 600 on the VPS, or `GH_TOKEN` in the environment. While testing it is the author's own login; later, a bot account with write access to the repo's issues and the org Project.
- **Logs.** JSON lines to journald, one per pushed or pulled change. `hgs sync status` prints the last cycle, queue length, errors and budget left.
- **Dry run.** `hgs sync run --dry-run` prints the planned pushes and sends nothing. Use it for the first run against the real board.
- **Backups.** A nightly copy of the store.

## Test setup

The test never writes to the production board: everything runs against a sandbox the author owns.

- **Sandbox.** A private repo and Project under the author's account, configured as the hub's only repo and Project. The hub refuses any other repo or Project, since the author's token can also write to the real board.
- **Data.** 25 to 40 synthetic issues: an epic with its stories and issues, a few sub-issues, cross-references, comments and mentions. Mentions name only the author's own login, so nobody else is notified.
- **Hub.** Runs on localhost on the author's machine and polls every 5 minutes.
- **Code.** `~/Projects/herdr-gh-sync` holds the hub, `hgs` and the mod; the mod folder is linked into `~/.config/herdr-app/mods/`.
- **Agent.** Works in a worktree of the sandbox repo on small test tasks and claims sandbox issues with `hgs start`. Its `hgs` instructions apply only in that worktree, and only once the author orders the implementation.

## Acceptance criteria

v1 is done when each check passes against a throwaway test Project, then once with `--dry-run` against the real board. The convergence test: two cycles in a row with no outside changes push nothing.

- [ ] `init` imports every item, and issue, comment and link counts match GitHub. It sends no write.
- [ ] The hub refuses to read or write any repo or Project other than the configured sandbox.
- [ ] A change made in one pane shows in a second connected pane within 2 seconds, and on GitHub within one cycle.
- [ ] Each issue in the pane shows its sync state and how long ago it last matched GitHub. An issue edited in the pane shows Pending until the next cycle pushes it, then Synced.
- [ ] After `hgs start 123` on an agent machine, every connected pane shows that machine/agent on issue 123 within 2 seconds.
- [ ] A change made on github.com shows in the hub within one cycle.
- [ ] The same field edited on both sides in one cycle: the hub's value wins, and exactly one `Overwritten by hub` comment holds GitHub's.
- [ ] Five edits to one field within a cycle send one mutation.
- [ ] An issue created in the hub becomes exactly one GitHub issue, even if the hub is killed mid-push.
- [ ] A hub comment is posted once and shows `via hub` with the person's name.
- [ ] With GitHub unreachable, the hub keeps accepting changes and panes show the paused banner. The queue drains on recovery.
- [ ] A normal incremental cycle costs 5 points or less.
- [ ] A cycle that would close or remove more than 20 issues holds them until `--force`.
- [ ] A request without a valid hub token, or a PATCH with a stale issue version, is refused.
- [ ] Unit tests cover the three-way diff, coalescing, every conflict row and marker dedupe.

## Changes from the draft

A teammate's 18 Nov draft synced GitHub into the herdr-projects task files. This spec keeps its sync rules but puts an issue hub on the local side.

| Area | Draft | Now |
| --- | --- | --- |
| Local side | herdr-projects task files on the hub | The hub's own store and API |
| Who uses it | Herdr agents, through the task files | People and agents, through a herdr pane and a CLI, several at once |
| shepherdr (herdr-projects, renamed) | Its file format and version check | Reference only, under its MIT license |
| Source of truth | Herdr wins | Hub wins; the same rule with a different owner |
| Fields | Herdr-owned, except creation and comments | Every GitHub field both ways, plus `Worker` and `Created by` |
| Status | Five Herdr states; `init` rewrites the options | The board's own options, never rewritten |
| Identity | `Herdr ID` field plus a body marker | GitHub node id in the store; a marker only on hub-born issues |
| Relations | Text field plus body blocks | GitHub's native links |
| Comments | Files in a task folder, append-only | Store rows; people edit or delete their own |
| Pull | Full snapshot each cycle | Incremental, plus a nightly reconcile (about 36 points an hour instead of about 1,050) |
| Running it | systemd timer every 5 minutes | Long-running systemd service with an internal 5-minute loop |
| Attribution | A PAT, unspecified | One token (the author's while testing, a bot later), plus `via hub` credit |
| Failure notice | Desktop notification through Herdr's hook | A sync banner in every pane |
| Added | — | API, CLI, pane, hub users, push queue, guard, cost figures, acceptance criteria |

## Open questions

No question blocks the test. Four are left for later; the rest were settled on 19 Nov (see the decisions under the title).

- [ ] **1. Cheaper polling.** A cycle already reads only what changed: about 3 points, against about 1,050 an hour to re-read the whole board each cycle. Can it go lower? Candidates: REST `issues?since=<time>` with an ETag, where a 304 "nothing changed" reply doesn't count against the rate limit and the time is exact to the second; a longer interval while no pane is open. `#PLAN_UNCERTAINTY` Measure the cost per cycle in the sandbox before choosing.
- [ ] **2. Webhooks.** Polling only for now. For the real server, should repo and org webhooks trigger an immediate pull, with polling as the backup? Project field webhooks exist only for organization Projects.
- [ ] **3. Private network.** Tailscale or similar for the real server. Decided when the real server is built.
- [ ] **5. One board per Space (later).** The author wants each Herdr Space to show its own project's board, so several projects work at once. One hub per project, plus a Space → hub map in the client config; see `docs/pane-design.md` "Later". Start with agent would then use the Space's own repo; today it searches the open Spaces for a checkout of the hub's repo (author, 20 Nov: "maybe each space has its own repo, for later").
- [ ] **4. Bot account.** Which account takes over GitHub writes. Chosen with the real server; until then, the author's own login.

## Sources

- GitHub GraphQL schema, introspected with `gh api graphql` on 2026-11-19. Board counts, filter results and dry-run costs come from the team's production board.
- [shepherdr at commit b2797aa](https://github.com/eliasstravik/shepherdr/tree/b2797aaa5d0e8bf7f733ffaeed1bfe8fb52ba6ce) (v3.1.44, MIT): read, not run
- [Rate limits for the REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api): content-creation limits
- [Rate limits for the GraphQL API](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api): points per hour, cost formula, mutation pacing
- [Using the API to manage Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects): token scopes, adding items, no add-and-update in one call
