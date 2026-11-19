# herdr-gh-sync spec — changes on 19 Nov 2026

Spec: https://claude.ai/artifact/Bd57H9LskWwffTL6K7778g (rev 45 → 53).
Starting point: JMA's 18 Nov draft, already rewritten earlier on 19 Nov as an
issue hub on the VPS with its own API, CLI (`hgs`) and a herdr pane.

## Decisions

| Topic | Decision |
| --- | --- |
| GitHub items | Real GitHub issues, not Project draft items |
| Pane | Native Herdr app mod, full editing, **no sync button** |
| Pane shows | Every issue, its sync state with GitHub and how long ago it synced, which issue each agent is on |
| Agent → issue | The agent claims it: `hgs start <issue>` sets Worker = machine/agent and In progress; `hgs stop` clears it |
| Stack | Bun + SQLite |
| Hub tokens | One per person, one per agent machine (`hgs user add`) |
| Bot account | Author's own login until the real server is built |
| Names | `herdr-gh-sync` (hub), `hgs` (CLI) stay |
| Network (test) | Hub on localhost; a second person via SSH tunnel; private network (Tailscale-like) waits for the real server |
| Settings | Gear in the pane + one file shared with `hgs`: `~/.config/herdr-gh-sync/config.json` |
| Code | `~/Projects/herdr-gh-sync` (hub, `hgs`, mod) |
| Test safety | Private sandbox repo + Project under the author's account; the real board is never written to |
| Test data | 25–40 synthetic issues: epic, stories, issues, sub-issues, cross-references, comments, mentions (author's login only) |
| Test agent | Works in a worktree of the sandbox repo; uses `hgs` only there, only once the author orders the implementation |
| Sync | Polling every 5 minutes for now; no webhooks yet |
| herdr-task | Issues are not imported into shepherdr's herdr-task, and no agent is spawned per open issue (non-goal) |

## Decided later on 19 Nov

| Topic | Decision |
| --- | --- |
| Hub user names | A person's hub name is their GitHub login; a machine token carries its owner's login. The hub refuses other names, because `**@<name> via hub:**` is a real @-mention |
| Agent comments | Credited to the token's owner and name the agent: `**@<owner> via hub (<machine/agent>):**` (the claiming worker on that issue, else the token name) |
| Live agent state | `hgs start` records host + `HC_TERMINAL_ID`; the pane shows the matching Herdr agent's working / needs-you / done / idle state |
| Done column | Folded by default; while folded it shows "+N" for issues that finished since the person last opened it |
| Themes | The pane supports only the six themes that ship with Herdr |

## Sections changed in the spec

- **Under the title:** two new decision paragraphs (the decisions above).
- **Non-goals:** no import into herdr-task, no agent per open issue; webhooks "for now", pointing to open question 2.
- **Hub API:** `GET /events` is a WebSocket stream for panes and `hgs events`; the client sends its token as the first message.
- **CLI:** new "Agent claims" paragraph (`hgs start` / `hgs stop`).
- **herdr pane:** rewritten intro (Herdr mod, same hub for everyone, no sync button). Two new items: sync state per issue (Synced / Pending / Conflict / Error, "synced 4 min ago") and "My agents"; the old sync badge became a cycle header. The "two ways to build it" list was removed. New "How the mod reaches the hub" and "Settings" paragraphs.
- **Failure handling → Network:** localhost for the test, hub URL from config.
- **New section "Test setup":** sandbox, data, hub, code, agent.
- **Acceptance criteria:** three new checks: the hub refuses any repo/Project except the sandbox; the pane shows sync state and its age; `hgs start` appears in every pane within 2 s.
- **Open questions:** the seven old ones are settled. Four are left, none blocking the test (below).

## Verified on 19 Nov

- **The Herdr app's mods can call the hub directly.** `~/.config/herdr-app/AGENTS.md`: "Mods are trusted code: commands and network access (including `fetch`) are unrestricted." `fetch` takes any method and headers but returns whole responses, so live updates go over the `websocket` module, which refuses credential headers. Mods can write files only under `~/.config/herdr-app`. Herdr's Settings window has no section for mods.
- **Webhooks:** `projects_v2_item` (Project field changes such as Status) fires only for organization Projects. Repo webhooks reach localhost only through `gh webhook forward`, which GitHub says is for testing only.

## Answers given (no spec change needed)

- **Does a sync erase human edits on GitHub?** No. A field changed only on GitHub flows into the hub, and the hub only pushes fields edited in the hub. The single overwrite is the same field edited on both sides in one cycle: the hub wins and GitHub's value goes into an `Overwritten by hub` comment. The sandbox keeps even that away from the real board during the test.
- **Does every 5-minute cycle fetch all ~1,000 issues?** No. A cycle asks only for what changed since the last pull, then fetches details for those issues: about 3 points, about 36 an hour. Re-reading the board every cycle would cost about 1,050 an hour. The full read runs once a night (about 88 points) to catch deleted or transferred issues.

## Open questions left

1. **Cheaper polling:** REST `issues?since=<time>` with an ETag (a 304 doesn't count against the rate limit, and the time is exact to the second), and a longer interval while no pane is open. Measure the cost per cycle in the sandbox first.
2. **Webhooks for the real server:** should they trigger an immediate pull, with polling as the backup?
3. **Private network** for the real server.
4. **Which bot account** takes over GitHub writes.
