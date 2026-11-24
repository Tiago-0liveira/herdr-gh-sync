# Assigned-only sync (24 Nov)

## The change, stated

**The hub fetches only the issues assigned to the GitHub login it runs as.** The two cheap list reads (Project items, recent changes) still cover the whole board, but they now also return each issue's assignees. Only issues in the scope go on to the expensive details read (body, comments, fields, links, PRs, checks).

- **Default:** with no `assignees` key in `hub.json`, the scope is the hub's own login (`hubLogin`, the `gh` user on this computer). No setup needed.
- **Override:** `assignees: ["a", "b"]` names the logins. `assignees: "all"` mirrors the whole board, which was the old default. An empty list `[]` is refused, because its meaning changed (it used to mean "all").
- **Kept:** an issue already in the local copy and visible (in the scope, or claimed by `hgs start`) is still read when it changes. That way an unassign, or the stop of a claim, reaches the hub and the issue hides. A hidden issue that is still out of the scope is no longer read.
- **Linked issues** (parent, sub-issues, blocked by, relates to) that belong to other people are not fetched. They show as `#number` (author's choice, 24 Nov).
- **Unknown assignees** (a list response without the field) count as in scope, so the hub never misses an issue.
- **Out of scope:** lifting the sandbox lock and going live on the company board are a separate plan.

## Files

| File | Change |
| --- | --- |
| `src/shared/config.ts` | `HubConfig.assignees: string[] \| "all" \| "me"`; `parseAssignees` maps absent → `"me"`, `"all"` → `"all"`, a non-empty list → the list, and refuses `[]` and anything else. |
| `src/hub/main.ts` | `openStore` writes meta `assignees`: `"me"` → `"me"`, `"all"` → null, a list → JSON. `serve`, `init` and `sync run` log the resolved scope. |
| `src/store/store.ts` | `scope()` resolves meta `"me"` to `[hubLogin]` (or `[]` while hubLogin is unknown, so nothing is in scope rather than everything). A null meta value means everything, as before. New `worthReading(nodeId, assignees)`. `openPrs()` leaves out hidden issues. |
| `src/sync/github.ts` | `ItemRef.assignees: string[] \| null`; `searchIssues` returns `items: { nodeId, assignees }[]`. |
| `src/sync/queries.ts` | `Items` and `Search` select `assignees(first: 20) { nodes { login } }` (GitHub allows at most 10 per issue). |
| `src/sync/graphql.ts` | Parses the assignees (a missing field → null). |
| `src/sync/cycle.ts` | Items scan and search add an issue to the details read only when `store.worthReading`. |
| `src/sync/init.ts` | `readAll(gh, want?)` filters before the details read and still returns every item in `seen`. `initHub` passes `store.worthReading`. |
| `src/sync/reconcile.ts` | Passes `store.worthReading`. **"On the board" now comes from `seen` (every item), not from the snapshots**, so a skipped issue isn't marked gone. |
| `test/fakes/fake-github.ts` | Lists return assignees. Records the node ids each details call asked for (already in `calls`). |
| `README.md`, `docs/herdr-gh-sync-spec.md` | The `assignees` row and the "hub holds every issue" sentence. |

## Tests first (exact assertions)

| # | Test (file) | Asserts |
| --- | --- | --- |
| T1 | `loadHubConfig` assignees (`test/unit/config.test.ts`) | absent → `"me"`; `"all"` → `"all"`; `["x"]` → `["x"]`; `[]` throws `ValidationError` naming `"all"`; `"x"` throws |
| T2 | `scope()` (`test/unit/store.test.ts`) | meta `"me"` + hubLogin `Tiago-0liveira` → `["Tiago-0liveira"]`; meta `"me"` without hubLogin → `[]`; meta null → `null`; JSON list → list |
| T3 | `worthReading` (`test/unit/store.test.ts`) | scope `[me]`: unknown issue assigned to me → true; unknown issue assigned to alex → false; null assignees → true; held visible issue now assigned to alex → true; held hidden issue still assigned to alex → false; held claimed issue assigned to alex → true; scope null → always true |
| T4 | Items/Search parse (`test/unit/graphql-parse.test.ts`) | a mocked Items page with `assignees.nodes [{login:"a"}]` → `assignees: ["a"]`; without the field → `null`; Search same; the `Items` and `Search` documents contain `assignees(first: 20)` |
| T5 | Cycle skips others' details (`test/integration/scope.test.ts`) | scope `[me]`; 3 new board issues (mine, alex's, unassigned) → the details call ids hold only mine; the store holds only mine |
| T6 | Unassign still reaches the hub (`scope.test.ts`) | the existing "unassigning … gone within one cycle" test passes unchanged; after the next edit on GitHub to that (now alex's) issue, no details call asks for it |
| T7 | Search hits filtered (`scope.test.ts`) | an issue changed only by a comment (search hit, item not re-listed), assigned to alex → not detailed; assigned to me → detailed |
| T8 | Init imports only the scope (`test/integration/init.test.ts`) | scope `[me]`, fake board with 2 of mine among others → `issueDetails` asked only for those 2; `issues === 2` |
| T9 | Reconcile doesn't mark skipped issues gone (`test/integration/reconcile.test.ts`) | scope `[me]`; a held hidden issue of alex's still on the board → not gone after reconcile; one removed from the Project → gone "removed from the Project" |
| T10 | PR refresh skips hidden issues (`scope.test.ts`) | a hidden held issue with an open PR → `pullStatus` isn't called with its PR id |
| T11 | Whole board on request (`scope.test.ts`) | scope null (`"all"`) → all 3 new issues are detailed (old behavior) |

## Steps

1. Write T1–T11. Run them and check that they fail for the right reason.
2. Build config, store, queries, parse, cycle, init and reconcile in that order, running the tests after each.
3. Docs: the README `assignees` row and the spec sentence.
4. `bun run check` green.
5. **Live check (needs the author's go):** restart the sandbox hub and compare one cycle's points and the details ids in the log with a cycle before.

## Deviations

- **T7** checks the result of both list reads together. The fake can't tell an item change from an issue change (both use `updatedAt`), so a search-only hit can't be isolated there. The Search filter is covered by its parse test (T4) and the shared `worthReading` (T3).
- **T8** derives the expected ids from the fake, because 8 seed issues are already assigned to the hub login.
- **Recorded fixtures** (`Items.json`, `Search.json`) predate the field, so their items parse with `assignees: null` (unknown, so read). Re-record them with `scripts/record-fixtures.ts` at the next live session.
- **`POST /issues`:** the scope now always exists, so a hub-born issue gets its creator as assignee when the creator is assignable, and is refused (422) otherwise. This was already the rule whenever a scope was set.
- **New:** `store.scopeLabel()` for the log lines and the hidden reason.
- Steps 1–4 are done and `bun run check` is green (846 tests). Step 5, the live check, waits for the author's go.
