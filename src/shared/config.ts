// Client config (config.json, shared by hgs and the pane) and hub config (hub.json).
// Paths are passed in: only the two main.ts files read the environment.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Step } from "./types.ts";
import type { LaunchConfig, Reviewer } from "./agent-runs.ts";
import { ScopeError, ValidationError } from "./errors.ts";

export interface ClientConfig { hubUrl?: string; token?: string; launch?: LaunchConfig; reviewers?: Reviewer[]; reviewPrompt?: string }
export interface HubConfig { repo: string; repoId: string; projectId: string; port: number; dbPath: string; intervalMs: number; assignees: AssigneeScope; steps: Step[] | null }
/** Whose issues the hub reads: "me" (the hub's own GitHub login, the default), named logins, or "all" (the whole board). */
export type AssigneeScope = "me" | "all" | string[];

export const DEFAULT_PORT = 7417;
export const DEFAULT_INTERVAL_MS = 300_000;

export function configPaths(env: Record<string, string | undefined>, home: string) {
  const dir = join(home, ".config", "herdr-gh-sync");
  const hub = env.HGS_HUB_CONFIG ?? join(dir, "hub.json");
  return { client: env.HGS_CONFIG ?? join(dir, "config.json"), hub, ghToken: join(dirname(hub), "gh-token") };
}

export function loadClientConfig(path: string): ClientConfig {
  if (!existsSync(path)) return {};
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const out: ClientConfig = {};
  if (typeof raw.hubUrl === "string") out.hubUrl = raw.hubUrl;
  if (typeof raw.token === "string") out.token = raw.token;
  if (raw.launch && typeof raw.launch === "object" && !Array.isArray(raw.launch)) {
    const l = raw.launch as Record<string, unknown>, launch: LaunchConfig = {};
    for (const k of ["program", "name", "prompt", "base"] as const) if (typeof l[k] === "string") launch[k] = l[k] as string;
    if (isStrings(l.argv)) launch.argv = l.argv;
    out.launch = launch;
  }
  if (Array.isArray(raw.reviewers) && raw.reviewers.every((r) => r && typeof r === "object" && typeof (r as Reviewer).name === "string" && isStrings((r as Reviewer).argv))) {
    out.reviewers = (raw.reviewers as Reviewer[]).map((r) => ({ name: r.name, argv: r.argv }));
  }
  if (typeof raw.reviewPrompt === "string") out.reviewPrompt = raw.reviewPrompt;
  return out;
}
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Merges `patch` into the file and writes it with mode 600. */
export function saveClientConfig(path: string, patch: ClientConfig): ClientConfig {
  const next = { ...loadClientConfig(path), ...patch };
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
  return next;
}

const STEP_ID = /^[a-z][a-z0-9-]{0,20}$/;

function parseAssignees(v: unknown): AssigneeScope {
  if (v === undefined) return "me";
  if (v === "all") return "all";
  if (Array.isArray(v) && !v.length) throw new ValidationError('hub.json assignees: an empty list is no longer allowed; use "all" for the whole board', { field: "assignees" });
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x !== "")) throw new ValidationError('hub.json assignees must be a list of GitHub logins or "all"', { field: "assignees" });
  return v as string[];
}

function parseSteps(v: unknown): Step[] | null {
  if (v === undefined) return null;
  if (!Array.isArray(v) || !v.length) throw new ValidationError("hub.json steps must be a non-empty list of { id, label }", { field: "steps" });
  const seen = new Set<string>();
  return v.map((s) => {
    const id = (s as Step)?.id, label = (s as Step)?.label;
    if (typeof id !== "string" || !STEP_ID.test(id)) throw new ValidationError("a step id must match ^[a-z][a-z0-9-]{0,20}$", { field: "steps" });
    if (typeof label !== "string" || label.trim() === "") throw new ValidationError("a step label must be a non-empty string", { field: "steps" });
    if (seen.has(id)) throw new ValidationError(`duplicate step id ${id}`, { field: "steps" });
    seen.add(id);
    return { id, label };
  });
}

export function loadHubConfig(path: string, home: string): HubConfig {
  if (!existsSync(path)) throw new ValidationError(`hub config not found: ${path}`);
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown> & Partial<HubConfig>;
  if (!raw.repo || !raw.repoId || !raw.projectId) throw new ScopeError(`${path} must name repo, repoId and projectId`);
  return {
    repo: raw.repo, repoId: raw.repoId, projectId: raw.projectId,
    port: raw.port ?? DEFAULT_PORT,
    dbPath: raw.dbPath ?? join(home, ".local", "share", "herdr-gh-sync", "hub.sqlite"),
    intervalMs: raw.intervalMs ?? DEFAULT_INTERVAL_MS,
    assignees: parseAssignees(raw.assignees), steps: parseSteps(raw.steps),
  };
}
