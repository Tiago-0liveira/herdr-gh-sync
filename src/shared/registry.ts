// The registry (hubs.json): one entry per GitHub repo, its answer and its hub's port, store and token.
// Only hgs writes it (temp file, then rename); the hub and the pane read it. Paths are passed in (configPaths().registry).
import { chmodSync, closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Step } from "./types.ts";
import { DEFAULT_PORT, loadClientConfig, loadHubConfig, parseSteps } from "./config.ts";
import { ValidationError } from "./errors.ts";

export type Answer = "on" | "off" | "never";
export interface RegistryProject { id: string; number: number | null; title: string | null }
/** null = not chosen (the hub picks a lone linked Project), "none" = run without a Project. */
export type ProjectChoice = RegistryProject | "none" | null;
export interface RepoEntry {
  answer: Answer;
  repoId: string | null;
  port: number;
  dbPath: string;
  token: string;
  project: ProjectChoice;
  answeredAt: string;
  /** Carried over from hub.json by the migration; absent on new entries. */
  intervalMs?: number;
  steps?: Step[];
}
/** chooseReposShown: the pane has shown Choose repos once (absent = false; the migration doesn't set it). */
export interface Registry { version: 1; sleepAfterMin: number; chooseReposShown?: boolean; repos: Record<string, RepoEntry> }

export const DEFAULT_SLEEP_AFTER_MIN = 30;
export const SLEEP_PRESETS = [0, 10, 20, 30, 60] as const;
export const FIRST_PORT = 7420;
const ANSWERS: Answer[] = ["on", "off", "never"];

export const emptyRegistry = (): Registry => ({ version: 1, sleepAfterMin: DEFAULT_SLEEP_AFTER_MIN, repos: {} });

export function defaultDbPath(home: string, repo: string): string {
  const [owner, name] = repo.split("/");
  return join(home, ".local", "share", "herdr-gh-sync", "repos", `${owner}__${name}`, "hub.sqlite");
}

export function newToken(): string {
  return "hgs_" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export const isRepoName = (s: string) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s);

/** The entry for `repo` (GitHub names ignore case), as [key as stored, entry]. */
export function findRepo(reg: Registry | null, repo: string): [string, RepoEntry] | null {
  if (!reg) return null;
  const want = repo.toLowerCase();
  for (const [k, e] of Object.entries(reg.repos)) if (k.toLowerCase() === want) return [k, e];
  return null;
}

function bad(msg: string): never { throw new ValidationError(`hubs.json: ${msg}`); }

function parseProject(v: unknown, repo: string): ProjectChoice {
  if (v === null || v === undefined) return null;
  if (v === "none") return "none";
  const p = v as Record<string, unknown>;
  if (typeof v !== "object" || typeof p.id !== "string") bad(`${repo}.project must be null, "none" or { id, number, title }`);
  return { id: p.id as string, number: typeof p.number === "number" ? p.number : null, title: typeof p.title === "string" ? p.title : null };
}

function parseEntry(repo: string, v: unknown): RepoEntry {
  const e = v as Record<string, unknown>;
  if (!e || typeof e !== "object") bad(`${repo} must be an object`);
  if (!ANSWERS.includes(e.answer as Answer)) bad(`${repo}.answer must be on, off or never`);
  if (!Number.isInteger(e.port)) bad(`${repo}.port must be a whole number`);
  if (typeof e.dbPath !== "string" || !e.dbPath) bad(`${repo}.dbPath must be a path`);
  if (typeof e.token !== "string" || !e.token) bad(`${repo}.token must be a string`);
  const out: RepoEntry = {
    answer: e.answer as Answer, repoId: typeof e.repoId === "string" ? e.repoId : null, port: e.port as number, dbPath: e.dbPath,
    token: e.token, project: parseProject(e.project, repo), answeredAt: typeof e.answeredAt === "string" ? e.answeredAt : "",
  };
  if (typeof e.intervalMs === "number") out.intervalMs = e.intervalMs;
  if (e.steps !== undefined) out.steps = parseSteps(e.steps) ?? undefined;
  return out;
}

/** The registry, or null when there is no file yet (first run). Throws ValidationError on a broken file. */
export function loadRegistry(path: string): Registry | null {
  if (!existsSync(path)) return null;
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(readFileSync(path, "utf8")); } catch (e) { bad(`${path} is not JSON (${(e as Error).message})`); }
  if (!raw || typeof raw !== "object") bad(`${path} must hold an object`);
  const repos: Record<string, RepoEntry> = {};
  const src = (raw.repos ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(src)) repos[k] = parseEntry(k, v);
  const s = raw.sleepAfterMin;
  return { version: 1, sleepAfterMin: typeof s === "number" && s >= 0 ? s : DEFAULT_SLEEP_AFTER_MIN, ...(raw.chooseReposShown === true ? { chooseReposShown: true } : raw.chooseReposShown === false ? { chooseReposShown: false } : {}), repos };
}

/** Writes a temp file of its own (mode 600), then renames it over `path`. Writers go through updateRegistry. */
export function saveRegistry(path: string, reg: Registry): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, JSON.stringify(reg, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** Writes `reg` only if `path` doesn't exist yet (atomic: a hard link of a temp file); returns what is on disk after. */
export function createRegistryIfMissing(path: string, reg: Registry): Registry {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, JSON.stringify(reg, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  try { linkSync(tmp, path); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  finally { rmSync(tmp, { force: true }); }
  return loadRegistry(path) ?? reg;
}

/**
 * Runs fn while holding `lockPath` (created exclusively). Waits up to waitMs for another holder; a lock older than
 * staleMs (its holder died) is removed. Released when fn settles.
 */
export async function withFileLock<T>(lockPath: string, fn: () => Promise<T>, o: { waitMs?: number; staleMs?: number } = {}): Promise<T> {
  const waitMs = o.waitMs ?? 20_000, staleMs = o.staleMs ?? 60_000, end = Date.now() + waitMs;
  mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 });
  for (;;) {
    try { closeSync(openSync(lockPath, "wx", 0o600)); break; } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try { if (Date.now() - statSync(lockPath).mtimeMs > staleMs) { rmSync(lockPath, { force: true }); continue; } } catch { continue; }
      if (Date.now() >= end) throw new Error(`${lockPath} is busy (another hgs is writing); try again`);
      await Bun.sleep(20 + Math.random() * 30);
    }
  }
  try { return await fn(); } finally { rmSync(lockPath, { force: true }); }
}

/**
 * The one way to change the registry: under `<path>.lock`, re-reads the file, applies fn, saves what it returns
 * (null: write nothing). Do slow work (GitHub lookups) before calling; fn gets the current registry.
 */
export async function updateRegistry(path: string, fn: (reg: Registry | null) => Registry | null | Promise<Registry | null>): Promise<Registry | null> {
  return withFileLock(`${path}.lock`, async () => {
    const cur = loadRegistry(path);
    const next = await fn(cur);
    if (next) saveRegistry(path, next);
    return next ?? cur;
  });
}

/** The registry built from the sandbox-era hub.json and config.json's token; null when there is no hub.json. Writes nothing. */
export function migrateFromHubJson(o: { hubJsonPath: string; clientConfigPath: string; home: string; now: Date }): Registry | null {
  if (!existsSync(o.hubJsonPath)) return null;
  const hub = loadHubConfig(o.hubJsonPath, o.home);
  const token = loadClientConfig(o.clientConfigPath).token;
  const e: RepoEntry = {
    answer: "on", repoId: hub.repoId, port: hub.port ?? DEFAULT_PORT, dbPath: hub.dbPath, token: token || newToken(),
    project: { id: hub.projectId, number: null, title: null }, answeredAt: o.now.toISOString(), intervalMs: hub.intervalMs,
  };
  if (hub.steps) e.steps = hub.steps;
  return { ...emptyRegistry(), repos: { [hub.repo]: e } };
}

/** The lowest port from 7420 up that no entry holds and nothing answers on. */
export async function allocatePort(reg: Registry | null, answers: (port: number) => Promise<boolean>): Promise<number> {
  const held = new Set(Object.values(reg?.repos ?? {}).map((e) => e.port));
  for (let p = FIRST_PORT; p < 65536; p++) if (!held.has(p) && !(await answers(p))) return p;
  throw new Error("no free port from 7420 up");
}

/** answer: the entry's, so a hub whose repo was turned off can stop itself; null when the entry is gone. */
export interface HubSettings { sleepAfterMin: number; project: ProjectChoice; answer: Answer | null }

/** For the hub: its entry's sleepAfterMin and project, re-reading the file at most once a minute; a failed read keeps the last good values. */
export function registryReader(path: string, repo: string, now: () => number, everyMs = 60_000): () => HubSettings {
  let cached: HubSettings = { sleepAfterMin: DEFAULT_SLEEP_AFTER_MIN, project: null, answer: "on" }, at = -Infinity;
  return () => {
    if (now() - at < everyMs) return cached;
    at = now();
    try {
      const reg = loadRegistry(path);
      const e = findRepo(reg, repo)?.[1];
      if (reg && e) cached = { sleepAfterMin: reg.sleepAfterMin, project: e.project, answer: e.answer };
      else if (reg) cached = { ...cached, answer: null };
    } catch { /* keep the last good values */ }
    return cached;
  };
}
