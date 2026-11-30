import { test, expect } from "bun:test";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadClientConfig, saveClientConfig, loadHubConfig, configPaths } from "../../src/shared/config.ts";
import { ScopeError, ValidationError } from "../../src/shared/errors.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "hgs-config-"));

test("saveClientConfig writes mode 600 and merges with what is there", () => {
  const p = join(tmp(), "sub", "config.json");
  saveClientConfig(p, { hubUrl: "http://127.0.0.1:7417" });
  saveClientConfig(p, { token: "hgs_x" });
  expect(statSync(p).mode & 0o777).toBe(0o600);
  expect(loadClientConfig(p)).toEqual({ hubUrl: "http://127.0.0.1:7417", token: "hgs_x" });
});

test("loadClientConfig of a missing file is empty", () => expect(loadClientConfig(join(tmp(), "none.json"))).toEqual({}));

test("loadHubConfig fills defaults", () => {
  const d = tmp(), p = join(d, "hub.json");
  writeFileSync(p, JSON.stringify({ repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV" }));
  expect(loadHubConfig(p, "/home/x")).toEqual({
    repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV",
    port: 7417, dbPath: "/home/x/.local/share/herdr-gh-sync/hub.sqlite", intervalMs: 300000, steps: null, ignoredKeys: [],
  });
});

test("loadHubConfig refuses to start when repo or project is missing", () => {
  const d = tmp(), p = join(d, "hub.json");
  writeFileSync(p, JSON.stringify({ repo: "a/b" }));
  expect(() => loadHubConfig(p, "/home/x")).toThrow(ScopeError);
  expect(() => loadHubConfig(join(d, "missing.json"), "/home/x")).toThrow(ValidationError);
});

test("loadHubConfig reads steps and refuses malformed ones", () => {
  const d = tmp(), p = join(d, "hub.json");
  const base = { repo: "a/b", repoId: "R", projectId: "P" };
  const load = (extra: object) => { writeFileSync(p, JSON.stringify({ ...base, ...extra })); return loadHubConfig(p, "/home/x"); };
  expect(load({}).steps).toBeNull();
  expect(load({ steps: [{ id: "plan", label: "Plan" }] }).steps).toEqual([{ id: "plan", label: "Plan" }]);
  expect(() => load({ steps: [{ id: "Bad Id", label: "x" }] })).toThrow(ValidationError);
  expect(() => load({ steps: [{ id: "ok", label: "" }] })).toThrow(ValidationError);
});

test("assignees is ignored", () => {
  const d = tmp(), p = join(d, "hub.json");
  const base = { repo: "a/b", repoId: "R", projectId: "P" };
  const load = (extra: object) => { writeFileSync(p, JSON.stringify({ ...base, ...extra })); return loadHubConfig(p, "/home/x"); };
  for (const assignees of [["x"], "all", []]) {
    const c = load({ assignees });
    expect(c.ignoredKeys).toEqual(["assignees"]);
    expect(c).not.toHaveProperty("assignees");
  }
  expect(load({}).ignoredKeys).toEqual([]);
});

test("config paths honour HGS_CONFIG, HGS_HUB_CONFIG and HGS_REGISTRY", () => {
  expect(configPaths({ HGS_CONFIG: "/t/c.json", HGS_HUB_CONFIG: "/t/h.json", HGS_REGISTRY: "/t/r.json" }, "/home/x")).toEqual({ client: "/t/c.json", hub: "/t/h.json", ghToken: "/t/gh-token", registry: "/t/r.json" });
  expect(configPaths({}, "/home/x")).toEqual({ client: "/home/x/.config/herdr-gh-sync/config.json", hub: "/home/x/.config/herdr-gh-sync/hub.json", ghToken: "/home/x/.config/herdr-gh-sync/gh-token", registry: "/home/x/.config/herdr-gh-sync/hubs.json" });
});

test("loadClientConfig keeps launch, reviewers and reviewPrompt and drops malformed ones", () => {
  const p = join(tmp(), "c.json");
  const load = (o: object) => { writeFileSync(p, JSON.stringify(o)); return loadClientConfig(p); };
  const good = load({ launch: { program: "hc", argv: ["claude"], name: "n", prompt: "p", base: "main" }, reviewers: [{ name: "C", argv: ["claude"] }], reviewPrompt: "r" });
  expect(good).toEqual({ launch: { program: "hc", argv: ["claude"], name: "n", prompt: "p", base: "main" }, reviewers: [{ name: "C", argv: ["claude"] }], reviewPrompt: "r" });
  const bad = load({ launch: { argv: "claude", name: 3, program: "hc" }, reviewers: [{ name: "C" }, "x"], reviewPrompt: 4 });
  expect(bad.launch).toEqual({ program: "hc" });
  expect(bad.launch!.argv).toBeUndefined();
  expect(bad.reviewers).toBeUndefined(); expect(bad.reviewPrompt).toBeUndefined();
});
