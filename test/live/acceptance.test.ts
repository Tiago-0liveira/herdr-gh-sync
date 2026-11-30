// Live acceptance against the sandbox only, reads only. Opt-in: HGS_LIVE=1 GH_TOKEN=$(gh auth token) bun test test/live
// Budget per run: ≤ 150 points; aborts when rateLimit.remaining < 1000. The hub never writes to GitHub (gql refuses mutations).
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { EventHub } from "../../src/hub/events.ts";
import { GraphQLGitHub } from "../../src/sync/graphql.ts";
import { ScopedGitHub } from "../../src/sync/scope.ts";
import { initHub } from "../../src/sync/init.ts";
import { runCycle } from "../../src/sync/cycle.ts";
import type { GitHubClient } from "../../src/sync/github.ts";

/** The sandbox repo and Project this live test reads (sandbox/README.md). */
const SANDBOX = { repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV" };
const LIVE = process.env.HGS_LIVE === "1" && !!process.env.GH_TOKEN;
const MAX_POINTS = 150, MIN_REMAINING = 1000;

describe.skipIf(!LIVE)("live acceptance (sandbox, read-only)", () => {
  let store: Store, gh: GitHubClient, raw: GraphQLGitHub, hubLogin: string, remainingBefore: number;
  const events = new EventHub();
  const clock = { now: () => new Date(), sleep: (ms: number) => Bun.sleep(ms) };
  const logs: Record<string, unknown>[] = [];
  const cycle = async () => {
    const r = await runCycle({ store, gh, events, clock, hubLogin, repo: SANDBOX.repo, log: (l) => logs.push(l) });
    if (raw.pointsUsed() > MAX_POINTS) throw new Error(`point budget exceeded: ${raw.pointsUsed()}`);
    return r;
  };

  beforeAll(async () => {
    raw = new GraphQLGitHub({ token: process.env.GH_TOKEN!, ...SANDBOX });
    const rl = await raw.rateLimit();
    remainingBefore = rl.remaining;
    console.log(`rateLimit.remaining before: ${rl.remaining}`);
    if (rl.remaining < MIN_REMAINING) throw new Error(`only ${rl.remaining} points left; aborting`);
    store = new Store(join(mkdtempSync(join(tmpdir(), "hgs-live-")), "hub.sqlite"));
    gh = new ScopedGitHub(raw, SANDBOX);
    hubLogin = await gh.viewerLogin();
  });

  afterAll(async () => {
    const after = (await new GraphQLGitHub({ token: process.env.GH_TOKEN!, ...SANDBOX }).rateLimit()).remaining;
    console.log(`rateLimit.remaining after: ${after} (delta ${remainingBefore - after}); points counted: ${raw?.pointsUsed()}`);
    store?.close();
  });

  test("init imports the open assigned issues plus those closed in 30 days", async () => {
    const r = await initHub({ store, gh, repo: SANDBOX.repo });
    expect(r.issues).toBeGreaterThan(0);
    expect(store.listIssues()).toHaveLength(r.issues);
  }, 60_000);

  test("a quiet cycle ≤ 3 points", async () => {
    await cycle();
    const p0 = raw.pointsUsed();
    const r = await cycle();
    expect(r).toMatchObject({ pulled: 0, gone: 0, expired: 0 });
    expect(raw.pointsUsed() - p0).toBeLessThanOrEqual(3);
  }, 60_000);
});
