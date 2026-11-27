import { test, expect } from "bun:test";
import { setupCycle, HUB_LOGIN } from "./cycle-helpers.ts";
import type { GhPr } from "../../src/shared/types.ts";

test("GitHub wins a field", async () => {
  const t = await setupCycle();
  const v = t.store.getIssue("8")!.version;
  t.fake.editOnGitHub(8, { title: "New" });
  await t.run();
  expect(t.store.getIssue("8")!.fields.title).toBe("New");
  expect(t.store.getIssue("8")!.version).toBe(v + 1);
});

test("a cycle makes only read calls", async () => {
  const t = await setupCycle();
  t.fake.editOnGitHub(8, { title: "T" });
  t.fake.commentOnGitHub(8, "someone", "hello");
  await t.run();
  const reads = ["rateLimit", "listItems", "searchIssues", "issueDetails", "pullStatus", "moreComments", "repoMeta", "projectFields"];
  expect(t.fake.calls.length).toBeGreaterThan(0);
  for (const c of t.fake.calls) expect(reads).toContain(c.op);
});

test("a field changed only on GitHub flows into the hub and is broadcast", async () => {
  const t = await setupCycle();
  t.fake.editOnGitHub(8, { title: "From GitHub", Size: "XL" });
  const r = await t.run();
  expect(r.pulled).toBe(1);
  expect(t.store.getIssue("8")!.fields.title).toBe("From GitHub");
  expect(t.store.getIssue("8")!.fields.Size).toBe("XL");
  const ev = t.got.find((e) => e.type === "issue.updated")!;
  expect((ev.data as any).by).toBeNull();
  expect((ev.data as any).issue.fields.title).toBe("From GitHub");
});

test("a new issue added to the Project on GitHub is imported", async () => {
  const t = await setupCycle();
  t.fake.createOnGitHub("someone", "Fresh", "made on github.com");
  await t.run();
  const i = t.store.getIssue("33")!;
  expect(i.fields.title).toBe("Fresh");
  expect(t.got.some((e) => e.type === "issue.created")).toBe(true);
});

test("GitHub unreachable: the cycle reports paused, then the next reachable cycle pulls what changed", async () => {
  const t = await setupCycle();
  t.fake.unreachable = true;
  const r = await t.run();
  expect(r.paused).toBe("unreachable");
  expect(t.store.meta.get("pausedSince")).toBe(t.clock.now().toISOString());
  const r2 = await t.run();
  expect(r2.paused).toBe("unreachable");
  expect(t.store.meta.get("pausedSince")).not.toBe(t.clock.now().toISOString());
  t.fake.unreachable = false;
  t.fake.editOnGitHub(9, { title: "while away" });
  const r3 = await t.run();
  expect(r3.paused).toBeUndefined();
  expect(t.store.meta.get("pausedSince")).toBeNull();
  expect(t.store.getIssue("9")!.fields.title).toBe("while away");
});

test("budget under 10%: cycle pauses and reads nothing past the rate limit", async () => {
  const t = await setupCycle();
  t.fake.setRemaining(499);
  const r = await t.run();
  expect(r.paused).toBe("budget");
  expect(t.fake.calls.map((c) => c.op)).toEqual(["rateLimit"]);
  expect(t.store.meta.get("pausedReason")).toBe("budget");
});

test("closing on GitHub does not change Status", async () => {
  const t = await setupCycle();
  t.fake.editOnGitHub(8, { state: "CLOSED", stateReason: "COMPLETED" });
  await t.run();
  const i = t.store.getIssue("8")!;
  expect(i.fields.state).toBe("CLOSED");
  expect(i.fields.Status).toBe("Ready");
});

test("search window overlaps the last pull by 10 minutes", async () => {
  const t = await setupCycle({ start: "2026-11-18T23:00:00Z" });
  t.store.meta.set("lastItemsPull", "2026-11-19T00:05:00Z");
  t.store.meta.set("lastSearchPull", "2026-11-19T00:05:00Z");
  await t.run();
  expect(t.fake.calls.find((c) => c.op === "listItems")!.args).toEqual({ query: "updated:>=2026-11-18", after: null });
  expect(t.fake.calls.find((c) => c.op === "searchIssues")!.args).toEqual({ sinceIso: "2026-11-18T23:55:00Z", after: null });
  const started = t.clock.now().toISOString();
  expect(t.store.meta.get("lastSearchPull")).toBe(started);
});

test("an incremental cycle with 3 changed issues costs at most 5 points", async () => {
  const t = await setupCycle();
  t.fake.editOnGitHub(3, { title: "a" });
  t.fake.editOnGitHub(4, { Priority: "P0" });
  t.fake.commentOnGitHub(5, "someone", "hi");
  const r = await t.run();
  expect(r.pulled).toBe(3);
  expect(r.points).toBeLessThanOrEqual(5);
  expect(t.fake.calls.filter((c) => c.op === "issueDetails").map((c) => (c.args as string[]).length)).toEqual([3]);
});

test("links become GitHub's set on each details read", async () => {
  const t = await setupCycle();
  const n = (k: number) => t.fake.issue(k).nodeId;
  // seeded: #11 and #12 are blocked by #10
  t.fake.linkOnGitHub({ kind: "blocked_by", from: n(12), to: n(10) }, true); // GitHub removes 12←10
  t.fake.linkOnGitHub({ kind: "relates_to", from: n(16), to: n(17) });       // GitHub adds 16~17
  await t.run();
  const key = (l: { kind: string; from: string; to: string }) => `${l.kind}:${l.from}>${l.to}`;
  const hub = new Set(t.store.listIssues().flatMap((i) => i.links).map(key));
  expect([...hub].sort()).toEqual([...new Set(t.fake.allLinks().map(key))].sort());
  expect(hub.has(`blocked_by:${n(12)}>${n(10)}`)).toBe(false);
  expect(hub.has(`blocked_by:${n(11)}>${n(10)}`)).toBe(true);
  expect(t.logs.some((l) => l.field === "links")).toBe(true);
});

test("a comment edited on GitHub updates the hub copy", async () => {
  const t = await setupCycle();
  const gc = t.fake.issue(1).comments[0]!;
  const raw = (t.fake as any).issues.get(t.fake.issue(1).nodeId);
  raw.comments[0].body = "edited on github";
  t.fake.editOnGitHub(1, {});
  await t.run();
  expect(t.store.getIssue("1")!.comments.find((c) => c.ghId === gc.id)!.body).toBe("edited on github");
  expect(t.got.some((e) => e.type === "comment.updated")).toBe(true);
});

test("each pulled change writes one JSON log line", async () => {
  const t = await setupCycle();
  t.fake.editOnGitHub(9, { title: "pulled" });
  await t.run();
  const changes = t.logs.filter((l) => l.dir === "push" || l.dir === "pull");
  expect(changes.map((l) => [l.dir, l.issue, l.field])).toEqual([["pull", "9", "title"]]);
  for (const l of t.logs) expect(() => JSON.stringify(l)).not.toThrow();
});

test("a comment from GitHub is kept as it is, hub prefix and markers included", async () => {
  const t = await setupCycle();
  const body = `**@${HUB_LOGIN} via hub (mbp/claude-1):** from before\n\n<!-- hub:c9 -->`;
  t.fake.commentOnGitHub(8, HUB_LOGIN, body);
  await t.run();
  expect(t.store.getIssue("8")!.comments.at(-1)).toMatchObject({ author: HUB_LOGIN, body });
});

test("a pulled issue with a label the hub doesn't know refreshes the labels once", async () => {
  const t = await setupCycle();
  t.fake.createLabelOnGitHub("area:ui", "c5def5", "The pane");
  t.fake.editOnGitHub(8, { labels: ["area:ui"] });
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(1);
  const labels = JSON.parse(t.store.meta.get("labels")!) as { name: string; color: string; description: string | null }[];
  expect(labels.find((l) => l.name === "area:ui")).toEqual({ name: "area:ui", color: "c5def5", description: "The pane" });
  t.fake.calls = [];
  t.fake.editOnGitHub(9, { labels: ["area:ui"] });
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(0);
});
test("a label the repo read never lists (past the first 100) refreshes the labels once, not every cycle", async () => {
  const t = await setupCycle();
  t.fake.createLabelOnGitHub("zz-101st", "c5def5", null);
  const orig = t.fake.repoMeta.bind(t.fake);
  t.fake.repoMeta = async () => { const m = await orig(); return { ...m, labels: m.labels.filter((l) => l.name !== "zz-101st") }; };
  t.fake.editOnGitHub(8, { labels: ["zz-101st"] });
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(1);
  t.fake.calls = [];
  t.fake.editOnGitHub(8, { title: "Touched again" });
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(0);
});
test("a pulled issue with only known labels does not refresh the labels", async () => {
  const t = await setupCycle();
  t.fake.editOnGitHub(8, { labels: ["bug"] });
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(0);
});
test("labels saved without colors (before v2) are refreshed by the next cycle that pulls", async () => {
  const t = await setupCycle();
  t.store.meta.set("labels", JSON.stringify(["bug", "epic"]));
  t.fake.editOnGitHub(8, { title: "x" });
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(1);
  expect(JSON.parse(t.store.meta.get("labels")!)[0]).toHaveProperty("color");
});
test("labels saved without colors are refreshed once even by a cycle that pulled nothing", async () => {
  const t = await setupCycle();
  t.store.meta.set("labels", JSON.stringify(["bug", "epic"]));
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(1);
  expect(JSON.parse(t.store.meta.get("labels")!)[0]).toHaveProperty("color");
  t.fake.calls = [];
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "repoMeta")).toHaveLength(0);
});

// ---------------------------------------------------------------- pr status refresh

const PR: GhPr = { id: "PR_1", number: 57, url: "u", title: "t", state: "OPEN", draft: false, review: null, reviewsOnHead: 0, deciders: [], decidedOnHead: false, headOid: "a", headAt: null, checks: null, failedChecks: [], branch: "8-x" };
const statusCalls = (t: Awaited<ReturnType<typeof setupCycle>>) => t.fake.calls.filter((c) => c.op === "pullStatus");
/** The search window overlaps the last pull by 10 minutes, so a just-edited issue is detailed once more; this runs that cycle. */
const drain = async (t: Awaited<ReturnType<typeof setupCycle>>) => { t.clock.advance(20 * 60_000); await t.run(); };
const updatedFor = (t: Awaited<ReturnType<typeof setupCycle>>, id: string) => t.got.filter((e) => e.type === "issue.updated" && (e.data as any).issue.id === id);

test("pr status refresh: a review on GitHub reaches the hub without the issue changing", async () => {
  const t = await setupCycle();
  t.fake.setPrOnGitHub(8, { ...PR }); t.fake.editOnGitHub(8, { title: "Touched" });
  await t.run(); // the issue pull brings the PR in
  expect(t.store.getIssue("8")!.prs[0]).toMatchObject({ id: "PR_1", state: "OPEN" });
  await drain(t);
  t.got.length = 0; t.fake.calls = [];
  t.fake.setPrOnGitHub(8, { ...PR, review: "APPROVED", reviewsOnHead: 1, deciders: ["alex"], decidedOnHead: true });
  await t.run();
  expect(statusCalls(t)).toHaveLength(1);
  expect(statusCalls(t)[0]!.args).toEqual(["PR_1"]);
  expect(t.store.getIssue("8")!.prs[0]).toMatchObject({ review: "APPROVED", reviewsOnHead: 1 });
  expect(updatedFor(t, "8")).toHaveLength(1);
  expect(t.logs).toContainEqual({ dir: "pull", issue: "8", field: "prs" });
  t.got.length = 0; t.fake.calls = [];
  await t.run(); // nothing changed: one call, no event
  expect(statusCalls(t)).toHaveLength(1);
  expect(updatedFor(t, "8")).toHaveLength(0);
});

test("pr status refresh: merged PRs are read once more and then left alone; no open PR means no call", async () => {
  const t = await setupCycle();
  await t.run(); expect(statusCalls(t)).toHaveLength(0);
  t.fake.setPrOnGitHub(8, { ...PR }); t.fake.editOnGitHub(8, { title: "Touched" }); await t.run(); await drain(t);
  t.fake.setPrOnGitHub(8, { ...PR, state: "MERGED" }); t.fake.calls = []; await t.run();
  expect(statusCalls(t)).toHaveLength(1);
  expect(t.store.getIssue("8")!.prs[0]!.state).toBe("MERGED");
  t.fake.calls = []; await t.run();
  expect(statusCalls(t)).toHaveLength(0);
});

test("pr status refresh: a transient failure pauses the cycle like the other pull errors", async () => {
  const t = await setupCycle();
  t.fake.setPrOnGitHub(8, { ...PR }); t.fake.editOnGitHub(8, { title: "Touched" }); await t.run(); await drain(t);
  t.fake.failNext("pullStatus", "network");
  const r = await t.run();
  expect(r.paused).toBe("unreachable");
});

test("pr status refresh: a PR change seen by the issue pull itself is published", async () => {
  const t = await setupCycle();
  t.fake.setPrOnGitHub(8, { ...PR }); t.fake.editOnGitHub(8, { title: "Touched" }); await t.run();
  t.got.length = 0;
  t.fake.setPrOnGitHub(8, { ...PR, checks: { passed: 1, failed: 1, running: 0, total: 2 } });
  await t.run(); // 8 is still in the search window, so it is detailed, not refreshed
  expect(statusCalls(t)).toHaveLength(0);
  expect(t.store.getIssue("8")!.prs[0]!.checks).toEqual({ passed: 1, failed: 1, running: 0, total: 2 });
  expect(updatedFor(t, "8")).toHaveLength(1);
});

test("pr status refresh: a new issue's open PR, just read by its details, is not re-read the same cycle", async () => {
  const t = await setupCycle();
  const gi = t.fake.createOnGitHub("Tiago-0liveira", "New with a PR", "");
  t.fake.setPrOnGitHub(gi.number, { ...PR });
  t.fake.calls = [];
  await t.run();
  expect(t.store.getIssue(String(gi.number))!.prs[0]).toMatchObject({ id: "PR_1", state: "OPEN" });
  expect(statusCalls(t)).toHaveLength(0);
});
test("pr status refresh: an open PR saved before ids existed is re-read once, then left to the refresh", async () => {
  const t = await setupCycle();
  t.fake.setPrOnGitHub(8, { ...PR, review: "APPROVED", reviewsOnHead: 1 });
  t.store.setPrs("8", [{ number: 57, url: "u", title: "t", state: "OPEN" }]); // an old row: no id, no review fields
  t.fake.calls = [];
  await t.run();
  const detailed = () => t.fake.calls.filter((c) => c.op === "issueDetails").flatMap((c) => c.args as string[]);
  expect(detailed()).toContain(t.store.getIssue("8")!.nodeId!);
  expect(t.store.getIssue("8")!.prs[0]).toMatchObject({ id: "PR_1", review: "APPROVED", reviewsOnHead: 1 });
  t.fake.calls = [];
  await t.run();
  expect(detailed()).not.toContain(t.store.getIssue("8")!.nodeId!);
  expect(statusCalls(t)).toHaveLength(1);
});

test("pr status refresh: an id-less PR's issue that details never return (transferred out) is not asked for again", async () => {
  const t = await setupCycle();
  t.store.setPrs("8", [{ number: 57, url: "u", title: "t", state: "OPEN" }]);
  const node = t.store.getIssue("8")!.nodeId!, orig = t.fake.issueDetails.bind(t.fake);
  t.fake.issueDetails = async (ids) => (await orig(ids)).filter((s) => s.nodeId !== node);
  const detailed = () => t.fake.calls.filter((c) => c.op === "issueDetails").flatMap((c) => c.args as string[]);
  t.fake.calls = []; await t.run();
  expect(detailed()).toContain(node);
  t.fake.calls = []; await t.run();
  expect(detailed()).not.toContain(node);
});
test("pr status refresh: a permanent error is logged and the cycle carries on; a refreshed issue counts as pulled", async () => {
  const t = await setupCycle();
  t.fake.setPrOnGitHub(8, { ...PR }); t.fake.editOnGitHub(8, { title: "Touched" }); await t.run(); await drain(t);
  t.fake.failNext("pullStatus", "permanent");
  const r = await t.run();
  expect(r.paused).toBeUndefined();
  expect(t.store.meta.get("lastSearchPull")).toBe(r.startedAt); // the cycle finished its pull
  expect(t.logs.some((l) => l.msg === "pr refresh failed" && l.permanent === true)).toBe(true);
  t.fake.setPrOnGitHub(8, { ...PR, review: "APPROVED", reviewsOnHead: 1 });
  await drain(t);
  t.fake.setPrOnGitHub(8, { ...PR, review: "CHANGES_REQUESTED", reviewsOnHead: 2 });
  const r2 = await t.run();
  expect(statusCalls(t).length).toBeGreaterThan(0);
  expect(r2.pulled).toBe(1);
});
