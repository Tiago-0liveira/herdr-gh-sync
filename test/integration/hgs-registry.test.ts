// hgs end to end against a stand-in hub: registry resolution from a checkout's origin, the x-hgs-client header,
// the hub.json migration. Temp dirs only; no network beyond 127.0.0.1.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveRegistry } from "../../src/shared/registry.ts";

const ROOT = join(import.meta.dir, "../..");
const seen: { path: string; client: string | null; auth: string | null }[] = [];
let hub: ReturnType<typeof Bun.serve>, dir: string;

beforeAll(() => {
  hub = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => {
    const path = new URL(req.url).pathname;
    seen.push({ path, client: req.headers.get("x-hgs-client"), auth: req.headers.get("authorization") });
    if (path === "/issues") return Response.json([]);
    if (path === "/sync") return Response.json({ state: "live" });
    return new Response("not found", { status: 404 });
  } });
  dir = mkdtempSync(join(tmpdir(), "hgs-reg-"));
});
afterAll(() => hub.stop(true));

async function hgs(args: string[], o: { cwd: string; env: Record<string, string> }) {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), ...o.env };
  delete env.HGS_AGENT; delete env.HC_TERMINAL_ID;
  const p = Bun.spawn(["bun", join(ROOT, "bin/hgs"), ...args], { cwd: o.cwd, env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

function checkout(name: string, origin: string): string {
  const d = join(dir, name);
  mkdirSync(join(d, "sub", "deeper"), { recursive: true });
  for (const args of [["init", "-q", d], ["-C", d, "remote", "add", "origin", origin]]) {
    const r = Bun.spawnSync(["git", ...args]);
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed`);
  }
  return d;
}

test("in a checkout of an on repo, hgs talks to its hub with the registry token and x-hgs-client: cli", async () => {
  const registry = join(dir, "r1", "hubs.json");
  saveRegistry(registry, { version: 1, sleepAfterMin: 30, repos: { "Acme/App": { answer: "on", repoId: null, port: hub.port!, dbPath: "/x", token: "hgs_app", project: null, answeredAt: "" } } });
  const cwd = join(checkout("app", "git@github.com:acme/app.git"), "sub", "deeper"); // git walks up
  seen.length = 0;
  const r = await hgs(["list", "--json"], { cwd, env: { HGS_REGISTRY: registry, HGS_HUB_CONFIG: join(dir, "none.json"), HGS_CONFIG: join(dir, "none-c.json") } });
  expect(r.code).toBe(0);
  expect(JSON.parse(r.out)).toEqual([]);
  expect(seen).toEqual([{ path: "/issues", client: "cli", auth: "Bearer hgs_app" }]);
});

test("in a checkout of an off repo: the off error, exit 1, {error} with --json", async () => {
  const registry = join(dir, "r2", "hubs.json");
  saveRegistry(registry, { version: 1, sleepAfterMin: 30, repos: { "acme/off": { answer: "off", repoId: null, port: hub.port!, dbPath: "/x", token: "t", project: null, answeredAt: "" } } });
  const cwd = checkout("off", "https://github.com/acme/off.git");
  const r = await hgs(["list", "--json"], { cwd, env: { HGS_REGISTRY: registry, HGS_HUB_CONFIG: join(dir, "none.json"), HGS_CONFIG: join(dir, "none-c.json") } });
  expect(r.code).toBe(1);
  expect(r.err).toContain("hgs sync is off for acme/off: turn it on in the pane or run hgs repo on acme/off");
  expect(JSON.parse(r.out).error).toContain("hgs sync is off for acme/off");
});

test("no hubs.json and a hub.json → migrated (mode 600; hub.json and config.json left), and hgs hubs sees the hub", async () => {
  const d = join(dir, "mig"); mkdirSync(d);
  const registry = join(d, "hubs.json"), hubJson = join(d, "hub.json"), client = join(d, "config.json");
  writeFileSync(hubJson, JSON.stringify({ repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV", port: hub.port, dbPath: join(d, "hub.sqlite") }));
  writeFileSync(client, JSON.stringify({ hubUrl: `http://127.0.0.1:${hub.port}`, token: "hgs_old" }));
  seen.length = 0;
  const r = await hgs(["hubs", "--json"], { cwd: dir, env: { HGS_REGISTRY: registry, HGS_HUB_CONFIG: hubJson, HGS_CONFIG: client } });
  expect(r.code).toBe(0);
  expect(JSON.parse(r.out)).toEqual([{ repo: "Tiago-0liveira/herdr-gh-sync-sandbox", answer: "on", port: hub.port, running: true, state: "live" }]);
  expect(statSync(registry).mode & 0o777).toBe(0o600);
  const reg = JSON.parse(readFileSync(registry, "utf8"));
  expect(reg.repos["Tiago-0liveira/herdr-gh-sync-sandbox"]).toMatchObject({ answer: "on", token: "hgs_old", port: hub.port, project: { id: "PVT_kwHOAMdnz84BsVcV", number: null, title: null } });
  expect(existsSync(hubJson) && existsSync(client)).toBe(true);
  expect(seen.find((s) => s.path === "/sync")).toEqual({ path: "/sync", client: "cli", auth: "Bearer hgs_old" });
});

test("a broken leftover hub.json doesn't stop hgs: it warns and uses config.json", async () => {
  const d = join(dir, "badmig"); mkdirSync(d);
  writeFileSync(join(d, "hub.json"), JSON.stringify({ repo: "a/b" })); // no repoId/projectId
  writeFileSync(join(d, "config.json"), JSON.stringify({ hubUrl: `http://127.0.0.1:${hub.port}`, token: "hgs_c" }));
  const r = await hgs(["list", "--json"], { cwd: dir, env: { HGS_REGISTRY: join(d, "hubs.json"), HGS_HUB_CONFIG: join(d, "hub.json"), HGS_CONFIG: join(d, "config.json") } });
  expect(r.code).toBe(0);
  expect(r.err).toContain("not migrating");
  expect(existsSync(join(d, "hubs.json"))).toBe(false);
});
