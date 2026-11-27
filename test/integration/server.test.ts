import { test, expect, afterEach } from "bun:test";
import { mkdtempSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setupCycle, HUB_LOGIN } from "./cycle-helpers.ts";
import { SyncLoop, startServer, localDate } from "../../src/hub/server.ts";
import { Auth } from "../../src/hub/auth.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import { BusyError } from "../../src/shared/errors.ts";
import type { HubEvent } from "../../src/shared/types.ts";

const stops: (() => Promise<void>)[] = [];
afterEach(async () => { while (stops.length) await stops.pop()!(); });

async function loopFor(opts: { backupDir?: string; start?: string } = {}) {
  const t = await setupCycle(opts.start ? { start: opts.start } : {});
  const loop = new SyncLoop({ store: t.store, gh: t.fake, events: t.events, clock: t.clock, hubLogin: HUB_LOGIN, repo: t.fake.repo, intervalMs: 300_000, log: (l) => t.logs.push(l), backupDir: opts.backupDir });
  return { ...t, loop };
}

test("loop with FakeClock runs exactly one cycle per interval and never overlaps", async () => {
  const t = await loopFor();
  t.store.meta.set("lastBackup", t.clock.now().toISOString()); // not due
  const t0 = t.clock.now().getTime();
  await t.loop.runLoop(3);
  const cycles = t.logs.filter((l) => l.msg === "cycle");
  expect(cycles).toHaveLength(3);
  const starts = cycles.map((c) => Date.parse(c.startedAt as string));
  expect(starts).toEqual([t0 + 300_000, t0 + 600_000, t0 + 900_000]);
});

test("a cycle never starts while another runs; runNow then throws BusyError", async () => {
  const t = await loopFor();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const realRate = t.fake.rateLimit.bind(t.fake);
  t.fake.rateLimit = async () => { await gate; return realRate(); };
  const first = t.loop.runNow();
  expect(t.loop.status().running).toBe(true);
  await expect(t.loop.runNow()).rejects.toBeInstanceOf(BusyError);
  expect(await t.loop.tick()).toBe("skipped");
  release();
  await first;
  expect(t.loop.status().running).toBe(false);
});

test("POST /sync/run while a cycle runs returns 409 cycle running", async () => {
  const t = await loopFor();
  const auth = new Auth(t.store);
  const admin = auth.issue("tiago", "admin");
  const s = startServer({ store: t.store, auth, events: t.events, sync: t.loop, options: new StoreOptions(t.store), port: 0 });
  stops.push(() => s.stop());
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const realRate = t.fake.rateLimit.bind(t.fake);
  t.fake.rateLimit = async () => { await gate; return realRate(); };
  const first = t.loop.runNow();
  const r = await fetch(`${s.url}/sync/run`, { method: "POST", headers: { authorization: `Bearer ${admin}` }, body: "{}" });
  expect(r.status).toBe(409);
  expect(await r.json()).toEqual({ error: "cycle running" });
  release();
  await first;
});

test("paused state shows 'GitHub reads paused since <time>' in GET /sync", async () => {
  const t = await loopFor();
  t.fake.unreachable = true;
  const got: HubEvent[] = [];
  t.events.subscribe((e) => got.push(e));
  await t.loop.runNow();
  const st = t.loop.status();
  const since = t.store.meta.get("pausedSince")!;
  expect(st.paused).toEqual({ since, reason: "unreachable", banner: `GitHub reads paused since ${since.replace(/\.\d{3}Z$/, "Z")}` });
  const cycleEvents = got.filter((e) => e.type === "cycle");
  expect(cycleEvents.length).toBe(2);
  expect((cycleEvents.at(-1)!.data as any).paused.reason).toBe("unreachable");
  t.fake.unreachable = false;
  await t.loop.runNow();
  expect(t.loop.status().paused).toBeNull();
});

test("GET /sync carries last cycle, next cycle and budget, and no queue or errors", async () => {
  const t = await loopFor();
  t.fake.editOnGitHub(t.mine()[0]!, { title: "pulled" });
  await t.loop.runNow();
  const st = t.loop.status();
  expect(st.lastCycle).toEqual({ startedAt: expect.any(String), finishedAt: expect.any(String), durationMs: expect.any(Number), points: expect.any(Number), pulled: 1 });
  expect(st.lastCycle!.durationMs).toBeGreaterThanOrEqual(0);
  expect(st).not.toHaveProperty("queueLength");
  expect(st).not.toHaveProperty("errors");
  expect(st.budget!.limit).toBe(5000);
  expect(st.repo).toBe("Tiago-0liveira/herdr-gh-sync-sandbox");
});

test("the nightly run is the backup only: copies the store to backups/hub-YYYY-MM-DD.sqlite and keeps the last 7", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hgs-backups-"));
  for (let d = 1; d <= 8; d++) writeFileSync(join(dir, `hub-2026-11-0${d}.sqlite`), "old");
  writeFileSync(join(dir, "notes.txt"), "keep me");
  const start = new Date(2026, 10, 20, 3, 0, 0).toISOString(); // 03:00 local on 20 Nov, minus the run's 5-minute advance below
  const t = await loopFor({ backupDir: dir, start: new Date(Date.parse(start) - 300_000 + 60_000).toISOString() });
  t.store.meta.set("lastBackup", new Date(2026, 10, 19, 3, 5).toISOString());
  t.clock.advance(300_000);
  expect(await t.loop.tick()).toBe("ran");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sqlite")).sort();
  expect(files).toHaveLength(7);
  expect(files.at(-1)).toBe(`hub-${localDate(t.clock.now())}.sqlite`);
  expect(files[0]).toBe("hub-2026-11-03.sqlite");
  expect(existsSync(join(dir, "notes.txt"))).toBe(true);
  expect(t.store.meta.get("lastBackup")).not.toBeNull();
  expect(t.logs.some((l) => l.msg === "reconcile")).toBe(false);
  expect(t.fake.calls.filter((c) => c.op === "projectFields" || c.op === "assignableUsers")).toEqual([]); // no full read
  t.clock.advance(300_000);
  await t.loop.tick();
  expect(t.logs.filter((l) => l.msg === "backup")).toHaveLength(1);
});

test("user add prints a token once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hgs-hub-"));
  const hubJson = join(dir, "hub.json");
  writeFileSync(hubJson, JSON.stringify({ repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV", dbPath: join(dir, "hub.sqlite") }));
  const add = (owner: string) => Bun.spawnSync(["bun", "bin/herdr-gh-sync", "user", "add", "mbp", "--role", "write", "--owner", owner], {
    cwd: join(import.meta.dir, "../.."), env: { ...process.env, HGS_HUB_CONFIG: hubJson, GH_TOKEN: "" },
  });
  const before = add("Tiago-0liveira");
  expect(before.exitCode).toBe(1);
  expect(before.stderr.toString()).toContain("run `herdr-gh-sync init` first");
  const { Store } = await import("../../src/store/store.ts");
  const seed = new Store(join(dir, "hub.sqlite"));
  seed.meta.set("assignable", JSON.stringify(["Tiago-0liveira"]));
  seed.close();
  expect(add("tiago").exitCode).toBe(1);
  const p = add("Tiago-0liveira");
  const out = p.stdout.toString();
  expect(p.exitCode).toBe(0);
  const tokens = out.match(/hgs_[A-Za-z0-9_-]{20,}/g) ?? [];
  expect(tokens).toHaveLength(1);
  const store = new Store(join(dir, "hub.sqlite"));
  expect(new Auth(store).verify(tokens[0]!)).toEqual({ name: "mbp", role: "write", owner: "Tiago-0liveira" });
  store.close();
});

test("the hub refuses a hub.json naming another repo", () => {
  const dir = mkdtempSync(join(tmpdir(), "hgs-hub-"));
  const hubJson = join(dir, "hub.json");
  writeFileSync(hubJson, JSON.stringify({ repo: "acme/production-repo", repoId: "R_x", projectId: "PVT_x", dbPath: join(dir, "hub.sqlite") }));
  const p = Bun.spawnSync(["bun", "bin/herdr-gh-sync", "serve"], { cwd: join(import.meta.dir, "../.."), env: { ...process.env, HGS_HUB_CONFIG: hubJson, GH_TOKEN: "x" } });
  expect(p.exitCode).toBe(1);
  expect(p.stderr.toString()).toContain("refusing acme/production-repo");
  expect(existsSync(join(dir, "hub.sqlite"))).toBe(false);
});

test("the cycle event and GET /sync after a cycle both have nextCycleAt later than lastCycle.finishedAt by the interval", async () => {
  const t = await loopFor();
  t.store.meta.set("lastBackup", t.clock.now().toISOString());
  await t.loop.runLoop(1);
  const st = t.loop.status();
  const fin = Date.parse(st.lastCycle!.finishedAt);
  expect(Date.parse(st.nextCycleAt!)).toBe(fin + 300_000);
  const last = t.got.filter((e: HubEvent) => e.type === "cycle").at(-1)!.data as any;
  expect(last.running).toBe(false);
  expect(Date.parse(last.nextCycleAt)).toBe(fin + 300_000);
  expect(st.cycleIntervalS).toBe(300);
});
test("GET /sync recent holds at most 12 cycles, newest first", async () => {
  const t = await loopFor();
  t.store.meta.set("lastBackup", t.clock.now().toISOString());
  await t.loop.runLoop(14);
  const st = t.loop.status();
  expect(st.recent).toHaveLength(12);
  const at = st.recent.map((r) => Date.parse(r.at));
  expect(at).toEqual([...at].sort((a, b) => b - a));
  expect(st.recent[0]!.at).toBe(st.lastCycle!.startedAt);
  expect(st.recent[0]).toEqual({ at: st.lastCycle!.startedAt, durationMs: st.lastCycle!.durationMs, points: st.lastCycle!.points, pulled: 0 });
});

test("the nightly marker is lastBackup: a restart later the same day doesn't copy the store again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hgs-backups-"));
  const t = await loopFor({ backupDir: dir });
  t.store.meta.set("lastBackup", t.clock.now().toISOString());
  expect(await t.loop.tick()).toBe("ran");
  expect(readdirSync(dir)).toEqual([]);
  expect(t.logs.some((l) => l.msg === "backup")).toBe(false);
});
