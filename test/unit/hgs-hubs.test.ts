// hgs and the registry, with every outside call faked: git, gh, hc, sh, kill, ports, the lookup and the hub API.
import { test, expect } from "bun:test";
import { COMMANDS, parseArgs, type Ctx } from "../../src/cli/commands.ts";
import { hubStart, hubStop, resolveHub } from "../../src/cli/hubs.ts";
import { emptyRegistry, loadRegistry, saveRegistry, updateRegistry, type Registry, type RepoEntry } from "../../src/shared/registry.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Lookup } from "../../src/sync/lookup.ts";
import type { HubClient } from "../../src/cli/client.ts";

type Call = { cmd: string; args: string[] };
type Term = { address: string; labels: Record<string, string>; argv?: string[]; port?: number; state?: "live" | "finished"; exit_code?: number | null };
type Reply = { code: number; stdout?: string; stderr?: string };

const entry = (o: Partial<RepoEntry> = {}): RepoEntry => ({
  answer: "on", repoId: "R_1", port: 7420, dbPath: "/d/hub.sqlite", token: "hgs_tok", project: null, answeredAt: "2026-11-30T09:00:00.000Z", ...o,
});
const PROJ = { id: "PVT_4", number: 4, title: "Roadmap", statusOptions: [{ name: "Todo", color: "GRAY" }] };

function fake(o: {
  registry?: Registry | null; up?: number[]; origins?: Record<string, string>; hc?: boolean; files?: Record<string, string>;
  legacy?: { hubUrl?: string; token?: string }; lookup?: Partial<Lookup>; onRun?: (c: Call) => Reply | undefined;
  sync?: Record<number, Record<string, unknown>>; startUp?: boolean;
  /** A real hubs.json (with its lock) instead of the in-memory one. */
  file?: string;
  /**
   * Herdr terminals, answered in hc's real shapes (hc-shapes.md): `hc ls --json --label…` keeps those carrying ALL the
   * labels and lists no labels; `hc get --json` has labels, argv, pid, state, exit_code; `hc run --bg --json` adds one.
   */
  terminals?: Term[];
  /** The started hub exits at once with this code (hc) / its pid vanishes (nohup), the port never answering. */
  dies?: number;
  /** pid → its command line, for `ps -p <pid> -o command=`. */
  procs?: Record<string, string>;
} = {}) {
  let mem: Registry | null = o.registry === undefined ? null : structuredClone(o.registry);
  if (o.file && mem) saveRegistry(o.file, mem);
  const current = () => (o.file ? loadRegistry(o.file) : mem);
  const up = new Set(o.up ?? []);
  const calls: Call[] = [], saved: Registry[] = [], outs: string[] = [], lookups: string[][] = [], posts: { url: string; project: unknown }[] = [];
  const files = { ...(o.files ?? {}) };
  const terms: Term[] = [...(o.terminals ?? [])];
  let nextTerm = 1;
  const lsEntry = (t: Term) => ({ address: t.address, agent: "bun", cwd: "/opt/hgs", state: t.state ?? "live", turn: 0 });
  const getEntry = (t: Term) => ({
    address: t.address, argv: t.argv ?? ["scripts/run-hub.sh", "serve"], cols: 200, created_ms: 1796058788423, cwd: "/opt/hgs", die_with_parent: false,
    exit_code: t.exit_code ?? null, finished_ms: t.exit_code == null ? null : 1796058790000, identity: "ghostty", keep: false, labels: t.labels, name: null,
    notify: true, parent: null, pid: 88539, reason: null, reported: false, rm: false, rows: 120, screen: "exact", signal: null, state: t.state ?? "live",
    status: null, status_ms: null, template: null, title: "", turn: 0,
  });
  const locks = new Map<string, Promise<unknown>>();
  let t = Date.parse("2026-11-30T10:00:00Z");
  const run = async (cmd: string, args: string[]) => {
    const c = { cmd, args }; calls.push(c);
    const custom = o.onRun?.(c);
    if (custom) return { stdout: "", stderr: "", ...custom };
    if (cmd === "git" && args[2] === "remote") {
      const url = o.origins?.[args[1]!];
      return url ? { code: 0, stdout: url + "\n", stderr: "" } : { code: 2, stdout: "", stderr: "not a git repository" };
    }
    if (cmd === "gh") return { code: 0, stdout: "gho_x\n", stderr: "" };
    if (cmd === "hc" && args[0] === "ls") {
      if (!o.hc && !o.terminals) return { code: 1, stdout: "", stderr: "no herdr" };
      const want = args.flatMap((a, i) => (args[i - 1] === "--label" ? [a] : []));
      const list = terms.filter((t) => want.every((w) => { const [k, v] = w.split("="); return t.labels[k!] === v; })).map(lsEntry);
      return { code: 0, stdout: JSON.stringify({ hidden_finished: 0, terminals: list }), stderr: "" };
    }
    if (cmd === "hc" && args[0] === "get") {
      const t = terms.find((x) => x.address === args.at(-1));
      return t && args.includes("--json") ? { code: 0, stdout: JSON.stringify(getEntry(t)), stderr: "" } : { code: 1, stdout: "", stderr: "no such terminal" };
    }
    if (cmd === "hc" && args[0] === "kill") {
      const i = terms.findIndex((x) => x.address === args[1]);
      if (i < 0) return { code: 1, stdout: "", stderr: "no such terminal" };
      if (terms[i]!.port) up.delete(terms[i]!.port!);
      terms.splice(i, 1);
      return { code: 0, stdout: "", stderr: "" };
    }
    if (cmd === "ps") { const c = o.procs?.[args[1]!]; return c ? { code: 0, stdout: c + "\n", stderr: "" } : { code: 1, stdout: "", stderr: "" }; }
    if (cmd === "kill" && args[0] === "-0") return { code: o.dies === undefined ? 0 : 1, stdout: "", stderr: "" };
    if (cmd === "kill") { if (!o.procs?.[args[0]!]) return { code: 1, stdout: "", stderr: "no such process" }; delete o.procs[args[0]!]; for (const p of [...up]) up.delete(p); return { code: 0, stdout: "", stderr: "" }; }
    const startUp = () => {
      const e = Object.entries(current()?.repos ?? {}).find(([k]) => args.includes(k))?.[1];
      if (e && o.startUp !== false && o.dies === undefined) up.add(e.port);
      return e;
    };
    if (cmd === "hc" && args[0] === "run") {
      const e = startUp();
      const sep = args.indexOf("--");
      const labels = Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === "--label" && i < sep ? [a.split("=") as [string, string]] : [])));
      const t: Term = { address: `t${nextTerm++}x`, labels, argv: args.slice(sep + 1), port: e?.port, ...(o.dies !== undefined ? { state: "finished", exit_code: o.dies } : {}) };
      terms.push(t);
      return { code: 0, stdout: JSON.stringify(lsEntry({ ...t, state: "live" })) + "\n", stderr: "" };
    }
    if (cmd === "sh") { startUp(); return { code: 0, stdout: "5151\n", stderr: "" }; }
    return { code: 0, stdout: "", stderr: "" };
  };
  const ctx: Ctx = {
    json: true, out: (s) => outs.push(s), run,
    makeClient: (url: string) => ({
      syncStatus: async () => ({ state: "live", projects: [{ ...PROJ, held: 2 }], points: { avgPerFetch: 7.5 }, ...(o.sync?.[Number(url.split(":").at(-1))] ?? {}) }),
      setProject: async (project: unknown) => { posts.push({ url, project }); return {}; },
    }) as unknown as HubClient,
    config: { load: () => o.legacy ?? {}, save: () => {} },
    registry: o.file ? { load: () => loadRegistry(o.file!), update: (fn) => updateRegistry(o.file!, fn) } : {
      load: () => (mem ? structuredClone(mem) : null),
      update: async (fn) => {
        const next = await fn(mem ? structuredClone(mem) : null);
        if (next) { mem = structuredClone(next); saved.push(structuredClone(next)); }
        return next ?? mem;
      },
    },
    lookupRepos: async ({ repos }) => {
      lookups.push(repos);
      return {
        login: "tiago", scopes: ["repo", "project"], hasProjectScope: true, points: 1,
        results: repos.map((repo) => repo === "x/secret"
          ? { repo, readable: false, repoId: null, projects: [], error: { cause: "no_access" as const, message: "Could not resolve" } }
          : { repo, readable: true, repoId: `R_${repo.split("/")[1]}`, projects: [PROJ] }),
        ...o.lookup,
      };
    },
    answers: async (p) => up.has(p),
    sleep: async (ms) => { t += ms; },
    now: () => new Date(t),
    readText: (f) => files[f] ?? null,
    removeFile: (f) => { delete files[f]; },
    writeText: (f, t) => { files[f] = t; },
    withLock: async (name, fn) => {
      const prev = locks.get(name) ?? Promise.resolve();
      const run = prev.then(fn, fn);
      locks.set(name, run.catch(() => {}));
      return run;
    },
    appendLine: async () => {},
    env: { agent: null, host: null, terminal: null, cwd: "/work/here" },
    paths: { home: "/home/x", installDir: "/opt/hgs", stateDir: "/home/x/.local/state/herdr-gh-sync" },
  };
  return { ctx, calls, saved, outs, lookups, posts, files, up, terms, get reg() { return current(); } };
}

const cmd = async (f: ReturnType<typeof fake>, argv: string[]) => {
  const a = parseArgs([...argv, "--json"]);
  const code = await COMMANDS[a.pos[0]!]!(f.ctx, a);
  return { code, out: JSON.parse(f.outs.at(-1)!) };
};
const reg = (repos: Record<string, RepoEntry>, sleepAfterMin = 30): Registry => ({ version: 1, sleepAfterMin, repos });

// ------------------------------------------------------------------------------------------------ resolution

test("resolution: --repo through the registry", async () => {
  const f = fake({ registry: reg({ "Owner/App": entry({ port: 7421, token: "hgs_app" }) }) });
  expect(await resolveHub(f.ctx, "owner/app")).toEqual({ url: "http://127.0.0.1:7421", token: "hgs_app", repo: "Owner/App" });
});

test("resolution: the current folder's origin through the registry", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7422 }) }), origins: { "/work/here": "git@github.com:a/b.git" } });
  expect((await resolveHub(f.ctx, undefined)).url).toBe("http://127.0.0.1:7422");
  expect(f.calls[0]).toEqual({ cmd: "git", args: ["-C", "/work/here", "remote", "get-url", "origin"] });
});

test("resolution: off, never or unknown → the off error", async () => {
  const f = fake({ registry: reg({ "a/off": entry({ answer: "off" }), "a/never": entry({ answer: "never" }) }), legacy: { hubUrl: "http://h", token: "t" } });
  const msg = (r: string) => `hgs sync is off for ${r}: turn it on in the pane or run hgs repo on ${r}`;
  await expect(resolveHub(f.ctx, "a/off")).rejects.toThrow(msg("a/off"));
  await expect(resolveHub(f.ctx, "a/never")).rejects.toThrow(msg("a/never"));
  await expect(resolveHub(f.ctx, "a/unknown")).rejects.toThrow(msg("a/unknown"));
  const g = fake({ registry: reg({}), origins: { "/work/here": "https://github.com/z/q" }, legacy: { hubUrl: "http://h", token: "t" } });
  await expect(resolveHub(g.ctx, undefined)).rejects.toThrow(msg("z/q"));
});

test("resolution: no GitHub origin, or no registry on this machine → config.json's hub", async () => {
  const legacy = { hubUrl: "http://10.0.0.2:7417", token: "hgs_machine" };
  expect(await resolveHub(fake({ registry: reg({}), legacy }).ctx, undefined)).toEqual({ url: legacy.hubUrl, token: legacy.token, repo: null });
  expect((await resolveHub(fake({ registry: null, origins: { "/work/here": "https://github.com/a/b" }, legacy }).ctx, undefined)).token).toBe("hgs_machine");
  await expect(resolveHub(fake({ registry: null }).ctx, undefined)).rejects.toThrow("not logged in");
  await expect(resolveHub(fake({ registry: null, legacy }).ctx, "a/b")).rejects.toThrow("hgs sync is off for a/b");
});

test("a hub command takes --repo", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7425 }) }) });
  let url = "";
  f.ctx.makeClient = (u) => { url = u; return { list: async () => [] } as unknown as HubClient; };
  expect((await cmd(f, ["list", "--repo", "a/b"])).code).toBe(0);
  expect(url).toBe("http://127.0.0.1:7425");
});

// ------------------------------------------------------------------------------------------------ repo on

test("repo on <new> --no-start: lowest free port from 7420, default store, a new token, repoId from the lookup", async () => {
  const f = fake({ registry: reg({ "s/x": entry({ port: 7417 }), "a/b": entry({ port: 7420 }) }), up: [7421] });
  const r = await cmd(f, ["repo", "on", "New/Repo", "--no-start"]);
  expect(r.out).toEqual({ repo: "New/Repo", answer: "on", port: 7422, started: false });
  const e = f.reg!.repos["New/Repo"]!;
  expect(e).toMatchObject({ answer: "on", repoId: "R_Repo", port: 7422, dbPath: "/home/x/.local/share/herdr-gh-sync/repos/New__Repo/hub.sqlite", project: null, answeredAt: "2026-11-30T10:00:00.000Z" });
  expect(e.token).toMatch(/^hgs_[A-Za-z0-9_-]{43}$/);
  expect(f.calls.some((c) => c.cmd === "hc" || c.cmd === "sh")).toBe(false);
  expect(f.lookups).toEqual([["New/Repo"]]);
});

test("repo on: no registry yet → creates it; a failed lookup leaves repoId null", async () => {
  const f = fake({ registry: null });
  f.ctx.lookupRepos = async () => { throw new Error("offline"); };
  await cmd(f, ["repo", "on", "a/b", "--no-start"]);
  expect(f.reg!.sleepAfterMin).toBe(30);
  expect(f.reg!.repos["a/b"]!.repoId).toBeNull();
  expect(f.reg!.repos["a/b"]!.port).toBe(7420);
});

test("repo on --project <id> fills number and title from the lookup; --project none", async () => {
  const f = fake({ registry: reg({}) });
  await cmd(f, ["repo", "on", "a/b", "--project", "PVT_4", "--no-start"]);
  expect(f.reg!.repos["a/b"]!.project).toEqual({ id: "PVT_4", number: 4, title: "Roadmap" });
  await cmd(f, ["repo", "on", "a/c", "--project", "none", "--no-start"]);
  expect(f.reg!.repos["a/c"]!.project).toBe("none");
});

test("repo on an existing off entry keeps its port, store and token and starts its hub in a Herdr terminal", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ answer: "off", port: 7423 }) }), hc: true });
  const r = await cmd(f, ["repo", "on", "a/b"]);
  expect(r.out).toEqual({ repo: "a/b", answer: "on", port: 7423, started: true });
  expect(f.reg!.repos["a/b"]).toMatchObject({ answer: "on", port: 7423, token: "hgs_tok", dbPath: "/d/hub.sqlite" });
  expect(f.lookups).toEqual([]); // repoId already known: no lookup
});

test("repo on --repo-id (from the scan just run) needs no second lookup", async () => {
  const f = fake({ registry: reg({}) });
  await cmd(f, ["repo", "on", "a/b", "--repo-id", "R_scan", "--no-start"]);
  expect(f.lookups).toEqual([]);
  expect(f.reg!.repos["a/b"]!.repoId).toBe("R_scan");
});

test("config set chooseReposShown true|false writes the registry; get reads it (absent = false)", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }) });
  expect((await cmd(f, ["config", "get", "chooseReposShown"])).out).toEqual({ chooseReposShown: false });
  expect((await cmd(f, ["config", "set", "chooseReposShown", "true"])).out).toEqual({ chooseReposShown: true });
  expect(f.reg!.chooseReposShown).toBe(true);
  expect(f.reg!.repos["a/b"]).toBeDefined();
  expect((await cmd(f, ["config", "set", "chooseReposShown", "false"])).out).toEqual({ chooseReposShown: false });
  await expect(cmd(f, ["config", "set", "chooseReposShown", "yes"])).rejects.toThrow("true or false");
});

// ------------------------------------------------------------------------------------------------ hub start / stop

test("hub start in Herdr: hc run --bg --json --no-parent with both labels; the address from its JSON; waits for the port", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7424 }) }), hc: true });
  const r = await cmd(f, ["hub", "start", "a/b"]);
  expect(r.code).toBe(0);
  expect(r.out).toEqual({ repo: "a/b", port: 7424, url: "http://127.0.0.1:7424", started: true, terminal: "t1x" });
  expect(f.calls.find((c) => c.args[0] === "run")!.args).toEqual([
    "run", "--bg", "--json", "--no-parent", "--cwd", "/opt/hgs", "--label", "app=herdr-gh-sync-hub", "--label", "repo=a/b",
    "--", "scripts/run-hub.sh", "serve", "--repo", "a/b",
  ]);
});

test("hub start without Herdr: nohup with a pid file and log per repo", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7424 }) }), hc: false });
  const r = await cmd(f, ["hub", "start", "a/b"]);
  expect(r.out.started).toBe(true);
  expect(r.out.terminal).toBeUndefined();
  const sh = f.calls.find((c) => c.cmd === "sh")!;
  expect(sh.args.slice(2)).toEqual(["sh", "/home/x/.local/state/herdr-gh-sync", "/opt/hgs", "a/b", "/home/x/.local/state/herdr-gh-sync/a__b.log"]);
  expect(sh.args[1]).toContain("nohup");
  expect(f.files["/home/x/.local/state/herdr-gh-sync/a__b.pid"]).toBe("5151\n"); // written once the port answered
});

test("two overlapping hub starts for one repo spawn one hub (the start lock)", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7424 }) }), hc: false });
  const [one, two] = await Promise.all([hubStart(f.ctx, "a/b"), hubStart(f.ctx, "a/b")]);
  expect([one.started, two.started].sort()).toEqual([false, true]);
  expect(f.calls.filter((c) => c.cmd === "sh")).toHaveLength(1);
});

test("hub start is idempotent: the port answers → nothing started", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7424 }) }), up: [7424], hc: true });
  expect((await cmd(f, ["hub", "start", "a/b"])).out).toEqual({ repo: "a/b", port: 7424, url: "http://127.0.0.1:7424", started: false });
  expect(f.calls).toEqual([]);
});

test("hub start refuses a repo that isn't on; gives up after 30 s", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ answer: "off" }) }) });
  await expect(hubStart(f.ctx, "a/b")).rejects.toThrow("hgs sync is off for a/b");
  await expect(hubStart(f.ctx, "q/q")).rejects.toThrow("hgs sync is off for q/q");
});

test("a hub that never answers: started false with an error after 30 s, exit 1 — never claimed started", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }), hc: true, startUp: false });
  const r = await cmd(f, ["hub", "start", "a/b"]);
  expect(r.code).toBe(1);
  expect(r.out.started).toBe(false);
  expect(r.out.error).toContain("didn't answer on port 7420 within 30 s");
  expect(r.out.error).toContain("hc read t1x");
});

test("a hub whose terminal exits: started false at once with the exit code (no 30 s wait)", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }), hc: true, dies: 1 });
  const t0 = f.ctx.now().getTime();
  const r = await hubStart(f.ctx, "a/b");
  expect(r).toMatchObject({ started: false, terminal: "t1x" });
  expect(r.error).toContain("the hub for a/b exited (exit 1)");
  expect(f.ctx.now().getTime() - t0).toBeLessThan(5000);
});

test("a nohup hub that exits: started false with the log's tail, no pid file", async () => {
  const log = "/home/x/.local/state/herdr-gh-sync/a__b.log";
  const f = fake({ registry: reg({ "a/b": entry() }), dies: 1, files: { [log]: "line 1\nherdr-gh-sync: EADDRINUSE 7420\n" } });
  const r = await cmd(f, ["hub", "start", "a/b"]);
  expect(r.code).toBe(1);
  expect(r.out.started).toBe(false);
  expect(r.out.error).toContain("exited");
  expect(r.out.error).toContain("EADDRINUSE 7420");
  expect(f.files["/home/x/.local/state/herdr-gh-sync/a__b.pid"]).toBeUndefined();
});

test("repo on whose hub doesn't start: saved on, started false with the error, exit 1", async () => {
  const f = fake({ registry: reg({}), hc: true, dies: 3 });
  const r = await cmd(f, ["repo", "on", "a/b"]);
  expect(r.code).toBe(1);
  expect(r.out).toMatchObject({ repo: "a/b", answer: "on", started: false });
  expect(r.out.error).toContain("exit 3");
  expect(f.reg!.repos["a/b"]!.answer).toBe("on");
});

test("a start queued behind repo off spawns nothing: the answer is read again inside the lock", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }), hc: true });
  let release!: () => void;
  const held = f.ctx.withLock("a__b.hub", () => new Promise<void>((r) => { release = r; }));
  const start = hubStart(f.ctx, "a/b");
  await f.ctx.registry.update((r) => ({ ...r!, repos: { "a/b": { ...r!.repos["a/b"]!, answer: "off" } } }));
  release(); await held;
  await expect(start).rejects.toThrow("hgs sync is off for a/b");
  expect(f.calls.some((c) => c.args[0] === "run")).toBe(false);
});

test("hub restart stops, then starts (a new process reads gh auth token again)", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7424 }) }), up: [7424], hc: true, terminals: [{ address: "t9", labels: { app: APP, repo: "a/b" }, port: 7424 }] });
  const r = await cmd(f, ["hub", "restart", "a/b"]);
  expect(r.code).toBe(0);
  expect(r.out).toMatchObject({ repo: "a/b", started: true });
  const order = f.calls.filter((c) => c.cmd === "hc" && (c.args[0] === "kill" || c.args[0] === "run")).map((c) => c.args[0]);
  expect(order).toEqual(["kill", "run"]);
});

test("hub restart when something else holds the port: started false with an error", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7424 }) }), up: [7424], hc: true });
  const r = await cmd(f, ["hub", "restart", "a/b"]);
  expect(r.code).toBe(1);
  expect(r.out.error).toContain("still answers on port 7424");
});

const APP = "herdr-gh-sync-hub";
const STATE = "/home/x/.local/state/herdr-gh-sync";

test("hub stop kills only that repo's terminals and its pid (when ps shows it is the hub)", async () => {
  const f = fake({
    registry: reg({ "a/b": entry({ port: 7424 }) }), up: [7424], files: { [`${STATE}/a__b.pid`]: "4242\n" },
    terminals: [
      { address: "w1:t1", labels: { app: APP, repo: "a/b" }, port: 7424 },
      { address: "w1:t2", labels: { app: APP, repo: "c/d" } },
      { address: "w1:t3", labels: { app: "other", repo: "a/b" } },
    ],
    procs: { "4242": "bun bin/herdr-gh-sync serve --repo a/b" },
  });
  expect((await cmd(f, ["hub", "stop", "a/b"])).out).toEqual({ repo: "a/b", stopped: true });
  expect(f.terms.map((t) => t.address)).toEqual(["w1:t2", "w1:t3"]);
  expect(f.calls.some((c) => c.cmd === "kill" && c.args[0] === "4242")).toBe(true);
  expect(f.files[`${STATE}/a__b.pid`]).toBeUndefined();
});

test("hub stop of the migrated hub (port 7417) finds the start.sh-era terminal carrying only app=, and hub.pid", async () => {
  const f = fake({
    registry: reg({ "s/x": entry({ port: 7417 }) }), files: { [`${STATE}/hub.pid`]: "99" },
    terminals: [
      { address: "w1:t9", labels: { app: APP }, argv: ["scripts/run-hub.sh", "serve"] }, // pre-v4: no repo label, no --repo
      { address: "w1:t8", labels: { app: APP, repo: "c/d" }, argv: ["scripts/run-hub.sh", "serve", "--repo", "c/d"] }, // another repo's hub: left alone
    ],
    procs: { "99": "bun bin/herdr-gh-sync serve" },
  });
  expect((await hubStop(f.ctx, "s/x")).stopped).toBe(true);
  expect(f.terms.map((t) => t.address)).toEqual(["w1:t8"]);
  expect(f.calls.filter((c) => c.args[0] === "get").map((c) => c.args)).toEqual([["get", "--json", "w1:t9"], ["get", "--json", "w1:t8"]]);
  expect(f.calls.some((c) => c.cmd === "kill" && c.args[0] === "99")).toBe(true);
});

test("a stale pid file whose pid now runs something else is removed, not killed", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }), files: { [`${STATE}/a__b.pid`]: "777" }, procs: { "777": "/usr/bin/vim notes.txt" } });
  expect((await hubStop(f.ctx, "a/b")).stopped).toBe(false);
  expect(f.calls.some((c) => c.cmd === "kill")).toBe(false);
  expect(f.files[`${STATE}/a__b.pid`]).toBeUndefined();
});

test("hub stop with nothing running → stopped false", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }) });
  expect((await cmd(f, ["hub", "stop", "a/b"])).out).toEqual({ repo: "a/b", stopped: false });
});

// ------------------------------------------------------------------------------------------------ off, never, project

test("repo off saves the answer, keeps the entry and stops the hub", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }), hc: true });
  expect((await cmd(f, ["repo", "off", "A/B"])).out).toEqual({ repo: "a/b", answer: "off" });
  expect(f.reg!.repos["a/b"]).toMatchObject({ answer: "off", token: "hgs_tok", dbPath: "/d/hub.sqlite" });
  expect(f.calls.some((c) => c.cmd === "hc" && c.args[0] === "ls")).toBe(true);
});

test("repo never on a repo not seen before creates its entry without a lookup", async () => {
  const f = fake({ registry: null });
  expect((await cmd(f, ["repo", "never", "a/b"])).out).toEqual({ repo: "a/b", answer: "never" });
  expect(f.reg!.repos["a/b"]).toMatchObject({ answer: "never", port: 7420, repoId: null });
  expect(f.lookups).toEqual([]);
});

test("repo project: details from the running hub, saved, then POST /project; none", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7426 }) }), up: [7426] });
  expect((await cmd(f, ["repo", "project", "a/b", "PVT_4"])).out).toEqual({ repo: "a/b", project: { id: "PVT_4", number: 4, title: "Roadmap" } });
  expect(f.reg!.repos["a/b"]!.project).toEqual({ id: "PVT_4", number: 4, title: "Roadmap" });
  expect(f.posts).toEqual([{ url: "http://127.0.0.1:7426", project: { id: "PVT_4", number: 4, title: "Roadmap" } }]);
  expect(f.lookups).toEqual([]);
  expect((await cmd(f, ["repo", "project", "a/b", "none"])).out.project).toBe("none");
  expect(f.posts.at(-1)!.project).toBe("none");
});

test("repo project with the hub down: lookup for the details, no POST", async () => {
  const f = fake({ registry: reg({ "a/b": entry() }) });
  await cmd(f, ["repo", "project", "a/b", "PVT_4"]);
  expect(f.lookups).toEqual([["a/b"]]);
  expect(f.posts).toEqual([]);
  await expect(cmd(fake({ registry: reg({}) }), ["repo", "project", "z/z", "none"])).rejects.toThrow("hgs repo on z/z");
});

// ------------------------------------------------------------------------------------------------ hubs, scan, config

test("hubs: every repo with its answer, port, running and state", async () => {
  const f = fake({ registry: reg({ "a/b": entry({ port: 7420 }), "c/d": entry({ answer: "off", port: 7421 }) }), up: [7420], sync: { 7420: { state: "asleep" } } });
  expect((await cmd(f, ["hubs"])).out).toEqual([
    { repo: "a/b", answer: "on", port: 7420, running: true, state: "asleep" },
    { repo: "c/d", answer: "off", port: 7421, running: false },
  ]);
});

test("repos scan: one lookup for the distinct repos, folders grouped, answers and measured points, not-repos listed", async () => {
  const f = fake({
    registry: reg({ "a/b": entry({ port: 7420, repoId: null }) }), up: [7420],
    origins: { "/w/b1": "git@github.com:a/b.git", "/w/b2": "https://github.com/A/B", "/w/s": "https://github.com/x/secret.git", "/w/n": "https://gitlab.com/q/r" },
  });
  const r = await cmd(f, ["repos", "scan", "/w/b1", "/w/b2", "/w/s", "/w/n", "/w/none"]);
  expect(f.lookups).toEqual([["a/b", "x/secret"]]);
  expect(r.out).toEqual({
    login: "tiago", hasProjectScope: true, points: 1,
    repos: [
      { repo: "a/b", folders: ["/w/b1", "/w/b2"], readable: true, repoId: "R_b", projects: [PROJ], answer: "on", measuredPerHour: 90 },
      { repo: "x/secret", folders: ["/w/s"], readable: false, repoId: null, projects: [], answer: null, measuredPerHour: null, error: { cause: "no_access", message: "Could not resolve" } },
    ],
    notRepos: ["/w/n", "/w/none"],
  });
  expect(f.reg!.repos["a/b"]!.repoId).toBe("R_b"); // filled in from the lookup
});

test("repos scan with no registry writes none (no file = first run)", async () => {
  const f = fake({ registry: null, origins: { "/w/b": "git@github.com:a/b.git" } });
  expect((await cmd(f, ["repos", "scan", "/w/b"])).out.repos[0].answer).toBeNull();
  expect(f.saved).toEqual([]);
});

test("config set sleepAfterMin writes the registry; only the presets", async () => {
  const f = fake({ registry: null });
  expect((await cmd(f, ["config", "set", "sleepAfterMin", "60"])).out).toEqual({ sleepAfterMin: 60 });
  expect(f.reg).toEqual({ ...emptyRegistry(), sleepAfterMin: 60 });
  expect((await cmd(f, ["config", "set", "sleepAfterMin", "0"])).out).toEqual({ sleepAfterMin: 0 });
  expect((await cmd(f, ["config", "get", "sleepAfterMin"])).out).toEqual({ sleepAfterMin: 0 });
  for (const bad of ["15", "-1", "abc", "1e1"]) await expect(cmd(f, ["config", "set", "sleepAfterMin", bad])).rejects.toThrow("sleepAfterMin is one of 0, 10, 20, 30, 60");
});

test("repo commands refuse a malformed name", async () => {
  await expect(cmd(fake(), ["repo", "on", "nope"])).rejects.toThrow("expected owner/name");
  await expect(cmd(fake(), ["repo", "dance", "a/b"])).rejects.toThrow("repo on|off|never|project");
});

test("two repo on at once against one hubs.json: both entries kept, different ports (the registry lock)", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "hgs-race-")), "hubs.json");
  const f = fake({ file, registry: reg({}) });
  f.ctx.lookupRepos = async ({ repos }) => { await Bun.sleep(repos[0] === "a/one" ? 40 : 5); return { login: "t", scopes: [], hasProjectScope: true, points: 1, results: repos.map((repo) => ({ repo, readable: true, repoId: `R_${repo}`, projects: [] })) }; };
  await Promise.all([
    cmd(f, ["repo", "on", "a/one", "--no-start"]),
    cmd(f, ["repo", "on", "a/two", "--no-start"]),
    cmd(f, ["config", "set", "sleepAfterMin", "10"]),
  ]);
  const r = loadRegistry(file)!;
  expect(Object.keys(r.repos).sort()).toEqual(["a/one", "a/two"]);
  expect(r.repos["a/one"]!.port).not.toBe(r.repos["a/two"]!.port);
  expect(r.repos["a/one"]!.repoId).toBe("R_a/one");
  expect(r.sleepAfterMin).toBe(10);
});
