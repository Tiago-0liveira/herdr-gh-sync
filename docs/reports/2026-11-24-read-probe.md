# Cheaper GitHub reads: probe report (24 Nov 2026)

**Question:** can batching, a different GraphQL shape, or REST make the hub's reads cheaper?

**Answer:** batching reads saves nothing. GitHub prices a read by what it asks for, not by how many requests it takes. Two changes do save a lot:
1. **Take the PR data out of the details read.** It is about two-thirds of that read's cost.
2. **Ask REST "has anything changed?" first, with ETags.** A "not modified" answer is free, so a quiet cycle would cost 0 points.

## How it was measured

- **Script:** `scripts/read-probe.ts`. It is read-only: it refuses any mutation.
- **Target:** the sandbox (32 issues and 4 PRs).
- **GraphQL costs** come from GitHub's own `rateLimit { cost }`. Sizes the sandbox can't hold (50 and 100 issues) were priced with `rateLimit(dryRun: true)`, which computes a query's cost without running it.
- **REST costs** come from the `x-ratelimit-used` header. REST has its own budget (5,000 requests an hour), separate from GraphQL's 5,000 points an hour.
- **The run cost** about 40 GraphQL points and 8 REST requests.

## Results

### 1. The rate-limit check is free
GitHub reports `cost: 1`, but the `used` counter didn't move. The hub's budget check each cycle costs nothing.

### 2. Combining the cycle's two list reads into one request saves nothing
| | Points |
| --- | --- |
| Items scan, its own request | 1 |
| Search, its own request | 1 |
| **Both in one request** | **2** |

GraphQL charges for each list a query asks for, with a minimum of 1 per request. That differs from writes (see the [batch report](2026-11-24-batch-probe.md)), where 20 mutations in one request cost about 1 point.

### 3. The details read costs ~0.5 point per issue, whatever the page size
| Issues per request | Points | Per issue |
| --- | --- | --- |
| 1 | 1 | 1.0 |
| **10 (today)** | **5** | **0.50** |
| 25 | 12 | 0.48 |
| 50 (dry run) | 25 | 0.50 |
| 100 (dry run) | 49 | 0.49 |

The cost is linear, so a bigger page saves nothing. Page size 10 is fine.

⚠️ **This is 5× the spec's figure.** The spec (19 Nov) says "10 issues = 1 point". The linked-PR fields added on 23 Nov (reviews, checks, head commit) made the details read 5× dearer.

### 4. What each part of the details read costs (priced for 100 issues)
| Variant | 100 issues | 10 issues |
| --- | --- | --- |
| **Today:** 100 comments, 10 PRs, each with 30 reviews and 50 checks | **49** | 5 |
| Lean: 30 comments, 5 PRs, 10 reviews, 20 checks | 34 | 3 |
| **No PRs** (PR state read separately, see 5) | **18** | 2 |
| No PRs and no comments (fields and links only) | 17 | 2 |

The PRs are about 63% of the cost; the comments are about 2%.

### 5. The PR refresh is cheap
| PRs | Points |
| --- | --- |
| 1 | 1 |
| 10 | 1 |
| 50 | 2 |
| 100 | 3 |

PR reviews and checks cost about **0.03 points per PR** when read on their own by PR id, against about 0.3 per issue when read inside the details read.

### 6. REST conditional requests (ETag): a "not modified" is free
| REST request | First call | Repeat with `If-None-Match` |
| --- | --- | --- |
| `GET /repos/{repo}/issues?since=…&state=all` | 200, 1 request | **304, 0 requests** (the counter didn't move, tried twice) |
| `GET /repos/{repo}/issues/events` | 200, 1 request | **304, 0 requests** |
| `GET /users/{owner}/projectsV2/5/items` (newer Projects REST API) | 200, 1 request | **304, 0 requests** |
| `GET /repos/{repo}/issues?assignee=<me>` | 200, 12 issues, 1 request | — |

The Projects REST endpoint returns only the title by default. You ask for specific fields with `fields=<ids>`; `GET …/projectsV2/5/fields` lists the ids, including Status and Priority.

## What a cycle costs: today, and after the changes

Numbers are for the team board: about 1,000 items, about 400 of them open, and the whole board mirrored (`assignees: "all"`, as a shared server would).

| Situation | Today | After 1 + 2 below |
| --- | --- | --- |
| **Quiet cycle** (nothing changed) | 2 | **0** (two REST 304s) |
| **Busy cycle** (20 issues changed, 10 open PRs) | 2 + 10 + 1 = **13** | 2 + 4 + 1 = **7** |
| **Nightly reconcile** (every issue) | ~10 + 500 = **~510** | ~10 + 180 + 10 = **~200** |
| **Re-read all 1,000 issues every 5 minutes** | ~6,100 an hour: **over the 5,000 limit** | ~2,400 an hour: half the budget |
| **A typical day** (288 cycles, mostly quiet, plus the reconcile) | ~1,500 | **~500** |

**A correction to what I said earlier.** Earlier I estimated that re-reading all 400 open issues every cycle would cost "~35–40 points". That used the spec's 19 Nov figure. With today's details read it's about 200 points (400 × 0.5): too expensive to do every 5 minutes. The incremental sync is the right design.

With assigned-only sync (one person's hub), the details reads shrink to your issues only, so every number above drops again.

## Recommendations, biggest saving first

1. **Take the PRs out of the details read.**
   - **What:** in the details read, select only each linked PR's `id number state`. Read reviews, checks and the head commit through the existing PR refresh (`PullStatus`), for open PRs only. Closed and merged PRs keep their last state.
   - **Saving:** about 60% of every details read, and the nightly reconcile drops from ~510 to ~200.
   - **Where:** `src/sync/queries.ts` (`ISSUE_FRAGMENT`), plus the PR merge in `src/sync/cycle.ts` and `refreshOpenPrs`.
2. **Ask "anything changed?" before reading, with ETags.**
   - **What:** each cycle, send two REST conditional requests: the repo's issues changed since the last pull, and the Project's items. If both answer 304, skip the GraphQL reads entirely.
   - **Saving:** about 2 points a quiet cycle, so about 500 a day on a server that runs all the time. It also moves the polling onto REST's separate, mostly idle budget.
   - **To check first, on the sandbox:** does a Project field change (for example Status) change the Projects items response, and does it change the issue's `updated_at`? The hub's current code takes the later of the item's and the issue's update times, which suggests they can differ.
3. **Not worth doing:**
   - combining read requests (saves nothing)
   - changing the details page size (the cost is linear)
   - trimming comments (about 2% of the cost)
   - dropping the rate-limit check (it's already free)

## Caveats

- **The sandbox is small** (4 PRs, few checks). Prices come from GitHub's cost calculation, which depends on what a query asks for, not on how much data comes back, so they hold for a bigger board. Response times will grow with real data.
- **REST `since` also returns PRs** (REST treats PRs as issues). That's fine for an "anything changed?" check.
- **A 304 is free per GitHub's docs, and the counter confirmed it here.** That is about the main limit. It doesn't override the secondary limits (no more than 100 requests at once, and pacing).
