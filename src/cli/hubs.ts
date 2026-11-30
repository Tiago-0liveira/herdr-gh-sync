// hgs and the registry: which hub a command talks to, turning repos on and off, starting and stopping their hubs.
// Every external command goes through ctx.run, every file through ctx.registry / ctx.readText, so tests fake them.
import { join } from "node:path";
import { repoFromRemote } from "../shared/agent-runs.ts";
import {
  allocatePort, defaultDbPath, emptyRegistry, findRepo, isRepoName, newToken, SLEEP_PRESETS,
  type Answer, type ProjectChoice, type Registry, type RepoEntry,
} from "../shared/registry.ts";
import { DEFAULT_PORT } from "../shared/config.ts";
import { UsageError } from "../shared/errors.ts";
import type { LinkedProject } from "../shared/types.ts";
import type { Lookup } from "../sync/lookup.ts";
import type { HubClient } from "./client.ts";
import type { Runner } from "./launch.ts";

/** What these commands need from the outside world (part of the CLI's Ctx). */
export interface HubsCtx {
  json: boolean;
  out: (s: string) => void;
  run: Runner;
  makeClient(hubUrl: string, token: string): HubClient;
  config: { load(): { hubUrl?: string; token?: string } };
  /**
   * load() migrates hub.json into a new registry when there is none (main.ts). update() is the only writer: it takes
   * the registry lock, re-reads, applies fn and saves (fn returning null saves nothing).
   */
  registry: { load(): Registry | null; update(fn: (reg: Registry | null) => Registry | null | Promise<Registry | null>): Promise<Registry | null> };
  lookupRepos(o: { token: string; repos: string[] }): Promise<Lookup>;
  /** Something answers HTTP on 127.0.0.1:<port>. */
  answers(port: number): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  now(): Date;
  readText(path: string): string | null;
  writeText(path: string, text: string): void;
  removeFile(path: string): void;
  /** Runs fn holding a named lock (a file in the state dir), so overlapping hgs runs take turns. */
  withLock<T>(name: string, fn: () => Promise<T>): Promise<T>;
  env: { cwd: string };
  paths: { home: string; installDir: string; stateDir: string };
}

export const HUB_LABEL = "app=herdr-gh-sync-hub";
const START_WAIT_MS = 30_000, STOP_WAIT_MS = 10_000, POLL_MS = 500;

export const offMessage = (repo: string) => `hgs sync is off for ${repo}: turn it on in the pane or run hgs repo on ${repo}`;
const hubUrl = (port: number) => `http://127.0.0.1:${port}`;
const fileStem = (repo: string) => repo.replace("/", "__");

function repoArg(v: string | undefined): string {
  if (!v || !isRepoName(v)) throw new UsageError(`expected owner/name, got ${v ?? "nothing"}`);
  return v;
}

/** The GitHub repo of a folder's `origin` remote (git walks up to the checkout), or null. */
export async function originRepo(ctx: Pick<HubsCtx, "run">, folder: string): Promise<string | null> {
  const r = await ctx.run("git", ["-C", folder, "remote", "get-url", "origin"]);
  return r.code === 0 ? repoFromRemote(r.stdout) : null;
}

/**
 * The hub a command talks to: --repo, else the current folder's origin, through the registry; a repo that isn't
 * on is an error. Not in a GitHub checkout, or no registry on this machine (an agent machine logged in with
 * `hgs login`): config.json's hubUrl and token.
 */
export async function resolveHub(ctx: HubsCtx, repoFlag: string | undefined): Promise<{ url: string; token: string; repo: string | null }> {
  const repo = repoFlag ? repoArg(repoFlag) : await originRepo(ctx, ctx.env.cwd);
  const reg = ctx.registry.load();
  if (repo && (reg || repoFlag)) {
    const hit = findRepo(reg, repo);
    if (!hit || hit[1].answer !== "on") throw new Error(offMessage(hit?.[0] ?? repo));
    return { url: hubUrl(hit[1].port), token: hit[1].token, repo: hit[0] };
  }
  const c = ctx.config.load();
  if (!c.hubUrl || !c.token) throw new Error("not logged in: run hgs repo on <owner/name> or hgs login <url> <token>");
  return { url: c.hubUrl, token: c.token, repo: null };
}

async function ghToken(ctx: HubsCtx): Promise<string> {
  const r = await ctx.run("gh", ["auth", "token"]);
  return r.code === 0 ? r.stdout.trim() : "";
}

async function waitFor(ctx: HubsCtx, port: number, up: boolean, ms: number): Promise<boolean> {
  const end = ctx.now().getTime() + ms;
  for (;;) {
    if ((await ctx.answers(port)) === up) return true;
    if (ctx.now().getTime() >= end) return false;
    await ctx.sleep(POLL_MS);
  }
}

function mustFind(reg: Registry | null, repo: string): [string, RepoEntry] {
  const hit = findRepo(reg, repo);
  if (!hit) throw new Error(`${repo} isn't in the registry yet: run hgs repo on ${repo}`);
  return hit;
}

// ------------------------------------------------------------------------------------------------ hub start / stop

/** started is true only when the port answered; otherwise error says why (and the log's tail when there is one). */
export interface StartResult { repo: string; port: number; url: string; started: boolean; terminal?: string; error?: string }

const DEATH_CHECK_EVERY = 4; // polls (2 s) between "is the process still there?" checks
const LOG_TAIL_LINES = 12;

/**
 * Idempotent: nothing when the port answers. Refuses a repo that isn't on (re-read inside the lock, so a start
 * queued behind `repo off` spawns nothing). Holds the repo's start lock across the check, the spawn and the wait.
 * Never claims a start that didn't happen: a process that exits, or a port that stays quiet for 30 s, comes back as
 * started: false with an error.
 */
export async function hubStart(ctx: HubsCtx, repoName: string): Promise<StartResult> {
  const first = findRepo(ctx.registry.load(), repoName);
  if (!first || first[1].answer !== "on") throw new Error(offMessage(first?.[0] ?? repoName));
  return ctx.withLock(`${fileStem(first[0])}.hub`, async (): Promise<StartResult> => {
    const hit = findRepo(ctx.registry.load(), repoName);
    if (!hit || hit[1].answer !== "on") throw new Error(offMessage(hit?.[0] ?? repoName));
    const [repo, e] = hit;
    const base = { repo, port: e.port, url: hubUrl(e.port) };
    if (await ctx.answers(e.port)) return { ...base, started: false };
    const { installDir, stateDir } = ctx.paths;
    let terminal: string | undefined, pid: string | null = null, where: string;
    const log = join(stateDir, `${fileStem(repo)}.log`);
    if ((await ctx.run("hc", ["ls", "--json"])).code === 0) {
      const r = await ctx.run("hc", ["run", "--bg", "--json", "--no-parent", "--cwd", installDir, "--label", HUB_LABEL, "--label", `repo=${repo}`, "--", "scripts/run-hub.sh", "serve", "--repo", repo]);
      if (r.code !== 0) return { ...base, started: false, error: `hc run failed: ${r.stderr.trim() || `exit ${r.code}`}` };
      terminal = terminalOf(r.stdout);
      where = terminal ? `Herdr terminal ${terminal} (hc read ${terminal} shows its log)` : "a Herdr terminal";
    } else {
      const r = await ctx.run("sh", ["-c", 'mkdir -p "$1" && nohup "$2/scripts/run-hub.sh" serve --repo "$3" >>"$4" 2>&1 </dev/null & echo $!', "sh", stateDir, installDir, repo, log]);
      if (r.code !== 0) return { ...base, started: false, error: `couldn't start the hub: ${r.stderr.trim() || `exit ${r.code}`}` };
      pid = /^\d+$/.test(r.stdout.trim()) ? r.stdout.trim() : null;
      where = `log ${log}`;
    }
    const end = ctx.now().getTime() + START_WAIT_MS;
    for (let i = 1; ; i++) {
      if (await ctx.answers(e.port)) {
        if (pid) ctx.writeText(join(stateDir, `${fileStem(repo)}.pid`), pid + "\n");
        return { ...base, started: true, ...(terminal ? { terminal } : {}) };
      }
      if (i % DEATH_CHECK_EVERY === 0) {
        const dead = terminal ? await terminalExit(ctx, terminal) : pid ? await pidGone(ctx, pid) : null;
        if (dead !== null) return { ...base, started: false, ...(terminal ? { terminal } : {}), error: `the hub for ${repo} exited${dead}${tail(ctx, terminal ? null : log)} · ${where}` };
      }
      if (ctx.now().getTime() >= end) {
        // Still running but not listening: keep its pid so hgs hub stop can end it.
        if (pid) ctx.writeText(join(stateDir, `${fileStem(repo)}.pid`), pid + "\n");
        return { ...base, started: false, ...(terminal ? { terminal } : {}), error: `the hub for ${repo} didn't answer on port ${e.port} within 30 s${tail(ctx, terminal ? null : log)} · ${where}` };
      }
      await ctx.sleep(POLL_MS);
    }
  });
}

/** null while the terminal runs; else " (exit n)" or "". `hc get --json` carries state, exit_code. */
async function terminalExit(ctx: HubsCtx, address: string): Promise<string | null> {
  const r = await ctx.run("hc", ["get", "--json", address]);
  if (r.code !== 0) return ""; // gone (finished and removed)
  try {
    const t = JSON.parse(r.stdout) as { state?: string; exit_code?: number | null };
    if (t.state === "live" && t.exit_code == null) return null;
    return typeof t.exit_code === "number" ? ` (exit ${t.exit_code})` : "";
  } catch { return null; }
}

async function pidGone(ctx: HubsCtx, pid: string): Promise<string | null> {
  return (await ctx.run("kill", ["-0", pid])).code === 0 ? null : "";
}

/** The last lines of a nohup log, for an error message. */
function tail(ctx: HubsCtx, log: string | null): string {
  const text = log ? ctx.readText(log) : null;
  if (!text?.trim()) return "";
  return `:\n${text.trimEnd().split("\n").slice(-LOG_TAIL_LINES).join("\n")}\n`;
}

/** `hc run --bg --json` prints the new terminal: {"address": "t8s", "agent", "cwd", "state", "turn"}. */
function terminalOf(stdout: string): string | undefined {
  const t = stdout.trim();
  if (!t) return undefined;
  try {
    const v = JSON.parse(t)?.address;
    return typeof v === "string" ? v : undefined;
  } catch { return t.split("\n")[0]!.trim(); }
}

/** `hc ls --json`: {"hidden_finished": n, "terminals": [{"address", "agent", "cwd", "state", "turn", …}]}; no labels. */
interface HcTerminal { address: string }
interface HcDetail { labels?: Record<string, string>; argv?: string[] }

function parseTerminals(stdout: string): HcTerminal[] {
  try {
    const d = JSON.parse(stdout);
    const list: unknown[] = Array.isArray(d) ? d : Array.isArray(d?.terminals) ? d.terminals : [];
    return list.filter((t): t is HcTerminal => typeof (t as HcTerminal)?.address === "string");
  } catch { return []; }
}

async function detailOf(ctx: HubsCtx, address: string): Promise<HcDetail | null> {
  const g = await ctx.run("hc", ["get", "--json", address]);
  if (g.code !== 0) return null;
  try { return JSON.parse(g.stdout) as HcDetail; } catch { return null; }
}

/** The pid's command line names this hub (a stale pid file may point at a reused pid). */
async function isHubPid(ctx: HubsCtx, pid: string, repo: string | null): Promise<boolean> {
  const r = await ctx.run("ps", ["-p", pid, "-o", "command="]);
  if (r.code !== 0) return false;
  const cmd = r.stdout;
  return cmd.includes("herdr-gh-sync") && cmd.includes("serve") && (repo === null || cmd.toLowerCase().includes(`--repo ${repo.toLowerCase()}`));
}

/**
 * Kills the repo's hub terminal(s) and nohup pid; waits ≤ 10 s for the port to go quiet. `hc ls --label` ANDs its
 * labels. The pre-v4 hub (port 7417) ran without --repo: in a terminal labelled only app=…, or with nohup and hub.pid.
 */
export async function hubStop(ctx: HubsCtx, repoName: string): Promise<{ repo: string; stopped: boolean }> {
  const [repo, e] = mustFind(ctx.registry.load(), repoName);
  return ctx.withLock(`${fileStem(repo)}.hub`, () => stopLocked(ctx, repo, e));
}

async function stopLocked(ctx: HubsCtx, repo: string, e: RepoEntry): Promise<{ repo: string; stopped: boolean }> {
  const legacy = e.port === DEFAULT_PORT;
  let stopped = false;
  const kill = async (address: string) => { if ((await ctx.run("hc", ["kill", address])).code === 0) stopped = true; };
  const ls = await ctx.run("hc", ["ls", "--json", "--label", HUB_LABEL, "--label", `repo=${repo}`]);
  if (ls.code === 0) for (const t of parseTerminals(ls.stdout)) await kill(t.address);
  if (legacy && ls.code === 0) {
    const old = await ctx.run("hc", ["ls", "--json", "--label", HUB_LABEL]);
    for (const t of old.code === 0 ? parseTerminals(old.stdout) : []) {
      const d = await detailOf(ctx, t.address);
      if (d && (!d.labels?.repo || !(d.argv ?? []).includes("--repo"))) await kill(t.address);
    }
  }
  const pidFiles: [string, string | null][] = [[join(ctx.paths.stateDir, `${fileStem(repo)}.pid`), repo], ...(legacy ? [[join(ctx.paths.stateDir, "hub.pid"), null] as [string, null]] : [])];
  for (const [f, owner] of pidFiles) {
    const pid = ctx.readText(f)?.trim();
    if (!pid) continue;
    if (/^\d+$/.test(pid) && (await isHubPid(ctx, pid, owner)) && (await ctx.run("kill", [pid])).code === 0) stopped = true;
    ctx.removeFile(f);
  }
  if (stopped) await waitFor(ctx, e.port, false, STOP_WAIT_MS);
  return { repo, stopped };
}

/** Stop, then start: new code, and a fresh `gh auth token` (run-hub.sh reads it at every start). */
export async function hubRestart(ctx: HubsCtx, repoName: string): Promise<StartResult> {
  const [repo, e] = mustFind(ctx.registry.load(), repoName);
  if (e.answer !== "on") throw new Error(offMessage(repo));
  await hubStop(ctx, repo);
  if (await ctx.answers(e.port)) {
    return { repo, port: e.port, url: hubUrl(e.port), started: false, error: `something hgs didn't start still answers on port ${e.port}: stop it by hand, then run hgs hub start ${repo}` };
  }
  return hubStart(ctx, repo);
}

// ------------------------------------------------------------------------------------------------ repo answers

function now(ctx: HubsCtx) { return ctx.now().toISOString(); }

/**
 * Saves `answer` for `repo` under the registry lock, creating the entry (port, store, token) when new; `patch` adds
 * fields learnt before the lock (repoId, project). Returns the entry as saved and whether it was new.
 */
async function saveAnswer(ctx: HubsCtx, name: string, a: Answer, patch: (e: RepoEntry) => Partial<RepoEntry> = () => ({})) {
  let out: { key: string; entry: RepoEntry; before: RepoEntry | null } | null = null;
  await ctx.registry.update(async (cur) => {
    const reg = cur ?? emptyRegistry();
    const hit = findRepo(reg, name);
    const base: RepoEntry = hit ? hit[1] : {
      answer: a, repoId: null, port: await allocatePort(reg, ctx.answers), dbPath: defaultDbPath(ctx.paths.home, name),
      token: newToken(), project: null, answeredAt: now(ctx),
    };
    const entry: RepoEntry = { ...base, answer: a, answeredAt: now(ctx) };
    Object.assign(entry, patch(entry));
    const key = hit?.[0] ?? name;
    out = { key, entry, before: hit?.[1] ?? null };
    return { ...reg, repos: { ...reg.repos, [key]: entry } };
  });
  return out!;
}

const toChoice = (p: LinkedProject | { id: string; number: number | null; title: string | null }) => ({ id: p.id, number: p.number ?? null, title: p.title ?? null });

/** `<id|none>` → the registry's project, with number and title from the linked Projects when known. */
function projectChoice(id: string, known: LinkedProject[]): ProjectChoice {
  if (id === "none") return "none";
  const p = known.find((x) => x.id === id);
  return p ? toChoice(p) : { id, number: null, title: null };
}

async function lookupOne(ctx: HubsCtx, repo: string) {
  try {
    const token = await ghToken(ctx);
    return (await ctx.lookupRepos({ token, repos: [repo] })).results.find((r) => r.repo.toLowerCase() === repo.toLowerCase()) ?? null;
  } catch { return null; }
}

async function setHubProject(ctx: HubsCtx, e: RepoEntry, project: ProjectChoice) {
  if (project === null || !(await ctx.answers(e.port))) return;
  await ctx.makeClient(hubUrl(e.port), e.token).setProject(project);
}

/** repoId: from a scan the caller just ran (`--repo-id`), so no second lookup. */
export async function repoOn(ctx: HubsCtx, name: string, opts: { project?: string; noStart: boolean; repoId?: string }) {
  repoArg(name);
  // GitHub first, outside the lock: the repoId when unknown, the Project's number and title when one is named.
  const known = findRepo(ctx.registry.load(), name);
  const wantsLookup = (!known?.[1].repoId && !opts.repoId) || (opts.project !== undefined && opts.project !== "none");
  const found = wantsLookup ? await lookupOne(ctx, known?.[0] ?? name) : null;
  const { key, entry, before } = await saveAnswer(ctx, name, "on", (e) => ({
    ...(!e.repoId && (found?.repoId ?? opts.repoId) ? { repoId: found?.repoId ?? opts.repoId! } : {}),
    ...(opts.project !== undefined ? { project: projectChoice(opts.project, found?.projects ?? []) } : {}),
  }));
  if (before && opts.project !== undefined && JSON.stringify(entry.project) !== JSON.stringify(before.project)) await setHubProject(ctx, entry, entry.project);
  const start = opts.noStart ? null : await hubStart(ctx, key);
  return { repo: key, answer: "on" as const, port: entry.port, started: start?.started ?? false, ...(start?.error ? { error: start.error } : {}) };
}

export async function repoOffOrNever(ctx: HubsCtx, name: string, a: "off" | "never") {
  const { key } = await saveAnswer(ctx, repoArg(name), a);
  await hubStop(ctx, key);
  return { repo: key, answer: a };
}

export async function repoProject(ctx: HubsCtx, name: string, id: string | undefined) {
  if (!id) throw new UsageError("repo project <owner/name> <projectId|none>");
  const [key, e] = mustFind(ctx.registry.load(), repoArg(name));
  let known: LinkedProject[] = [];
  if (id !== "none") {
    if (await ctx.answers(e.port)) {
      try { known = (await ctx.makeClient(hubUrl(e.port), e.token).syncStatus()).projects ?? []; } catch { known = []; }
    }
    if (!known.some((p) => p.id === id)) known = (await lookupOne(ctx, key))?.projects ?? [];
  }
  const project = projectChoice(id, known);
  await ctx.registry.update((reg) => {
    const hit = mustFind(reg, key);
    return { ...reg!, repos: { ...reg!.repos, [hit[0]]: { ...hit[1], project } } };
  });
  await setHubProject(ctx, e, project);
  return { repo: key, project };
}

// ------------------------------------------------------------------------------------------------ hubs, scan

export async function hubsList(ctx: HubsCtx) {
  const reg = ctx.registry.load();
  const out: { repo: string; answer: Answer; port: number; running: boolean; state?: string }[] = [];
  for (const [repo, e] of Object.entries(reg?.repos ?? {})) {
    const running = await ctx.answers(e.port);
    let state: string | undefined;
    if (running) {
      try { state = (await ctx.makeClient(hubUrl(e.port), e.token).syncStatus()).state; } catch { state = undefined; }
    }
    out.push({ repo, answer: e.answer, port: e.port, running, ...(state ? { state } : {}) });
  }
  return out;
}

const FETCHES_PER_HOUR = 12;

export async function reposScan(ctx: HubsCtx, folders: string[]) {
  if (!folders.length) throw new UsageError("repos scan <folder>…");
  const byRepo = new Map<string, { repo: string; folders: string[] }>();
  const notRepos: string[] = [];
  for (const f of folders) {
    const repo = await originRepo(ctx, f);
    if (!repo) { notRepos.push(f); continue; }
    const k = repo.toLowerCase();
    const cur = byRepo.get(k) ?? { repo, folders: [] };
    if (!cur.folders.includes(f)) cur.folders.push(f);
    byRepo.set(k, cur);
  }
  const reg = ctx.registry.load();
  const groups = [...byRepo.values()].map((g) => ({ ...g, repo: findRepo(reg, g.repo)?.[0] ?? g.repo }));
  const look = await ctx.lookupRepos({ token: await ghToken(ctx), repos: groups.map((g) => g.repo) });
  const learnt = new Map<string, string>(); // registry key → repoId the lookup found
  const repos = [];
  for (const g of groups) {
    const r = look.results.find((x) => x.repo.toLowerCase() === g.repo.toLowerCase());
    const hit = findRepo(reg, g.repo);
    let measuredPerHour: number | null = null;
    if (hit && hit[1].answer === "on" && (await ctx.answers(hit[1].port))) {
      try {
        const avg = (await ctx.makeClient(hubUrl(hit[1].port), hit[1].token).syncStatus()).points?.avgPerFetch;
        measuredPerHour = typeof avg === "number" ? Math.round(avg * FETCHES_PER_HOUR) : null;
      } catch { measuredPerHour = null; }
    }
    if (hit && !hit[1].repoId && r?.repoId) learnt.set(hit[0], r.repoId);
    repos.push({
      repo: g.repo, folders: g.folders, readable: r?.readable ?? false, repoId: r?.repoId ?? null, projects: r?.projects ?? [],
      answer: hit?.[1].answer ?? null, measuredPerHour, ...(r?.error ? { error: r.error } : {}),
    });
  }
  if (learnt.size) {
    await ctx.registry.update((cur) => {
      if (!cur) return null;
      const repos = { ...cur.repos };
      for (const [k, id] of learnt) if (repos[k] && !repos[k]!.repoId) repos[k] = { ...repos[k]!, repoId: id };
      return { ...cur, repos };
    });
  }
  return { login: look.login, hasProjectScope: look.hasProjectScope, points: look.points, repos, notRepos };
}

// ------------------------------------------------------------------------------------------------ sleepAfterMin

/** chooseReposShown: the pane showed Choose repos once (absent = false; the migration leaves it unset). */
export async function setChooseReposShown(ctx: HubsCtx, v: string | undefined) {
  if (v !== "true" && v !== "false") throw new UsageError("chooseReposShown is true or false");
  const shown = v === "true";
  await ctx.registry.update((reg) => ({ ...(reg ?? emptyRegistry()), chooseReposShown: shown }));
  return { chooseReposShown: shown };
}

export async function setSleepAfter(ctx: HubsCtx, v: string | undefined) {
  const n = Number(v);
  if (v === undefined || !(SLEEP_PRESETS as readonly number[]).includes(n) || !/^\d+$/.test(v)) throw new UsageError(`sleepAfterMin is one of ${SLEEP_PRESETS.join(", ")} (0 = never)`);
  await ctx.registry.update((reg) => ({ ...(reg ?? emptyRegistry()), sleepAfterMin: n }));
  return { sleepAfterMin: n };
}
