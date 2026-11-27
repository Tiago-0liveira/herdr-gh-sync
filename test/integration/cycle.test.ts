import { test, expect } from "bun:test";
import { setupCycle, HUB_LOGIN } from "./cycle-helpers.ts";

type T = Awaited<ReturnType<typeof setupCycle>>;
const DAY = 86_400_000;
const ops = (t: T) => t.fake.calls.map((c) => c.op);
const detailCalls = (t: T) => t.fake.calls.filter((c) => c.op === "issueDetails");
const eventsFor = (t: T, type: string, n: number) => t.got.filter((e) => e.type === type && (e.data as any).issue.number === n);
const node = (t: T, n: number) => t.fake.issue(n).nodeId;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

test("C1 quiet cycle: two searches, 2 points, nothing pulled, no events", async () => {
  const t = await setupCycle();
  const r = await t.run();
  expect(ops(t)).toEqual(["rateLimit", "searchAssigned", "searchAssigned"]);
  expect(r).toMatchObject({ pulled: 0, gone: 0, expired: 0, points: 2 });
  expect(t.got).toEqual([]);
});

test("C2 a Status change without updatedAt lands without a details read", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  expect(t.store.getIssue(String(n))!.fields.Status).not.toBe("In review");
  t.fake.setStatusOnGitHub(n, "In review");
  await t.run();
  const i = t.store.getIssue(String(n))!;
  expect(i.fields.Status).toBe("In review");
  expect(i.statusChangedAt).toBe(t.clock.now().toISOString());
  expect(ops(t)).not.toContain("issueDetails");
  expect(eventsFor(t, "issue.updated", n)).toHaveLength(1);
});

test("C3 a title edit details that one issue", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  const v = t.store.getIssue(String(n))!.version;
  t.fake.editOnGitHub(n, { title: "T2" });
  await t.run();
  expect(detailCalls(t).map((c) => c.args)).toEqual([[node(t, n)]]);
  expect(t.store.getIssue(String(n))!.fields.title).toBe("T2");
  expect(t.store.getIssue(String(n))!.version).toBe(v + 1);
});

test("C4 a new assigned issue is created", async () => {
  const t = await setupCycle();
  const m = t.fake.createOnGitHub("someone", "Fresh", "made on github.com").number;
  t.fake.assignOnGitHub(m, [HUB_LOGIN]);
  await t.run();
  expect(eventsFor(t, "issue.created", m)).toHaveLength(1);
  expect(detailCalls(t).map((c) => c.args)).toEqual([[node(t, m)]]);
  expect(t.store.getIssue(String(m))!.fields.title).toBe("Fresh");
});

test("C5 an unassigned issue leaves the scope; a claimed one stays", async () => {
  const t = await setupCycle();
  const [n, k] = t.mine() as [number, number];
  t.store.claim(String(k), { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T12:00:00Z", host: null, terminal: null });
  t.fake.assignOnGitHub(n, ["alex"]);
  t.fake.assignOnGitHub(k, ["alex"]);
  const r = await t.run();
  expect(t.store.getIssue(String(n))!.gone).toBe("left the scope");
  expect(t.store.listIssues().map((i) => i.number)).not.toContain(n);
  expect(eventsFor(t, "issue.updated", n).some((e) => (e.data as any).issue.gone === "left the scope")).toBe(true);
  expect(t.store.getIssue(String(k))!.gone).toBeUndefined();
  expect(t.store.listIssues().map((i) => i.number)).toContain(k);
  expect(r.gone).toBe(1);
});

test("C6 closed on GitHub: CLOSED, closedAt set, still listed", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.closeOnGitHub(n);
  await t.run();
  const i = t.store.getIssue(String(n))!;
  expect(i.fields.state).toBe("CLOSED");
  expect(i.closedAt).not.toBeNull();
  expect(t.store.listIssues().map((x) => x.number)).toContain(n);
});

test("C7 a closed issue ages out after 30 days", async () => {
  const t = await setupCycle();
  // The seed's one closed assigned issue would age out too: reopen it so only n does.
  const old = t.fake.allIssues().find((i) => i.state === "CLOSED" && i.assignees.includes(HUB_LOGIN))!.number;
  t.fake.editOnGitHub(old, { state: "OPEN" });
  const n = t.mine().find((x) => x !== old)!;
  t.fake.closeOnGitHub(n);
  await t.run();
  expect(t.store.getIssue(String(old))!.fields.state).toBe("OPEN");
  t.clock.advance(31 * DAY);
  t.got.length = 0;
  const r = await t.run();
  expect(t.store.getIssue(String(n))).toBeNull();
  const gone = t.got.filter((e) => e.type === "issue.updated" && (e.data as any).issue.gone === "older than 30 days");
  expect(gone.map((e) => (e.data as any).issue.number)).toEqual([n]);
  expect(r.expired).toBe(1);
});

test("C8 an unknown Status re-reads the options once", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.setOptions("Status", ["Backlog", "Ready", "In progress", "In review", "Done", "Shipped"]);
  t.fake.setStatusOnGitHub(n, "Shipped");
  await t.run();
  expect(ops(t).filter((o) => o === "projectFields")).toHaveLength(1);
  const defs = JSON.parse(t.store.meta.get("fieldDefs")!) as { name: string; options: { name: string }[] }[];
  expect(defs.find((f) => f.name === "Status")!.options.map((o) => o.name)).toContain("Shipped");
  expect(t.store.getIssue(String(n))!.fields.Status).toBe("Shipped");
});

test("C9 a Status still unknown after the re-read is kept, without throwing", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.setStatusOnGitHub(n, "Ghost");
  const r = await t.run();
  expect(r.paused).toBeUndefined();
  expect(ops(t).filter((o) => o === "projectFields")).toHaveLength(1);
  expect(t.store.getIssue(String(n))!.fields.Status).toBe("Ghost");
});

test("C10 hub down for days: the closed search reaches back to the last cycle minus 10 minutes", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  const now = t.clock.now().getTime() + 300_000; // the run advances 5 minutes
  t.store.meta.set("lastCycleAt", new Date(now - 2 * DAY).toISOString());
  t.clock.advance(-DAY);
  t.fake.closeOnGitHub(n);
  t.clock.advance(DAY);
  await t.run();
  const closedQ = t.fake.calls.filter((c) => c.op === "searchAssigned").map((c) => (c.args as any).query as string).find((q) => q.includes("is:closed"))!;
  expect(closedQ).toContain(`closed:>=${iso(now - 2 * DAY - 600_000)}`);
  expect(t.store.getIssue(String(n))!.fields.state).toBe("CLOSED");
});

test("C11 the open search is paged", async () => {
  const t = await setupCycle();
  t.fake.addIssues(130, { assignees: [HUB_LOGIN] });
  const r = await t.run();
  const open = t.fake.calls.filter((c) => c.op === "searchAssigned" && ((c.args as any).query as string).includes("is:open"));
  expect(open).toHaveLength(2);
  expect(t.store.listIssues()).toHaveLength(140);
  expect(r.gone).toBe(0);
});

test("C12 a comment on GitHub is published once", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.commentOnGitHub(n, "alex", "hi");
  await t.run();
  expect(eventsFor(t, "comment.created", n)).toHaveLength(1);
  expect(t.store.getIssue(String(n))!.comments.at(-1)).toMatchObject({ author: "alex", body: "hi" });
});

test("C13 reassigned back: no longer gone", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.assignOnGitHub(n, ["alex"]);
  await t.run();
  expect(t.store.getIssue(String(n))!.gone).toBe("left the scope");
  t.got.length = 0;
  t.fake.assignOnGitHub(n, [HUB_LOGIN]);
  await t.run();
  expect(t.store.getIssue(String(n))!.gone).toBeUndefined();
  expect(eventsFor(t, "issue.updated", n)).toHaveLength(1);
});

test("C14 not on the Project: Status null", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.removeFromProjectOnGitHub(n);
  await t.run();
  expect(t.store.getIssue(String(n))!.fields.Status).toBeNull();
});

test("C15 unreachable: paused, nothing applied, lastCycleAt kept", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.editOnGitHub(n, { title: "while away" });
  t.fake.setStatusOnGitHub(n, "Done");
  const before = JSON.stringify(t.store.listIssues());
  const last = t.store.meta.get("lastCycleAt");
  t.fake.failNext("searchAssigned", "network");
  const r = await t.run();
  expect(r.paused).toBe("unreachable");
  expect(JSON.stringify(t.store.listIssues())).toBe(before);
  expect(t.store.meta.get("lastCycleAt")).toBe(last);
  expect(t.got).toEqual([]);
});

test("C17 a removed sub-issue disappears from both ends", async () => {
  const t = await setupCycle();
  const linked = (a: string, b: string) => t.fake.allLinks().some((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a));
  const [n, c] = (() => { const m = t.mine(); for (const a of m) for (const b of m) if (a !== b && !linked(node(t, a), node(t, b))) return [a, b]; throw new Error("no pair"); })();
  const link = { kind: "parent" as const, from: node(t, n), to: node(t, c) };
  const has = (id: number) => t.store.getIssue(String(id))!.links.some((l) => l.kind === "parent" && l.from === link.from && l.to === link.to);
  t.fake.linkOnGitHub(link);
  await t.run();
  expect(has(n)).toBe(true);
  expect(has(c)).toBe(true);
  t.fake.linkOnGitHub(link, true);
  await t.run();
  expect(has(n)).toBe(false);
  expect(has(c)).toBe(false);
});

test("C18 a link to an issue outside the scope is kept, with its number, and not fetched", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  const x = t.fake.allIssues().find((i) => i.state === "OPEN" && !i.assignees.includes(HUB_LOGIN))!.number;
  t.fake.assignOnGitHub(x, ["alex"]);
  t.fake.linkOnGitHub({ kind: "blocked_by", from: node(t, n), to: node(t, x) });
  await t.run();
  expect(t.store.getIssue(String(n))!.links).toContainEqual(expect.objectContaining({ kind: "blocked_by", from: node(t, n), to: node(t, x), toNumber: x }));
  expect(t.store.getIssue(String(x))).toBeNull();
  expect(detailCalls(t).flatMap((c) => c.args as string[])).not.toContain(node(t, x));
});

// ---------------------------------------------------------------- kept behavior

test("a cycle makes only read calls", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.editOnGitHub(n, { title: "T" });
  t.fake.commentOnGitHub(n, "someone", "hello");
  await t.run();
  for (const c of t.fake.calls) expect(["rateLimit", "searchAssigned", "issueDetails", "moreComments", "repoMeta", "projectFields"]).toContain(c.op);
});

test("a pulled change is broadcast with by null", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.editOnGitHub(n, { title: "From GitHub" });
  const r = await t.run();
  expect(r.pulled).toBe(1);
  const ev = eventsFor(t, "issue.updated", n)[0]!;
  expect((ev.data as any).by).toBeNull();
  expect((ev.data as any).issue.fields.title).toBe("From GitHub");
});

test("GitHub unreachable: paused, then the next reachable cycle pulls what changed", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.unreachable = true;
  const r = await t.run();
  expect(r.paused).toBe("unreachable");
  expect(t.store.meta.get("pausedSince")).toBe(t.clock.now().toISOString());
  await t.run();
  expect(t.store.meta.get("pausedSince")).not.toBe(t.clock.now().toISOString());
  t.fake.unreachable = false;
  t.fake.editOnGitHub(n, { title: "while away" });
  const r3 = await t.run();
  expect(r3.paused).toBeUndefined();
  expect(t.store.meta.get("pausedSince")).toBeNull();
  expect(t.store.getIssue(String(n))!.fields.title).toBe("while away");
});

test("budget under 10%: the cycle pauses and reads nothing past the rate limit", async () => {
  const t = await setupCycle();
  t.fake.setRemaining(499);
  const r = await t.run();
  expect(r.paused).toBe("budget");
  expect(ops(t)).toEqual(["rateLimit"]);
  expect(t.store.meta.get("pausedReason")).toBe("budget");
});

test("a comment edited on GitHub updates the hub copy", async () => {
  const t = await setupCycle();
  const n = t.mine().find((k) => t.fake.issue(k).comments.length > 0)!;
  const gc = t.fake.issue(n).comments[0]!;
  (t.fake as any).issues.get(node(t, n)).comments[0].body = "edited on github";
  t.fake.editOnGitHub(n, {});
  await t.run();
  expect(t.store.getIssue(String(n))!.comments.find((c) => c.ghId === gc.id)!.body).toBe("edited on github");
  expect(eventsFor(t, "comment.updated", n)).toHaveLength(1);
});

test("each pulled change writes one JSON log line", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.editOnGitHub(n, { title: "pulled" });
  await t.run();
  expect(t.logs.filter((l) => l.dir === "pull").map((l) => [l.issue, l.field])).toEqual([[String(n), "title"]]);
  for (const l of t.logs) expect(() => JSON.stringify(l)).not.toThrow();
});

test("a pulled issue with a label the hub doesn't know refreshes the labels once", async () => {
  const t = await setupCycle();
  const [a, b] = t.mine() as [number, number];
  t.fake.createLabelOnGitHub("area:ui", "c5def5", "The pane");
  t.fake.editOnGitHub(a, { labels: ["area:ui"] });
  await t.run();
  expect(ops(t).filter((o) => o === "repoMeta")).toHaveLength(1);
  const labels = JSON.parse(t.store.meta.get("labels")!) as { name: string; color: string; description: string | null }[];
  expect(labels.find((l) => l.name === "area:ui")).toEqual({ name: "area:ui", color: "c5def5", description: "The pane" });
  t.fake.calls = [];
  t.fake.editOnGitHub(b, { labels: ["area:ui"] });
  await t.run();
  expect(ops(t).filter((o) => o === "repoMeta")).toHaveLength(0);
});

test("a label the repo read never lists refreshes the labels once, not every cycle", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.fake.createLabelOnGitHub("zz-101st", "c5def5", null);
  const orig = t.fake.repoMeta.bind(t.fake);
  t.fake.repoMeta = async () => { const m = await orig(); return { ...m, labels: m.labels.filter((l) => l.name !== "zz-101st") }; };
  t.fake.editOnGitHub(n, { labels: ["zz-101st"] });
  await t.run();
  expect(ops(t).filter((o) => o === "repoMeta")).toHaveLength(1);
  t.fake.calls = [];
  t.fake.editOnGitHub(n, { title: "Touched again" });
  await t.run();
  expect(ops(t).filter((o) => o === "repoMeta")).toHaveLength(0);
});

test("an aged-out child stays in its held parent's links, with its number", async () => {
  const t = await setupCycle();
  const linked = (a: string, b: string) => t.fake.allLinks().some((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a));
  const [p, n] = (() => { const m = t.mine(); for (const a of m) for (const b of m) if (a !== b && !linked(node(t, a), node(t, b))) return [a, b]; throw new Error("no pair"); })();
  t.fake.linkOnGitHub({ kind: "parent", from: node(t, p), to: node(t, n) });
  t.fake.closeOnGitHub(n);
  await t.run();
  t.clock.advance(31 * DAY);
  await t.run();
  expect(t.store.getIssue(String(n))).toBeNull();
  expect(t.store.getIssue(String(p))!.links).toContainEqual(expect.objectContaining({ kind: "parent", from: node(t, p), to: node(t, n), toNumber: n }));
});

test("C16 a flagged issue closed on GitHub: the flag clears with an 'issue closed' answer by hub", async () => {
  const t = await setupCycle();
  const n = t.mine()[0]!;
  t.store.ask(String(n), { text: "Run gh auth login", by: "mbp", host: "mac", terminal: "t3" });
  t.fake.closeOnGitHub(n);
  await t.run();
  const i = t.store.getIssue(String(n))!;
  expect(i.needsYou).toBeNull();
  expect(i.comments.at(-1)).toMatchObject({ kind: "answer", author: "hub", body: "issue closed", local: true });
  const ev = eventsFor(t, "needs_you", n);
  expect(ev).toHaveLength(1);
  expect((ev[0]!.data as any).by).toBeNull();
});

test("more than half the held open issues leaving in one cycle logs a warning (one bad empty search); one doesn't", async () => {
  const t = await setupCycle();
  const mine = t.mine();
  t.fake.assignOnGitHub(mine[0]!, ["alex"]);
  await t.run();
  expect(t.logs.some((l) => l.level === "warn" && l.msg === "many issues left the scope")).toBe(false);
  for (const n of mine.slice(1)) t.fake.assignOnGitHub(n, ["alex"]);
  const r = await t.run();
  expect(r.gone).toBe(mine.length - 1);
  expect(t.logs.find((l) => l.msg === "many issues left the scope")).toMatchObject({ level: "warn", left: mine.length - 1, held: mine.length - 1 });
});
