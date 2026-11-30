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
import { FakeClock } from "../fakes/clock.ts";
import { idleStatus } from "./helpers.ts";

const ROOT = join(import.meta.dir, "../..");
let server: RunningServer, store: Store, tokens: Record<string, string>, dir: string;

beforeAll(async () => {
  const clock = new FakeClock("2026-11-19T12:00:00Z");
  store = new Store(":memory:", { now: () => clock.now() });
  const gh = new FakeGitHub({ clock });
  // The hub imports its own login's issues: assign the whole seed to it so the store holds all 32.
  for (const i of gh.allIssues()) gh.assignOnGitHub(i.number, [...new Set([...i.assignees, "Tiago-0liveira"])]);
  await initHub({ store, gh, repo: gh.repo });
  const auth = new Auth(store);
  tokens = { tiago: auth.issue("tiago", "admin"), mbp: auth.issue("mbp", "write", "tiago"), viewer: auth.issue("viewer", "read") };
  const sync = { status: () => idleStatus(), runNow: async () => ({ startedAt: "", finishedAt: "", pulled: 3, gone: 0, expired: 0, points: 2 }) };
  server = startServer({ store, auth, events: new EventHub(), sync, options: new StoreOptions(store), port: 0 });
  dir = mkdtempSync(join(tmpdir(), "hgs-cli-"));
});
afterAll(async () => { await server.stop(); });

function cfgFor(token: string) {
  const p = join(dir, `config-${token.slice(-6)}.json`);
  writeFileSync(p, JSON.stringify({ hubUrl: server.url, token }));
  return p;
}
/** Runs outside any git checkout with no registry, so hgs uses config.json (the legacy login), and never the real ~/.config. */
const isolated = () => ({ HGS_REGISTRY: join(dir, "no-hubs.json"), HGS_HUB_CONFIG: join(dir, "no-hub.json") });
async function hgs(args: string[], opts: { token?: string; env?: Record<string, string>; config?: string } = {}) {
  const env: Record<string, string> = { ...(process.env as Record<string, string>), ...isolated(), HGS_CONFIG: opts.config ?? cfgFor(opts.token ?? tokens.tiago!), ...opts.env };
  delete env.HGS_AGENT; delete env.HC_TERMINAL_ID;
  Object.assign(env, opts.env ?? {});
  const p = Bun.spawn(["bun", join(ROOT, "bin/hgs"), ...args], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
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

/** Status is GitHub's: a test moves it the way a cycle would. */
const ready = (id: string) => store.applyPull(id, { Status: "Ready" });

test("hgs start 7 --agent claude-1 with a machine token mbp → claim mbp/claude-1, Status kept, and HC_TERMINAL_ID=t11 sets the claim's terminal", async () => {
  ready("7");
  const r = await hgs(["start", "7", "--agent", "claude-1", "--json"], { token: tokens.mbp, env: { HC_TERMINAL_ID: "t11" } });
  expect(r.code).toBe(0);
  const i = JSON.parse(r.out);
  expect(i.claim.worker).toBe("mbp/claude-1");
  expect(i.fields.Status).toBe("Ready");
  expect(i.claim).toMatchObject({ worker: "mbp/claude-1", owner: "tiago", terminal: "t11" });
  expect(i.claim.host).toBeString();
  const s = JSON.parse((await hgs(["stop", "7", "--json"], { token: tokens.mbp })).out);
  expect(s.claim).toBeNull();
});

test("hgs start takes the agent name from HGS_AGENT", async () => {
  ready("8");
  const i = JSON.parse((await hgs(["start", "8", "--json"], { token: tokens.mbp, env: { HGS_AGENT: "codex-2" } })).out);
  expect(i.claim.worker).toBe("mbp/codex-2");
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

test("unknown command exits 2 with usage", async () => {
  const r = await hgs(["frobnicate"]);
  expect(r.code).toBe(2);
  expect(r.err).toContain("usage: hgs");
});

test("a read token cannot start: exit 1 with the hub's error", async () => {
  ready("10");
  const r = await hgs(["start", "10", "--agent", "x"], { token: tokens.viewer });
  expect(r.code).toBe(1);
  expect(r.err).toContain("needs the write role");
});

test("removed commands", async () => {
  for (const args of [["new", "--title", "x"], ["edit", "12", "--title", "x"], ["comment", "12", "hi"], ["link", "12", "--parent", "7"]]) {
    const r = await hgs(args);
    expect(r.code).toBe(2);
    expect(r.err).toContain("unknown command");
  }
  expect((await hgs(["sync", "run", "--dry-run"])).code).toBe(2);
});

test("hgs sync status and sync run", async () => {
  const s = JSON.parse((await hgs(["sync", "status", "--json"])).out);
  expect(s).toHaveProperty("lastCycle");
  expect(s).not.toHaveProperty("queueLength");
  const r = await hgs(["sync", "run"]);
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("pulled 3, 2 points");
  expect((await hgs(["sync", "run", "--force"])).code).toBe(2);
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
  const env = { ...(process.env as Record<string, string>), ...isolated(), HGS_CONFIG: cfgFor(tokens.viewer!) };
  const p = Bun.spawn(["bun", join(ROOT, "bin/hgs"), "events"], { cwd: dir, env, stdout: "pipe" });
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
  ready("11");
  await hgs(["start", "11", "--agent", "ev-1"], { token: tokens.mbp });
  const ev = JSON.parse(await readLine());
  expect(ev.type).toBe("issue.updated");
  expect(ev.data.issue.claim.worker).toBe("mbp/ev-1");
  p.kill();
}, 10000);

// ---------------------------------------------------------------- Needs you: ask, note, resume

const questions = (i: { comments: { local: boolean; kind: string | null; body: string; options: string[] | null }[] }) =>
  i.comments.filter((c) => c.local && c.kind === "question");

test("hgs ask flags the issue from the agent's terminal and stores the question", async () => {
  const r = await hgs(["ask", "12", "Run", "gh", "auth", "login"], { token: tokens.mbp, env: { HC_TERMINAL_ID: "t3" } });
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("asked on #12: waiting for the author");
  const i = JSON.parse((await hgs(["show", "12", "--json"])).out);
  expect(i.needsYou.terminal).toBe("t3");
  expect(questions(i).at(-1)!.body).toBe("Run gh auth login");
});

test("hgs ask --option sends the choices in order; 7 options exit 1 with the hub's message", async () => {
  const r = await hgs(["ask", "12", "Which", "store?", "--option", "SQLite", "--option", "Postgres"], { token: tokens.mbp });
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("asked on #12: waiting for the author (2 options)");
  const i = JSON.parse((await hgs(["show", "12", "--json"])).out);
  expect(questions(i).at(-1)!.options).toEqual(["SQLite", "Postgres"]);
  const seven = ["a", "b", "c", "d", "e", "f", "g"].flatMap((o) => ["--option", o]);
  const bad = await hgs(["ask", "12", "Too", "many", ...seven], { token: tokens.mbp });
  expect(bad.code).toBe(1);
  expect(bad.err).toContain("at most 6 options");
});

test("hgs ask: -- ends the flags, so the text can hold --words; one option prints (1 option)", async () => {
  const r = await hgs(["ask", "12", "--option", "yes", "--", "run", "it", "with", "--force?"], { token: tokens.mbp });
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("asked on #12: waiting for the author (1 option)");
  const i = JSON.parse((await hgs(["show", "12", "--json"])).out);
  expect(questions(i).at(-1)!.body).toBe("run it with --force?");
  expect(questions(i).at(-1)!.options).toEqual(["yes"]);
  // put the two-option question back on top for the next test
  expect((await hgs(["ask", "12", "Which", "store?", "--option", "SQLite", "--option", "Postgres"], { token: tokens.mbp })).code).toBe(0);
});

test("hgs show prints a question's options under it", async () => {
  const r = await hgs(["show", "12"]);
  expect(r.out.split("\n")).toContain("  options: SQLite · Postgres");
});

test("hgs note adds a local note", async () => {
  const r = await hgs(["note", "12", "tests", "pass"], { token: tokens.mbp });
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("noted on #12");
  const i = JSON.parse((await hgs(["show", "12", "--json"])).out);
  expect(i.comments.at(-1)).toMatchObject({ local: true, kind: "note", body: "tests pass" });
});

test("hgs list marks a flagged issue [needs you] and shows no sync state", async () => {
  const lines = (await hgs(["list"])).out.trim().split("\n");
  expect(lines.find((l) => l.startsWith("#12 "))!.endsWith("[needs you]")).toBe(true);
  expect(lines.some((l) => l.includes("(pending)"))).toBe(false);
});

test("hgs resume clears the flag; again says nothing was waiting, exit 0", async () => {
  const r = await hgs(["resume", "12"], { token: tokens.mbp });
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("resumed #12");
  expect(JSON.parse((await hgs(["show", "12", "--json"])).out).needsYou).toBeNull();
  const again = await hgs(["resume", "12"], { token: tokens.mbp });
  expect(again.code).toBe(0);
  expect(again.out.trim()).toBe("nothing was waiting on #12");
});

test("hgs show prints the flag and tags local comments", async () => {
  await hgs(["ask", "13", "Approve the migration?"], { token: tokens.mbp });
  const r = await hgs(["show", "13"]);
  expect(r.code).toBe(0);
  expect(r.out).toContain("Needs you since");
  expect(r.out).toContain("· local question");
  expect(r.out).not.toContain("Priority:");
});

test("hgs ask, note and resume --json print the issue", async () => {
  expect(JSON.parse((await hgs(["note", "13", "hi", "--json"], { token: tokens.mbp })).out).number).toBe(13);
  expect(JSON.parse((await hgs(["ask", "13", "again", "--json"], { token: tokens.mbp })).out).needsYou).not.toBeNull();
  expect(JSON.parse((await hgs(["resume", "13", "--json"], { token: tokens.mbp })).out).needsYou).toBeNull();
});

test("hgs resume on a stale version exits 3 and names the current version", async () => {
  // A hub whose issue changes between show and clear: clear answers 409 with the current issue.
  const flagged = { id: "5", number: 5, version: 4, needsYou: { at: "x", by: "mbp", host: null, terminal: null }, fields: { title: "t" }, comments: [] };
  const fake = Bun.serve({ port: 0, fetch: (req) => new URL(req.url).pathname.endsWith("/clear")
    ? Response.json({ error: "stale version", current: { ...flagged, version: 5 } }, { status: 409 })
    : Response.json(flagged) });
  try {
    const p = join(dir, "stale.json");
    writeFileSync(p, JSON.stringify({ hubUrl: `http://127.0.0.1:${fake.port}`, token: "x" }));
    const r = await hgs(["resume", "5"], { config: p });
    expect(r.code).toBe(3);
    expect(r.out).toContain("now v5");
  } finally { fake.stop(true); }
});
