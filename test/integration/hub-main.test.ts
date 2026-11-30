// The hub's command line up to the point it would reach GitHub: no network, no real config.
import { test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveRegistry } from "../../src/shared/registry.ts";

const ROOT = join(import.meta.dir, "../..");
const dir = mkdtempSync(join(tmpdir(), "hgs-hubmain-"));
const registry = join(dir, "hubs.json");
saveRegistry(registry, {
  version: 1, sleepAfterMin: 30,
  repos: { "a/off": { answer: "off", repoId: null, port: 7499, dbPath: join(dir, "off.sqlite"), token: "hgs_x", project: null, answeredAt: "" } },
});

async function hub(args: string[]) {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), HGS_REGISTRY: registry, HGS_HUB_CONFIG: join(dir, "hub.json"), HGS_CONFIG: join(dir, "config.json"), GH_TOKEN: "" };
  const p = Bun.spawn(["bun", "bin/herdr-gh-sync", ...args], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

test("no --repo → usage, exit 2", async () => {
  const r = await hub(["serve"]);
  expect(r.code).toBe(2);
  expect(r.err).toContain("--repo owner/name");
});

test("a repo the registry doesn't hold → exit 1 naming hgs repo on", async () => {
  const r = await hub(["serve", "--repo", "x/y"]);
  expect(r.code).toBe(1);
  expect(r.err).toContain("hgs repo on x/y");
});

test("serve refuses a repo that is off, before any GitHub call", async () => {
  const r = await hub(["serve", "--repo", "A/Off"]);
  expect(r.code).toBe(1);
  expect(r.err).toContain("hgs sync is off for a/off: turn it on in the pane or run hgs repo on a/off");
});
