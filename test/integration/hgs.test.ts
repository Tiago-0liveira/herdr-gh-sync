import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { Auth } from "../../src/hub/auth.ts";
import { EventHub } from "../../src/hub/events.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import { startServer, type RunningServer } from "../../src/hub/server.ts";
import { initHub } from "../../src/sync/init.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { idleStatus } from "./helpers.ts";

const ROOT = join(import.meta.dir, "../..");
let server: RunningServer, store: Store, tokens: Record<string, string>, dir: string;

beforeAll(async () => {
  store = new Store(":memory:");
  await initHub({ store, gh: new FakeGitHub() });
  const auth = new Auth(store);
  tokens = { tiago: auth.issue("tiago", "admin"), mbp: auth.issue("mbp", "write", "tiago"), viewer: auth.issue("viewer", "read") };
  const sync = { status: () => ({ ...idleStatus(), queueLength: store.queueLength() }), runNow: async (o: any) => ({ startedAt: "", finishedAt: "", pulled: 0, pushed: 0, held: 0, failed: 0, conflicts: 0, points: 0, planned: o.dryRun ? ["#7 Status → \"Done\""] : undefined }) };
  server = startServer({ store, auth, events: new EventHub(), sync, options: new StoreOptions(store), port: 0 });
  dir = mkdtempSync(join(tmpdir(), "hgs-cli-"));
});
afterAll(async () => { await server.stop(); });

function cfgFor(token: string) {
  const p = join(dir, `config-${token.slice(-6)}.json`);
  writeFileSync(p, JSON.stringify({ hubUrl: server.url, token }));
  return p;
}
async function hgs(args: string[], opts: { token?: string; env?: Record<string, string>; config?: string } = {}) {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), HGS_CONFIG: opts.config ?? cfgFor(opts.token ?? tokens.tiago!), ...opts.env };
  delete env.HGS_AGENT; delete env.HC_TERMINAL_ID;
  Object.assign(env, opts.env ?? {});
  const p = Bun.spawn(["bun", "bin/hgs", ...args], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

test("hgs list --json parses as an array of 32 issues", async () => {
  const r = await hgs(["list", "--json"]);
  expect(r.code).toBe(0);
  const list = JSON.parse(r.out);
  expect(Array.isArray(list)).toBe(true);
  expect(list).toHaveLength(32);
});

test("hgs list filters and prints one line per issue", async () => {
  const r = await hgs(["list", "--status", "Ready", "--label", "bug"]);
  expect(r.code).toBe(0);
  expect(r.out.trim().split("\n").map((l) => l.split(/\s+/)[0])).toEqual(["#20", "#22"]);
});

test("hgs edit 7 --status Done then hgs show 7 --json shows Done and sync.state pending", async () => {
  expect((await hgs(["edit", "7", "--status", "Done"])).code).toBe(0);
  const r = await hgs(["show", "7", "--json"]);
  const i = JSON.parse(r.out);
  expect(i.fields.Status).toBe("Done");
  expect(i.sync.state).toBe("pending");
});

test("hgs edit adds and removes labels", async () => {
  expect((await hgs(["edit", "8", "--label+", "bug", "--label-", "enhancement"])).code).toBe(0);
  expect(JSON.parse((await hgs(["show", "8", "--json"])).out).fields.labels).toEqual(["area:core", "bug"]);
});

const ready = (id: string) => store.editIssue(id, { Status: "Ready" }, "tiago", store.getIssue(id)!.version);

test("hgs start 7 --agent claude-1 with a machine token mbp → Worker mbp/claude-1, and HC_TERMINAL_ID=t11 sets the claim's terminal", async () => {
  ready("7");
  const r = await hgs(["start", "7", "--agent", "claude-1", "--json"], { token: tokens.mbp, env: { HC_TERMINAL_ID: "t11" } });
  expect(r.code).toBe(0);
  const i = JSON.parse(r.out);
  expect(i.fields.Worker).toBe("mbp/claude-1");
  expect(i.fields.Status).toBe("In progress");
  expect(i.claim).toMatchObject({ worker: "mbp/claude-1", owner: "tiago", terminal: "t11" });
  expect(i.claim.host).toBeString();
  const s = JSON.parse((await hgs(["stop", "7", "--json"], { token: tokens.mbp })).out);
  expect(s.claim).toBeNull();
});

test("hgs start takes the agent name from HGS_AGENT", async () => {
  ready("8");
  const i = JSON.parse((await hgs(["start", "8", "--json"], { token: tokens.mbp, env: { HGS_AGENT: "codex-2" } })).out);
  expect(i.fields.Worker).toBe("mbp/codex-2");
});

test("hgs step 9 verify prints the step and --json returns the issue", async () => {
  ready("9");
  await hgs(["start", "9", "--agent", "lead-9"], { token: tokens.mbp, env: { HC_TERMINAL_ID: "t12" } });
  const r = await hgs(["step", "9", "verify"], { token: tokens.mbp });
  expect(r.code).toBe(0); expect(r.out.trim()).toBe("#9 → 8/11 Verify");
  expect(JSON.parse((await hgs(["step", "9", "verify", "--json"], { token: tokens.mbp })).out).progress.round).toBe(2);
});

test("hgs step with an unknown step exits 1 and lists the steps", async () => {
  const r = await hgs(["step", "9", "deploy"], { token: tokens.mbp });
  expect(r.code).toBe(1); expect(r.err).toContain("allowed: intake, design");
});

test("hgs config set/get/unset launch.prompt; get falls back to the default", async () => {
  const cfg = cfgFor(tokens.tiago!);
  await hgs(["config", "set", "launch.prompt", "Hi {n}"], { config: cfg });
  expect((await hgs(["config", "get", "launch.prompt"], { config: cfg })).out.trim()).toBe("Hi {n}");
  await hgs(["config", "unset", "launch.prompt"], { config: cfg });
  expect((await hgs(["config", "get", "launch.prompt"], { config: cfg })).out).toContain("factory-lead");
  await hgs(["config", "set", "launch.argv", '["claude"]'], { config: cfg });
  expect(JSON.parse(readFileSync(cfg, "utf8")).launch.argv).toEqual(["claude"]);
});

test("hgs config set launch.argv refuses anything but a JSON list of strings", async () => {
  const cfg = cfgFor(tokens.tiago!);
  expect((await hgs(["config", "set", "launch.argv", '"claude"'], { config: cfg })).code).toBe(2);
  expect((await hgs(["config", "set", "launch.argv", "[1]"], { config: cfg })).code).toBe(2);
  expect((await hgs(["config", "set", "launch.nope", "x"], { config: cfg })).code).toBe(2);
});

test("hgs edit with a stale version exits 3 and prints the current issue", async () => {
  const r = await hgs(["edit", "9", "--title", "x", "--version", "0", "--json"]);
  expect(r.code).toBe(3);
  expect(JSON.parse(r.out).current.number).toBe(9);
});

test("unknown command exits 2 with usage", async () => {
  const r = await hgs(["frobnicate"]);
  expect(r.code).toBe(2);
  expect(r.err).toContain("usage: hgs");
});

test("a read token cannot edit: exit 1 with the hub's error", async () => {
  const r = await hgs(["edit", "9", "--title", "x"], { token: tokens.viewer });
  expect(r.code).toBe(1);
  expect(r.err).toContain("needs the write role");
});

test("hgs new, comment and link", async () => {
  const n = JSON.parse((await hgs(["new", "--title", "From hgs", "--status", "Ready", "--json"])).out);
  expect(n.id).toBe("L-1");
  const c = JSON.parse((await hgs(["comment", "10", "hello there", "--json"])).out);
  expect(c.comments.at(-1).body).toBe("hello there");
  const l = JSON.parse((await hgs(["link", "13", "--relates-to", "14", "--json"])).out);
  expect(l.links.some((x: any) => x.kind === "relates_to")).toBe(true);
  const u = JSON.parse((await hgs(["link", "13", "--relates-to", "14", "--remove", "--json"])).out);
  expect(u.links.some((x: any) => x.kind === "relates_to")).toBe(false);
});

test("hgs sync status and sync run --dry-run", async () => {
  const s = JSON.parse((await hgs(["sync", "status", "--json"])).out);
  expect(s).toHaveProperty("queueLength");
  const r = JSON.parse((await hgs(["sync", "run", "--dry-run", "--json"])).out);
  expect(r.planned).toEqual(["#7 Status → \"Done\""]);
});

test("hgs user add prints the new token once", async () => {
  const r = await hgs(["user", "add", "box2", "--role", "write", "--owner", "Tiago-0liveira", "--json"]);
  expect(r.code).toBe(0);
  expect(JSON.parse(r.out).token).toMatch(/^hgs_/);
});

test("hgs user add refuses a hub name that is not a GitHub login", async () => {
  expect((await hgs(["user", "add", "box3", "--role", "write"])).code).not.toBe(0);
});

test("hgs login writes config.json with mode 600", async () => {
  const p = join(dir, "fresh", "config.json");
  const r = await hgs(["login", server.url, tokens.tiago!], { config: p });
  expect(r.code).toBe(0);
  expect(statSync(p).mode & 0o777).toBe(0o600);
  expect(JSON.parse(readFileSync(p, "utf8"))).toEqual({ hubUrl: server.url, token: tokens.tiago });
});

test("hgs login with a bad token exits 1 and writes nothing", async () => {
  const p = join(dir, "bad", "config.json");
  const r = await hgs(["login", server.url, "hgs_nope"], { config: p });
  expect(r.code).toBe(1);
  expect(() => statSync(p)).toThrow();
});

test("a non-HTTP error with --json prints {error} to stdout and the text to stderr", async () => {
  const r = await hgs(["show", "7", "--json"], { config: join(dir, "nobody", "config.json") });
  expect(r.code).toBe(1);
  expect(JSON.parse(r.out).error).toContain("not logged in");
  expect(r.err).toContain("hgs: not logged in");
});
test("hgs config set and get", async () => {
  const p = join(dir, "cfg2", "config.json");
  expect((await hgs(["config", "set", "hubUrl", "http://127.0.0.1:9"], { config: p })).code).toBe(0);
  expect((await hgs(["config", "get", "hubUrl"], { config: p })).out.trim()).toBe("http://127.0.0.1:9");
  expect((await hgs(["config", "set", "colour", "x"], { config: p })).code).toBe(2);
});

test("hgs events prints events as JSON lines", async () => {
  const env = { ...(process.env as Record<string, string>), HGS_CONFIG: cfgFor(tokens.viewer!) };
  const p = Bun.spawn(["bun", "bin/hgs", "events"], { cwd: ROOT, env, stdout: "pipe" });
  const reader = p.stdout.getReader();
  let buf = "";
  const readLine = async () => {
    while (!buf.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`hgs events ended; got ${JSON.stringify(buf)}`);
      buf += new TextDecoder().decode(value);
    }
    const i = buf.indexOf("\n"); const l = buf.slice(0, i); buf = buf.slice(i + 1); return l;
  };
  expect(JSON.parse(await readLine()).type).toBe("hello");
  await hgs(["edit", "11", "--priority", "P0"]);
  const ev = JSON.parse(await readLine());
  expect(ev.type).toBe("issue.updated");
  expect(ev.data.issue.fields.Priority).toBe("P0");
  p.kill();
}, 10000);
