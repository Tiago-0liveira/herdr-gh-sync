// Live acceptance against the sandbox only. Opt-in: HGS_LIVE=1 GH_TOKEN=$(gh auth token) bun test test/live
// Budget per run: ≤ 150 points, ≤ 40 mutations; aborts when rateLimit.remaining < 1000.
// Each test restores what it changed. The two text fields `init` creates (Worker, Created by) stay: that is init's job.
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { EventHub } from "../../src/hub/events.ts";
import { GraphQLGitHub } from "../../src/sync/graphql.ts";
import { ScopedGitHub, SANDBOX } from "../../src/sync/scope.ts";
import { initHub } from "../../src/sync/init.ts";
import { runCycle } from "../../src/sync/cycle.ts";
import type { GitHubClient } from "../../src/sync/github.ts";
import type { CycleReport } from "../../src/shared/types.ts";

const LIVE = process.env.HGS_LIVE === "1" && !!process.env.GH_TOKEN;
const MAX_POINTS = 150, MAX_MUTATIONS = 40, MIN_REMAINING = 1000;
const MUTATIONS = new Set(["createTextField", "createIssue", "updateIssue", "closeIssue", "reopenIssue", "addToProject", "setProjectField", "addComment", "updateComment", "deleteComment", "addLink", "removeLink"]);

describe.skipIf(!LIVE)("live acceptance (sandbox)", () => {
  let store: Store, gh: GitHubClient, raw: GraphQLGitHub, hubLogin: string, remainingBefore: number;
  let mutations = 0;
  const events = new EventHub();
  const clock = { now: () => new Date(), sleep: (ms: number) => Bun.sleep(ms) };
  const logs: Record<string, unknown>[] = [];

  /** Counts every mutation and stops the run before it can pass the mutation budget. */
  function counting(inner: GitHubClient): GitHubClient {
    return new Proxy(inner, {
      get(t, k, r) {
        const v = Reflect.get(t, k, r);
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          if (MUTATIONS.has(String(k))) {
            if (++mutations > MAX_MUTATIONS) throw new Error(`mutation budget exceeded (${MAX_MUTATIONS})`);
          }
          return v.apply(t, args);
        };
      },
    });
  }
  const cycle = async (o: { dryRun?: boolean } = {}): Promise<CycleReport & { mutations: number }> => {
    const m0 = mutations;
    const r = await runCycle({ store, gh, events, clock, hubLogin, log: (l) => logs.push(l) }, o);
    if (raw.pointsUsed() > MAX_POINTS) throw new Error(`point budget exceeded: ${raw.pointsUsed()}`);
    return { ...r, mutations: mutations - m0 };
  };
  const edit = (id: string, patch: Parameters<Store["editIssue"]>[1]) => store.editIssue(id, patch, "tiago", store.getIssue(id)!.version);
  const fresh = async (n: number) => (await raw.issueDetails([store.getIssue(String(n))!.nodeId!]))[0]!;
  async function ghCli(args: string[]) {
    const p = Bun.spawn(["gh", ...args, "--repo", SANDBOX.repo], { stdout: "pipe", stderr: "pipe" });
    const code = await p.exited;
    if (code !== 0) throw new Error(`gh ${args.join(" ")}: ${await new Response(p.stderr).text()}`);
  }

  beforeAll(async () => {
    raw = new GraphQLGitHub({ token: process.env.GH_TOKEN!, ...SANDBOX });
    const rl = await raw.rateLimit();
    remainingBefore = rl.remaining;
    console.log(`rateLimit.remaining before: ${rl.remaining}`);
    if (rl.remaining < MIN_REMAINING) throw new Error(`only ${rl.remaining} points left; aborting`);
    store = new Store(join(mkdtempSync(join(tmpdir(), "hgs-live-")), "hub.sqlite"));
    gh = counting(new ScopedGitHub(raw, SANDBOX, { issue: (n) => store.findByNode(n) !== null }));
    hubLogin = await gh.viewerLogin();
  });

  afterAll(async () => {
    const after = (await new GraphQLGitHub({ token: process.env.GH_TOKEN!, ...SANDBOX }).rateLimit()).remaining;
    console.log(`rateLimit.remaining after: ${after} (delta ${remainingBefore - after}); points counted: ${raw?.pointsUsed()}; mutations: ${mutations}`);
    store?.close();
  });

  test("init matches 32 issues / 14 comments / 27 links and creates Worker + Created by", async () => {
    const r = await initHub({ store, gh, repo: SANDBOX.repo });
    expect(r.issues).toBe(32);
    expect(r.comments).toBe(14);
    expect(r.links).toBe(27);
    for (const f of r.createdFields) expect(["Worker", "Created by"]).toContain(f);
    const names = (await gh.projectFields()).map((f) => f.name);
    expect(names).toContain("Worker");
    expect(names).toContain("Created by");
    expect(mutations).toBe(r.createdFields.length);
  }, 60_000);

  test("second cycle pushes nothing (convergence) and a cycle costs ≤ 5 points", async () => {
    await cycle();
    const p0 = raw.pointsUsed();
    const r = await cycle();
    expect(r.mutations).toBe(0);
    expect(raw.pointsUsed() - p0).toBeLessThanOrEqual(5);
  }, 60_000);

  test("hub edit to #8's Priority reaches GitHub after one sync run", async () => {
    const before = store.getIssue("8")!.fields.Priority;
    edit("8", { Priority: before === "P0" ? "P1" : "P0" });
    const r = await cycle();
    expect(r.pushed).toBe(1);
    expect((await fresh(8)).projectFields.Priority).toBe(store.getIssue("8")!.fields.Priority);
    expect(store.getIssue("8")!.sync.state).toBe("synced");
    edit("8", { Priority: before }); // restore
    await cycle();
    expect((await fresh(8)).projectFields.Priority).toBe(before);
  }, 60_000);

  test("an edit made with gh issue edit shows in the hub after one cycle", async () => {
    const title = store.getIssue("8")!.fields.title as string;
    await ghCli(["issue", "edit", "8", "--title", `${title} (live)`]);
    await cycle();
    expect(store.getIssue("8")!.fields.title).toBe(`${title} (live)`);
    await ghCli(["issue", "edit", "8", "--title", title]); // restore
    await cycle();
    expect(store.getIssue("8")!.fields.title).toBe(title);
  }, 60_000);

  test("one hub comment shows 'via hub' once", async () => {
    // The hub user is the author's own login: `**@<user> via hub:**` is a real @-mention on GitHub, and no one else may be pinged.
    const c = store.addComment("8", "live acceptance check, removed by the test", hubLogin);
    await cycle();
    const posted = (await fresh(8)).comments.filter((x) => x.body.includes(`<!-- hub:c${c.id} -->`));
    expect(posted).toHaveLength(1);
    expect(posted[0]!.body.startsWith(`**@${hubLogin} via hub:** `)).toBe(true);
    await cycle(); // a retry would show here
    expect((await fresh(8)).comments.filter((x) => x.body.includes(`<!-- hub:c${c.id} -->`))).toHaveLength(1);
    store.deleteComment(c.id, hubLogin); // restore
    await cycle();
    expect((await fresh(8)).comments.some((x) => x.body.includes(`<!-- hub:c${c.id} -->`))).toBe(false);
  }, 60_000);

  test("--dry-run against the sandbox sends nothing", async () => {
    const before = store.getIssue("8")!.fields.Size;
    edit("8", { Size: before === "XL" ? "L" : "XL" });
    const r = await cycle({ dryRun: true });
    expect(r.mutations).toBe(0);
    expect(r.planned!.some((p) => p.includes("Size"))).toBe(true);
    edit("8", { Size: before }); // back at base: drops out of the queue
    const r2 = await cycle();
    expect(r2.mutations).toBe(0);
    expect(store.queueLength()).toBe(0);
  }, 60_000);
});
