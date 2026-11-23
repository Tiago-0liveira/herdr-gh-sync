import { test, expect } from "bun:test";
import { setupCycle, HUB_LOGIN } from "./cycle-helpers.ts";
import type { GhPr } from "../../src/shared/types.ts";

const ops = (fake: { mutations: { op: string }[] }) => fake.mutations.map((m) => m.op);

test("convergence: two cycles in a row with no outside changes push nothing", async () => {
  const t = await setupCycle();
  await t.run();
  await t.run();
  expect(t.fake.mutations).toEqual([]);
});

test("convergence holds after the hub pushed its own changes", async () => {
  const t = await setupCycle();
  t.edit("8", { title: "Renamed", Priority: "P0", labels: ["bug"] });
  await t.run();
  const n = t.fake.mutations.length;
  await t.run();
  await t.run();
  expect(t.fake.mutations.length).toBe(n);
});

test("a hub edit is pending, then synced after the cycle pushes it", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  expect(t.store.getIssue("8")!.sync.state).toBe("pending");
  const r = await t.run();
  expect(r.pushed).toBe(1);
  expect(t.fake.issue(8).projectFields.Priority).toBe("P0");
  const s = t.store.getIssue("8")!.sync;
  expect(s.state).toBe("synced");
  expect(s.matchedAt).toBe(t.clock.now().toISOString());
  expect(t.store.base("8", "Priority")).toBe("P0");
});

test("five hub edits to one field in a cycle send one mutation", async () => {
  const t = await setupCycle();
  for (const s of ["Ready", "In progress", "In review", "Ready", "Done"]) t.edit("8", { Status: s });
  await t.run();
  expect(t.fake.mutations).toHaveLength(1);
  expect(t.fake.mutations[0]!.args).toMatchObject({ field: "Status", value: "Done" });
});

test("issue-level fields of one issue go in one updateIssue", async () => {
  const t = await setupCycle();
  t.edit("8", { title: "T", body: "B", assignees: ["Tiago-0liveira"] });
  await t.run();
  expect(ops(t.fake)).toEqual(["updateIssue"]);
  expect(t.fake.issue(8).title).toBe("T");
});

test("same field edited on both sides: hub value wins and exactly one 'Overwritten by hub' comment holds GitHub's value", async () => {
  const t = await setupCycle();
  t.edit("8", { Status: "Done", title: "Hub title" });
  t.fake.editOnGitHub(8, { Status: "In review", title: "GH title" });
  const r = await t.run();
  expect(r.conflicts).toBe(2);
  expect(t.fake.issue(8).projectFields.Status).toBe("Done");
  expect(t.fake.issue(8).title).toBe("Hub title");
  const overwritten = () => t.fake.issue(8).comments.filter((c) => c.body.startsWith("Overwritten by hub"));
  expect(overwritten()).toHaveLength(1);
  expect(overwritten()[0]!.body).toBe("Overwritten by hub; GitHub had:\n- **title:** GH title\n- **Status:** In review");
  const s = t.store.getIssue("8")!.sync;
  expect(s.state).toBe("conflict");
  expect(s.conflicts.map((c) => [c.field, c.ghValue, c.commentId])).toEqual([["title", "GH title", overwritten()[0]!.id], ["Status", "In review", overwritten()[0]!.id]]);
  await t.run();
  expect(overwritten()).toHaveLength(1);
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
  expect(t.fake.mutations).toEqual([]);
});

test("a new issue added to the Project on GitHub is imported", async () => {
  const t = await setupCycle();
  t.fake.createOnGitHub("someone", "Fresh", "made on github.com");
  await t.run();
  const i = t.store.getIssue("33")!;
  expect(i.fields.title).toBe("Fresh");
  expect(t.got.some((e) => e.type === "issue.created")).toBe(true);
});

test("a hub-born issue becomes exactly one GitHub issue even if the hub dies right after createIssue", async () => {
  const t = await setupCycle();
  const l = t.store.createIssue({ title: "Hub born", body: "from the hub", Status: "Ready", labels: ["bug"] }, "tiago");
  t.fake.crashAfter("createIssue");
  await t.run();
  expect(t.fake.allIssues()).toHaveLength(33);
  await t.run();
  await t.run();
  expect(t.fake.allIssues()).toHaveLength(33);
  expect(ops(t.fake).filter((o) => o === "createIssue")).toHaveLength(1);
  const gh = t.fake.issue(33);
  expect(gh.body).toBe("from the hub\n\n<!-- hub:L-1 -->");
  expect(gh.projectFields).toMatchObject({ Status: "Ready", "Created by": "tiago" });
  expect(gh.labels).toEqual(["bug"]);
  const i = t.store.getIssue(l.id)!;
  expect(i.number).toBe(33);
  expect(i.itemId).toBe(gh.itemId);
  expect(i.sync.state).toBe("synced");
  expect(t.store.getIssue("33")!.id).toBe("L-1");
  expect(t.store.listIssues()).toHaveLength(33);
});

test("a hub-born issue found by its marker in recent issues is not created again", async () => {
  const t = await setupCycle();
  t.store.createIssue({ title: "Hub born", body: "b" }, "tiago");
  await t.fake.createIssue({ title: "Hub born", body: "b\n\n<!-- hub:L-1 -->" }); // created, hub died before it could see it, not on the Project
  t.fake.mutations = [];
  t.clock.advance(3600_000); // outside the search window
  t.store.meta.set("lastSearchPull", t.clock.now().toISOString());
  t.store.meta.set("lastItemsPull", t.clock.now().toISOString());
  await t.run();
  expect(ops(t.fake)).not.toContain("createIssue");
  expect(ops(t.fake)).toContain("addToProject");
  expect(t.fake.allIssues()).toHaveLength(33);
});

test("a person's issue carrying a hub marker is not taken for the hub's create", async () => {
  const t = await setupCycle();
  t.store.createIssue({ title: "Hub born", body: "b" }, "tiago");
  t.fake.createOnGitHub("someone-else", "Copy", "pasted <!-- hub:L-1 -->", false);
  await t.run();
  expect(ops(t.fake).filter((o) => o === "createIssue")).toHaveLength(1);
  expect(t.fake.allIssues()).toHaveLength(34);
  expect(t.store.getIssue("L-1")!.number).toBe(34);
});

test("a hub comment is posted once with '**@tiago via hub:**' and its marker, even when retried", async () => {
  const t = await setupCycle();
  const c = t.store.addComment("8", "hello from the hub", "tiago");
  t.fake.crashAfter("addComment");
  await t.run();
  await t.run();
  await t.run();
  const posted = t.fake.issue(8).comments.filter((x) => x.body.includes(`<!-- hub:c${c.id} -->`));
  expect(posted).toHaveLength(1);
  expect(posted[0]!.body).toBe(`**@tiago via hub:** hello from the hub\n\n<!-- hub:c${c.id} -->`);
  const hc = t.store.getIssue("8")!.comments.find((x) => x.id === c.id)!;
  expect(hc).toMatchObject({ state: "posted", ghId: posted[0]!.id, viaHub: true, hubUser: "tiago", body: "hello from the hub" });
  expect(t.store.getIssue("8")!.comments).toHaveLength(1);
});

test("a person's comment containing a hub marker is not treated as the hub's post", async () => {
  const t = await setupCycle();
  const c = t.store.addComment("8", "mine", "tiago");
  const fakeMarker = t.fake.commentOnGitHub(8, "someone-else", `copied <!-- hub:c${c.id} -->`);
  await t.run();
  const hub = t.fake.issue(8).comments.filter((x) => x.author === HUB_LOGIN && x.body.includes(`<!-- hub:c${c.id} -->`));
  expect(hub).toHaveLength(1);
  const stored = t.store.getIssue("8")!.comments;
  expect(stored.find((x) => x.id === c.id)!.ghId).toBe(hub[0]!.id);
  const theirs = stored.find((x) => x.ghId === fakeMarker.id)!;
  expect(theirs).toMatchObject({ viaHub: false, author: "someone-else", body: "copied" });
});

test("GitHub unreachable: cycle reports paused, hub keeps accepting edits, queue drains in order on recovery", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.fake.unreachable = true;
  const r = await t.run();
  expect(r.paused).toBe("unreachable");
  expect(t.store.meta.get("pausedSince")).toBe(t.clock.now().toISOString());
  t.edit("9", { title: "second" });
  t.edit("7", { Size: "XL" });
  expect(t.store.queueLength()).toBe(3);
  const r2 = await t.run();
  expect(r2.paused).toBe("unreachable");
  expect(t.store.meta.get("pausedSince")).not.toBe(t.clock.now().toISOString());
  t.fake.unreachable = false;
  const r3 = await t.run();
  expect(r3.paused).toBeUndefined();
  expect(t.store.meta.get("pausedSince")).toBeNull();
  expect(t.fake.mutations.map((m) => (m.args as any).field ?? Object.keys((m.args as any).patch)[0])).toEqual(["Priority", "title", "Size"]);
  expect(t.store.queueLength()).toBe(0);
});

test("budget under 10%: cycle pauses and sends nothing", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.fake.setRemaining(499);
  const r = await t.run();
  expect(r.paused).toBe("budget");
  expect(t.fake.mutations).toEqual([]);
  expect(t.fake.calls.map((c) => c.op)).toEqual(["rateLimit"]);
  expect(t.store.meta.get("pausedReason")).toBe("budget");
});

test("21 closes in one cycle are held until runCycle({ force: true })", async () => {
  const t = await setupCycle();
  const open = t.store.listIssues().filter((i) => i.fields.state === "OPEN").slice(0, 21);
  for (const i of open) t.edit(i.id, { state: "CLOSED", stateReason: "COMPLETED" });
  t.edit("8", { Priority: "P0" });
  const r = await t.run();
  expect(r.held).toBe(21);
  expect(ops(t.fake)).toEqual(["setProjectField"]);
  expect(t.store.queueLength()).toBeGreaterThanOrEqual(21);
  const r2 = await t.run({ force: true });
  expect(r2.held).toBe(0);
  expect(ops(t.fake).filter((o) => o === "closeIssue")).toHaveLength(21);
  expect(t.fake.issue(open[0]!.number!).state).toBe("CLOSED");
});

test("mutations are at least 1000 ms apart", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.edit("9", { Priority: "P0" });
  t.edit("10", { Priority: "P2" });
  t.clock.sleeps = [];
  await t.run();
  expect(t.fake.mutations).toHaveLength(3);
  expect(t.clock.sleeps.filter((s) => s >= 1000).length).toBeGreaterThanOrEqual(2);
  expect(t.clock.sleeps.every((s) => s >= 1000)).toBe(true);
});

test("a permanent push error marks the change failed with its reason and is not retried", async () => {
  const t = await setupCycle();
  t.fake.setOptions("Status", ["Backlog", "Ready"]); // Done deleted on GitHub while the hub change waits
  t.edit("8", { Status: "Done" });
  const r = await t.run();
  expect(r.failed).toBe(1);
  const s = t.store.getIssue("8")!.sync;
  expect(s.state).toBe("error");
  expect(s.errors[0]).toMatchObject({ field: "Status", permanent: true, attempts: 1 });
  expect(s.errors[0]!.message).toContain("unknown option Done");
  await t.run();
  await t.run();
  expect(t.fake.calls.filter((c) => c.op === "setProjectField")).toHaveLength(1);
});

test("a transient push error stays pending and retries next cycle", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.fake.failNext("setProjectField", "network");
  await t.run();
  const s = t.store.getIssue("8")!.sync;
  expect(s.errors[0]).toMatchObject({ field: "Priority", permanent: false, attempts: 1 });
  expect(s.errors[0]!.nextTryAt).not.toBeNull();
  expect(t.store.queueLength()).toBe(1);
  await t.run();
  expect(t.fake.issue(8).projectFields.Priority).toBe("P0");
  expect(t.store.getIssue("8")!.sync.state).toBe("synced");
});

test("a rate-limited push error stays pending too", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.fake.failNext("setProjectField", "rate");
  await t.run();
  expect(t.store.queueLength()).toBe(1);
  await t.run();
  expect(t.store.queueLength()).toBe(0);
});

test("closing on GitHub does not change Status", async () => {
  const t = await setupCycle();
  t.fake.editOnGitHub(8, { state: "CLOSED", stateReason: "COMPLETED" });
  await t.run();
  const i = t.store.getIssue("8")!;
  expect(i.fields.state).toBe("CLOSED");
  expect(i.fields.Status).toBe("Ready");
  expect(t.fake.mutations).toEqual([]);
});

test("closing in the hub sends closeIssue with the reason and leaves Status alone", async () => {
  const t = await setupCycle();
  t.edit("8", { state: "CLOSED", stateReason: "NOT_PLANNED" });
  await t.run();
  expect(t.fake.mutations).toEqual([{ op: "closeIssue", args: { nodeId: t.fake.issue(8).nodeId, reason: "NOT_PLANNED", duplicateOf: null } }]);
  expect(t.fake.issue(8).projectFields.Status).toBe("Ready");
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

test("dryRun lists planned pushes and sends nothing", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.store.createIssue({ title: "new" }, "tiago");
  t.store.addComment("9", "c", "tiago");
  const r = await t.run({ dryRun: true });
  expect(t.fake.mutations).toEqual([]);
  expect(r.planned).toEqual(["create L-1", "#8 Priority → \"P0\"", "#9 comment create"]);
  expect(t.store.queueLength()).toBe(3);
});

test("links changed on both sides end as the union minus each side's removals", async () => {
  const t = await setupCycle();
  const n = (k: number) => t.fake.issue(k).nodeId;
  // seeded: #11 and #12 are blocked by #10
  t.store.setLinks("11", t.store.getLinks("11").filter((l) => !(l.kind === "blocked_by" && l.to === n(10))), "tiago"); // hub removes 11←10
  t.store.setLinks("14", [...t.store.getLinks("14"), { kind: "blocked_by", from: n(14), to: n(15) }], "tiago");         // hub adds 14←15
  t.fake.linkOnGitHub({ kind: "blocked_by", from: n(12), to: n(10) }, true);                                             // GitHub removes 12←10
  t.fake.linkOnGitHub({ kind: "relates_to", from: n(16), to: n(17) });                                                   // GitHub adds 16~17
  await t.run();
  const key = (l: { kind: string; from: string; to: string }) => `${l.kind}:${l.from}>${l.to}`;
  const gh = new Set(t.fake.allLinks().map(key));
  expect(gh.has(`blocked_by:${n(11)}>${n(10)}`)).toBe(false);
  expect(gh.has(`blocked_by:${n(12)}>${n(10)}`)).toBe(false);
  expect(gh.has(`blocked_by:${n(14)}>${n(15)}`)).toBe(true);
  const hub = new Set(t.store.listIssues().flatMap((i) => i.links).map(key));
  expect([...hub].sort()).toEqual([...gh].sort());
  expect(ops(t.fake).sort()).toEqual(["addLink", "removeLink"]);
  await t.run();
  expect(t.fake.mutations).toHaveLength(2);
});

test("editing a hub comment updates the GitHub comment; deleting it deletes the GitHub comment", async () => {
  const t = await setupCycle();
  const c = t.store.addComment("8", "first", "tiago");
  await t.run();
  t.store.editComment(c.id, "second", "tiago");
  await t.run();
  const gh = () => t.fake.issue(8).comments.filter((x) => x.body.includes(`<!-- hub:c${c.id} -->`));
  expect(gh()[0]!.body).toBe(`**@tiago via hub:** second\n\n<!-- hub:c${c.id} -->`);
  t.store.deleteComment(c.id, "tiago");
  await t.run();
  expect(gh()).toHaveLength(0);
  expect(t.store.getIssue("8")!.comments.find((x) => x.id === c.id)!.deleted).toBe(true);
  expect(ops(t.fake)).toEqual(["addComment", "updateComment", "deleteComment"]);
  await t.run();
  expect(t.fake.mutations).toHaveLength(3);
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

test("each pushed or pulled change writes one JSON log line", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.fake.editOnGitHub(9, { title: "pulled" });
  await t.run();
  const changes = t.logs.filter((l) => l.dir === "push" || l.dir === "pull");
  expect(changes.map((l) => [l.dir, l.issue, l.field])).toEqual([["pull", "9", "title"], ["push", "8", "Priority"]]);
  for (const l of t.logs) expect(() => JSON.stringify(l)).not.toThrow();
});

test("an agent's comment credits the machine token's owner and names the claiming agent", async () => {
  const t = await setupCycle();
  t.store.putUser({ name: "mbp", hash: "h-mbp", role: "write", owner: HUB_LOGIN });
  t.store.claim("8", { worker: "mbp/claude-1", owner: HUB_LOGIN, since: t.clock.now().toISOString(), host: null, terminal: null });
  const c = t.store.addComment("8", "fixed in the worktree", "mbp");
  await t.run();
  const posted = t.fake.issue(8).comments.filter((x) => x.body.includes(`<!-- hub:c${c.id} -->`));
  expect(posted.map((x) => x.body)).toEqual([`**@${HUB_LOGIN} via hub (mbp/claude-1):** fixed in the worktree\n\n<!-- hub:c${c.id} -->`]);
  await t.run();
  expect(t.store.getIssue("8")!.comments.find((x) => x.id === c.id)).toMatchObject({ hubUser: "mbp", viaHub: true, body: "fixed in the worktree" });
});

test("a machine token without a claim on the issue is named by its token", async () => {
  const t = await setupCycle();
  t.store.putUser({ name: "mbp", hash: "h-mbp", role: "write", owner: HUB_LOGIN });
  const c = t.store.addComment("8", "looked at it", "mbp");
  await t.run();
  expect(t.fake.issue(8).comments.some((x) => x.body === `**@${HUB_LOGIN} via hub (mbp):** looked at it\n\n<!-- hub:c${c.id} -->`)).toBe(true);
});

test("a credited agent comment found on GitHub without its hub row is read back as the token's comment", async () => {
  const t = await setupCycle();
  t.fake.commentOnGitHub(8, HUB_LOGIN, `**@${HUB_LOGIN} via hub (mbp/claude-1):** from before a store loss`);
  await t.run();
  expect(t.store.getIssue("8")!.comments.at(-1)).toMatchObject({ hubUser: "mbp", viaHub: true, body: "from before a store loss" });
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
  t.edit("8", { Priority: "P0" });
  const r = await t.run();
  expect(r.paused).toBeUndefined();
  expect(r.pushed).toBe(1); // the push phase still ran
  expect(t.logs.some((l) => l.msg === "pr refresh failed" && l.permanent === true)).toBe(true);
  t.fake.setPrOnGitHub(8, { ...PR, review: "APPROVED", reviewsOnHead: 1 });
  await drain(t); // the push touched #8 on GitHub: let the search window pass it
  t.fake.setPrOnGitHub(8, { ...PR, review: "CHANGES_REQUESTED", reviewsOnHead: 2 });
  const r2 = await t.run();
  expect(statusCalls(t).length).toBeGreaterThan(0);
  expect(r2.pulled).toBe(1);
});
