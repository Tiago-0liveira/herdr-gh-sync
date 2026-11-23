# Test sandbox

The only repo and Project the hub may read or write during the test. Synthetic data only.

| What | Where |
| --- | --- |
| Repo (private) | `Tiago-0liveira/herdr-gh-sync-sandbox` · node id `R_kgDOV0Sneg` |
| Project (private, user-owned) | https://github.com/users/Tiago-0liveira/projects/5 · node id `PVT_kwHOAMdnz84BsVcV` |
| Local clone (agent worktrees branch from here) | `~/Projects/herdr-gh-sync-sandbox` |
| Every created id (issues, items, fields, comments) | `state.json` |

Seeded on 19 Nov 2026 by `seed.py` (159 paced writes): 32 issues (#1–#32), 5 closed
(completed, not planned, one duplicate of #22), 18 sub-issue links, 6 blocked-by,
3 relates-to, 14 comments mentioning only the owner, 2 milestones, labels.
#9's body uses CRLF line endings on purpose.

Project fields mirror the real board (the team's production board): Status
(Backlog, Ready, In progress, In review, Done), Size (XS–XL), Estimate, Iteration
(14 days, Sprint 1–3), Start date, Target date. Two differences: Priority has
P0/P1/P2 (the real board's Priority has no options), and `Worker` / `Created by`
are absent on purpose, so the hub's `init` creates them.

`seed.py` is resumable: it skips every step recorded in `state.json`. Rerunning it
against a fresh repo/Project needs a new `state.json` (move the old one aside).
