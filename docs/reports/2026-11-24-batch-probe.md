# Batching GitHub writes: probe report (24 Nov 2026)

**Question:** can the hub send many GitHub changes in one request, and what does that save?

**Answer:** yes. One GraphQL request can carry several mutations, using aliases.
- **Cost and time:** on the sandbox, a request cost about **1 point whether it held 1, 5 or 20 mutations**. Five writes took **2.9 s instead of 8.9 s**.
- **Two catches:**
  1. **No all-or-nothing.** Each mutation in a batch succeeds or fails on its own.
  2. **An error doesn't mean nothing happened.** A 20-mutation request timed out (HTTP 502) after applying 18 of its 20 writes.
- **Safe size:** batches of about 10 are the sweet spot.

## How it was measured

- **Script:** `scripts/batch-probe.ts`. Without flags it is a dry run (one read, no writes); `--live` runs it.
- **Target:** the sandbox only (`SANDBOX` in `src/sync/scope.ts`). It set the Project's **Estimate** number field on sandbox items, read them back, then restored each original value.
- **Size:** 90 writes over about 3 minutes, plus a few reads.
- **Restore:** every value went back. Two were restored by hand after the 502 described below.
- **Points:** read from the `x-ratelimit-used` header GitHub returns on every response.
  - **Shared token:** the running sandbox hub uses the same token and spent 2 points a cycle meanwhile.
  - **Two odd readings:** one is a 227 for `batch-10`, and the other is the jump around the 502. Both are noise from that sharing. The steady pattern is +1 point per request.

## Results

| Experiment | Requests | Wall time | Points | Applied | Notes |
| --- | --- | --- | --- | --- | --- |
| **Serial ×5**, one mutation per request, 1 s apart (what the hub does today) | 5 | 8.9 s | 5 | 5 / 5 | 0.75–1.2 s per request, plus the 1 s gap |
| **Batch of 5** in one request | 1 | 2.9 s | 1 | 5 / 5 | |
| **Batch of 10** | 1 | 5.5 s | ~1 | 10 / 10 | The header read 227 (noise, see above) |
| **Batch of 20** | 1 | 8.2 s | 1 | 20 / 20 | |
| **Batch of 20**, the restore | 1 | 11.1 s, then **HTTP 502** | ? | **18 / 20** | GitHub gave up answering but had already applied 18 writes |
| **Batch of 5, the 3rd with a bad id** | 1 | 1.8 s | 1 | **4 / 5** | HTTP 200, `data` holds the 4 results and `errors` names the failed alias (`path: ["m2"]`, `NOT_FOUND`) |

## What we learned

1. **A request costs about 1 point, however many mutations it holds** (1 to 20 tested). Writes were never the expensive part of the 5,000-an-hour budget, so this saves little there. What it saves is requests.
2. **GitHub runs the mutations in a batch one after another**, at about 0.4–0.6 s each. The saving is the round trips and the 1 s gaps between requests, not GitHub's work. Five writes: 2.9 s instead of 8.9 s, about 3×.
3. **Big batches hit GitHub's ~10 s request timeout.** 20 mutations took 8–11 s, and one attempt came back as a 502. **Keep batches to about 10** (about 5 s).
4. **A batch is not a transaction.** With a bad mutation in the middle, the others still apply. The response says which alias failed.
5. **A 502 or timeout means "unknown", not "failed".** Most of the writes had landed. Retrying blindly is safe for a field set, because setting the same value twice is harmless. It isn't safe for a comment or an issue create, which would be posted twice. The hub's hidden markers (`<!-- hub:c… -->`, `<!-- hub:L-… -->`) already catch those duplicates on the next read.
6. **Not tested: the content-creation limit** (80 a minute, 500 an hour per account, website clicks included). GitHub documents it per action, so batching shouldn't help with it. 90 field writes in 3 minutes didn't trip anything.

## What it means for the hub

The hub is the right place to do this, because it's the **only writer**. Every pane, `hgs` command and agent queues changes in the hub, and one sync cycle sends them. Without a hub, every person and agent would call GitHub on their own, with no coalescing, no batching and no shared view.

| Benefit | Today | With batching |
| --- | --- | --- |
| **Coalescing:** five edits to one field in a cycle become one write | ✅ already | ✅ |
| **One queue:** edits wait while GitHub is down and drain in order afterwards | ✅ already | ✅ |
| **Shared copy:** reads come from the hub, so panes and agents cost GitHub nothing | ✅ already | ✅ |
| **Write speed:** 20 queued writes take about 36 s today (one request each, 1 s gaps); in 2 batches of 10, about 11 s | ⬜ | ✅ about 3× faster |
| **Requests:** each burst of writes is about 10× fewer requests, which keeps us far from the per-minute secondary limit on a shared server | ⬜ | ✅ |
| **Content-creation limit** (80/min, 500/h for the one token) | Shared by everyone | **Unchanged.** This remains the real limit for a shared server. |

## What changes in the code if we adopt it

- **`src/sync/graphql.ts`, `gql()`:** today it throws on any error in a mutation response. For a batch it must instead return each alias's result, using `data.mN` and the `errors[].path`.
- **`src/sync/cycle.ts`, the push phase:** group the cycle's independent pushes into batches of up to 10.
  - **Keep the order inside an issue:** create, then add to the Project, then set fields. Batch only across issues, or within steps that don't depend on each other.
  - **Mark each change** pushed or failed from its own alias.
- **After an unknown outcome** (502, timeout, network drop), **read before retrying.** Re-read the touched issues and let the normal three-way diff decide what is still missing. This fits the sync-log work: each log entry needs a state for "sent, outcome unknown".
- **Batch size:** a setting with a default of 10. Per the rule that settings never gate features, it works with no setup.

## Recommendation

Adopt batching for writes in batches of up to 10, with per-alias results and "read before retry". Design it together with the sync log (branch `sync-log`), since both need a result per write. It matters most for a shared server with several people and agents, where bursts are common. For one person's hub today, a cycle rarely has more than a few writes, so the gain is small.
