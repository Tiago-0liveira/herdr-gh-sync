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
    port: 7417, dbPath: "/home/x/.local/share/herdr-gh-sync/hub.sqlite", intervalMs: 300000,
  });
});

test("loadHubConfig refuses to start when repo or project is missing", () => {
  const d = tmp(), p = join(d, "hub.json");
  writeFileSync(p, JSON.stringify({ repo: "a/b" }));
  expect(() => loadHubConfig(p, "/home/x")).toThrow(ScopeError);
  expect(() => loadHubConfig(join(d, "missing.json"), "/home/x")).toThrow(ValidationError);
});

test("config paths honour HGS_CONFIG and HGS_HUB_CONFIG", () => {
  expect(configPaths({ HGS_CONFIG: "/t/c.json", HGS_HUB_CONFIG: "/t/h.json" }, "/home/x")).toEqual({ client: "/t/c.json", hub: "/t/h.json", ghToken: "/t/gh-token" });
  expect(configPaths({}, "/home/x")).toEqual({ client: "/home/x/.config/herdr-gh-sync/config.json", hub: "/home/x/.config/herdr-gh-sync/hub.json", ghToken: "/home/x/.config/herdr-gh-sync/gh-token" });
});
