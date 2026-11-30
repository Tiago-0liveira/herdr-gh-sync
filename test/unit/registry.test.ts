import { test, expect } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allocatePort, defaultDbPath, emptyRegistry, findRepo, isRepoName, loadRegistry, migrateFromHubJson, newToken,
  registryReader, saveRegistry, updateRegistry, withFileLock, type Registry, type RepoEntry,
} from "../../src/shared/registry.ts";
import { ValidationError } from "../../src/shared/errors.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "hgs-registry-"));
const entry = (o: Partial<RepoEntry> = {}): RepoEntry => ({
  answer: "on", repoId: "R_1", port: 7420, dbPath: "/x/hub.sqlite", token: "hgs_t", project: null, answeredAt: "2026-11-30T10:00:00.000Z", ...o,
});

test("no file → null (first run)", () => {
  expect(loadRegistry(join(tmp(), "hubs.json"))).toBeNull();
});

test("save writes mode 600 through a temp file and load reads it back", () => {
  const p = join(tmp(), "sub", "hubs.json");
  const reg: Registry = { version: 1, sleepAfterMin: 20, repos: { "a/b": entry({ project: { id: "PVT_1", number: 4, title: "Board" } }) } };
  saveRegistry(p, reg);
  expect(statSync(p).mode & 0o777).toBe(0o600);
  expect(existsSync(p + ".tmp")).toBe(false);
  expect(loadRegistry(p)).toEqual(reg);
  expect(readFileSync(p, "utf8").endsWith("\n")).toBe(true);
});

test("load fills defaults and keeps project none", () => {
  const p = join(tmp(), "hubs.json");
  writeFileSync(p, JSON.stringify({ version: 1, repos: { "a/b": { ...entry(), project: "none", repoId: undefined } } }));
  const r = loadRegistry(p)!;
  expect(r.sleepAfterMin).toBe(30);
  expect(r.repos["a/b"]!.project).toBe("none");
  expect(r.repos["a/b"]!.repoId).toBeNull();
});

test("load refuses a broken file or a bad entry", () => {
  const p = join(tmp(), "hubs.json");
  writeFileSync(p, "{nope");
  expect(() => loadRegistry(p)).toThrow(ValidationError);
  writeFileSync(p, JSON.stringify({ version: 1, repos: { "a/b": { ...entry(), answer: "maybe" } } }));
  expect(() => loadRegistry(p)).toThrow(ValidationError);
  writeFileSync(p, JSON.stringify({ version: 1, repos: { "a/b": { ...entry(), port: "x" } } }));
  expect(() => loadRegistry(p)).toThrow(ValidationError);
});

test("load keeps the optional intervalMs and steps a migrated entry carries", () => {
  const p = join(tmp(), "hubs.json");
  const e = entry({ intervalMs: 60000, steps: [{ id: "plan", label: "Plan" }] });
  writeFileSync(p, JSON.stringify({ version: 1, sleepAfterMin: 0, repos: { "a/b": e } }));
  expect(loadRegistry(p)!.repos["a/b"]).toEqual(e);
  expect(loadRegistry(p)!.sleepAfterMin).toBe(0);
});

test("defaultDbPath puts each repo in its own folder", () => {
  expect(defaultDbPath("/home/x", "Owner/Name")).toBe("/home/x/.local/share/herdr-gh-sync/repos/Owner__Name/hub.sqlite");
});

test("newToken is hgs_ + base64url of 32 bytes, different each time", () => {
  const a = newToken(), b = newToken();
  expect(a).toMatch(/^hgs_[A-Za-z0-9_-]{43}$/);
  expect(a).not.toBe(b);
});

test("isRepoName accepts owner/name only", () => {
  expect(isRepoName("a/b")).toBe(true);
  expect(isRepoName("Tiago-0liveira/herdr-gh-sync.x")).toBe(true);
  for (const bad of ["a", "a/b/c", "/b", "a/", "a b/c", ""]) expect(isRepoName(bad)).toBe(false);
});

test("findRepo matches owner/name without regard to case", () => {
  const reg: Registry = { ...emptyRegistry(), repos: { "Owner/Name": entry() } };
  expect(findRepo(reg, "owner/name")?.[0]).toBe("Owner/Name");
  expect(findRepo(reg, "other/name")).toBeNull();
  expect(findRepo(null, "owner/name")).toBeNull();
});

test("allocatePort: lowest from 7420 that no entry holds and nothing answers on", async () => {
  const reg: Registry = { ...emptyRegistry(), repos: { "a/b": entry({ port: 7420 }), "c/d": entry({ port: 7422 }), "s/x": entry({ port: 7417 }) } };
  expect(await allocatePort(reg, async () => false)).toBe(7421);
  expect(await allocatePort(reg, async (p) => p === 7421)).toBe(7423);
  expect(await allocatePort(null, async () => false)).toBe(7420);
});

test("migrateFromHubJson: one entry with hub.json's port, dbPath, repoId, project and config.json's token", () => {
  const d = tmp(), hub = join(d, "hub.json"), client = join(d, "config.json");
  writeFileSync(hub, JSON.stringify({ repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV", port: 7417, intervalMs: 300000, assignees: ["x"] }));
  writeFileSync(client, JSON.stringify({ hubUrl: "http://127.0.0.1:7417", token: "hgs_old" }));
  const reg = migrateFromHubJson({ hubJsonPath: hub, clientConfigPath: client, home: "/home/x", now: new Date("2026-11-30T09:00:00Z") })!;
  expect(reg).toEqual({
    version: 1, sleepAfterMin: 30,
    repos: {
      "Tiago-0liveira/herdr-gh-sync-sandbox": {
        answer: "on", repoId: "R_kgDOV0Sneg", port: 7417, dbPath: "/home/x/.local/share/herdr-gh-sync/hub.sqlite", token: "hgs_old",
        project: { id: "PVT_kwHOAMdnz84BsVcV", number: null, title: null }, answeredAt: "2026-11-30T09:00:00.000Z", intervalMs: 300000,
      },
    },
  });
});

test("migrateFromHubJson: hub.json's dbPath and steps kept; no client token → a new one; no hub.json → null", () => {
  const d = tmp(), hub = join(d, "hub.json");
  writeFileSync(hub, JSON.stringify({ repo: "a/b", repoId: "R", projectId: "P", dbPath: "/data/h.sqlite", steps: [{ id: "plan", label: "Plan" }] }));
  const reg = migrateFromHubJson({ hubJsonPath: hub, clientConfigPath: join(d, "none.json"), home: "/home/x", now: new Date() })!;
  const e = reg.repos["a/b"]!;
  expect(e.dbPath).toBe("/data/h.sqlite");
  expect(e.port).toBe(7417);
  expect(e.steps).toEqual([{ id: "plan", label: "Plan" }]);
  expect(e.token).toMatch(/^hgs_/);
  expect(migrateFromHubJson({ hubJsonPath: join(d, "nope.json"), clientConfigPath: join(d, "none.json"), home: "/h", now: new Date() })).toBeNull();
});

test("registryReader: the entry's sleepAfterMin and project, re-read at most once a minute", () => {
  const p = join(tmp(), "hubs.json");
  saveRegistry(p, { version: 1, sleepAfterMin: 20, repos: { "a/b": entry({ project: { id: "PVT_1", number: 4, title: "B" } }) } });
  let now = 0;
  const read = registryReader(p, "A/B", () => now);
  expect(read()).toEqual({ sleepAfterMin: 20, project: { id: "PVT_1", number: 4, title: "B" }, answer: "on" });
  saveRegistry(p, { version: 1, sleepAfterMin: 60, repos: { "a/b": entry({ project: "none", answer: "off" }) } });
  now = 59_000;
  expect(read().sleepAfterMin).toBe(20);
  now = 60_000;
  expect(read()).toEqual({ sleepAfterMin: 60, project: "none", answer: "off" });
  writeFileSync(p, "{broken");
  now = 200_000;
  expect(read()).toEqual({ sleepAfterMin: 60, project: "none", answer: "off" }); // a bad read keeps the last good one
  saveRegistry(p, { version: 1, sleepAfterMin: 60, repos: {} });
  now = 300_000;
  expect(read().answer).toBeNull(); // the entry is gone
});

test("chooseReposShown: absent = unset, round-trips true and false; the migration leaves it unset", () => {
  const p = join(tmp(), "hubs.json");
  saveRegistry(p, { ...emptyRegistry() });
  expect(loadRegistry(p)!.chooseReposShown).toBeUndefined();
  saveRegistry(p, { ...emptyRegistry(), chooseReposShown: true });
  expect(loadRegistry(p)!.chooseReposShown).toBe(true);
  saveRegistry(p, { ...emptyRegistry(), chooseReposShown: false });
  expect(loadRegistry(p)!.chooseReposShown).toBe(false);
  const d = tmp(), hub = join(d, "hub.json");
  writeFileSync(hub, JSON.stringify({ repo: "a/b", repoId: "R", projectId: "P" }));
  expect(migrateFromHubJson({ hubJsonPath: hub, clientConfigPath: join(d, "c.json"), home: "/h", now: new Date() })).not.toHaveProperty("chooseReposShown");
});

test("updateRegistry: overlapping updates each re-read inside the lock, so none is lost", async () => {
  const p = join(tmp(), "hubs.json");
  const slow = (repo: string, ms: number) => updateRegistry(p, async (reg) => {
    const r = reg ?? emptyRegistry();
    await Bun.sleep(ms); // a slow writer holding the lock
    return { ...r, repos: { ...r.repos, [repo]: entry({ port: await allocatePort(r, async () => false) }) } };
  });
  await Promise.all([slow("a/one", 30), slow("a/two", 5), updateRegistry(p, (r) => ({ ...(r ?? emptyRegistry()), sleepAfterMin: 10 }))]);
  const reg = loadRegistry(p)!;
  expect(Object.keys(reg.repos).sort()).toEqual(["a/one", "a/two"]);
  expect(new Set(Object.values(reg.repos).map((e) => e.port)).size).toBe(2);
  expect(reg.sleepAfterMin).toBe(10);
  expect(existsSync(p + ".lock")).toBe(false);
});

test("updateRegistry: fn returning null writes nothing; temp files are unique and cleaned up", async () => {
  const d = tmp(), p = join(d, "hubs.json");
  expect(await updateRegistry(p, () => null)).toBeNull();
  expect(existsSync(p)).toBe(false);
  await Promise.all([1, 2, 3, 4].map((n) => updateRegistry(p, (r) => ({ ...(r ?? emptyRegistry()), sleepAfterMin: n * 10 }))));
  expect(require("node:fs").readdirSync(d)).toEqual(["hubs.json"]);
  expect(loadRegistry(p)).not.toBeNull();
});

test("withFileLock removes a stale lock and releases on a throw", async () => {
  const d = tmp(), lock = join(d, "x.lock");
  writeFileSync(lock, "999999");
  const old = new Date(Date.now() - 60_000);
  require("node:fs").utimesSync(lock, old, old);
  expect(await withFileLock(lock, async () => 1, { staleMs: 10_000 })).toBe(1);
  await expect(withFileLock(lock, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  expect(existsSync(lock)).toBe(false);
  writeFileSync(lock, "1"); // fresh and held
  await expect(withFileLock(lock, async () => 1, { waitMs: 100 })).rejects.toThrow("busy");
});
