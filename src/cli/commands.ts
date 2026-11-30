import type { HubIssue } from "../shared/types.ts";
import { UsageError } from "../shared/errors.ts";
import type { ClientConfig } from "../shared/config.ts";
import { DEFAULT_SLEEP_AFTER_MIN } from "../shared/registry.ts";
import { DEFAULT_BASE, DEFAULT_REVIEWERS, DEFAULT_CLAIM_NAME, DEFAULT_REVIEW_PROMPT, DEFAULT_START_PROMPT } from "../shared/agent-runs.ts";
import { HubClient } from "./client.ts";
import { cleanWorktree, launch, review } from "./launch.ts";
import { hubRestart, hubStart, hubStop, hubsList, repoOffOrNever, repoOn, repoProject, reposScan, resolveHub, setChooseReposShown, setSleepAfter, type HubsCtx, type StartResult } from "./hubs.ts";

export interface Args { pos: string[]; flags: Map<string, string[]>; bools: Set<string> }
export interface Ctx extends HubsCtx {
  config: { load(): ClientConfig; save(patch: ClientConfig): void };
  /** Appends a line to a file, creating it and its folder if needed (main.ts does the write). */
  appendLine(file: string, line: string): Promise<void>;
  env: { agent: string | null; host: string | null; terminal: string | null; cwd: string };
}

/** --force is start's admin override (sync run has none). */
const BOOLS = new Set(["--json", "--force", "--focus", "--clean", "--no-start"]);

export function parseArgs(argv: string[]): Args {
  const a: Args = { pos: [], flags: new Map(), bools: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "--") { a.pos.push(...argv.slice(i + 1)); break; } // the rest is text (ask, note), --words and all
    if (BOOLS.has(t)) a.bools.add(t);
    else if (t.startsWith("--")) {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${t} needs a value`);
      a.flags.set(t, [...(a.flags.get(t) ?? []), v]);
    } else a.pos.push(t);
  }
  return a;
}
const one = (a: Args, f: string) => a.flags.get(f)?.at(-1);
function need(v: string | undefined, what: string): string {
  if (!v) throw new UsageError(`missing ${what}`);
  return v;
}

/** The hub for this command: --repo, else the folder's repo, through the registry (hubs.ts resolveHub). */
async function client(ctx: Ctx, a: Args): Promise<HubClient> {
  const h = await resolveHub(ctx, one(a, "--repo"));
  return ctx.makeClient(h.url, h.token);
}

function startText(r: StartResult): string {
  if (r.error) return `the hub for ${r.repo} didn't start: ${r.error}`;
  return r.started ? `started the hub for ${r.repo} at ${r.url}${r.terminal ? ` (terminal ${r.terminal})` : ""}` : `the hub for ${r.repo} is already running at ${r.url}`;
}

const ref = (i: HubIssue) => (i.number ? `#${i.number}` : i.id);

function issueLine(i: HubIssue): string {
  const st = String(i.fields.Status ?? "-");
  const worker = i.claim?.worker;
  const extra = [i.fields.state === "CLOSED" ? "closed" : "", worker ? `[${worker}]` : "", i.needsYou ? "[needs you]" : ""].filter(Boolean).join(" ");
  return `${ref(i).padEnd(6)} ${st.padEnd(12)} ${i.fields.title}${extra ? "  " + extra : ""}`;
}
function issueText(i: HubIssue): string {
  const f = i.fields;
  const lines = [`${ref(i)} ${f.title}`, `${f.state}${f.stateReason ? ` (${f.stateReason})` : ""} · ${f.Status ?? "-"} · v${i.version}`];
  if (i.needsYou) lines.push(`Needs you since ${i.needsYou.at} (asked by ${i.needsYou.by})`);
  for (const k of ["labels", "assignees"] as const) {
    const v = f[k];
    if (v !== null && v !== undefined && !(Array.isArray(v) && !v.length)) lines.push(`${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
  }
  if (f.body) lines.push("", String(f.body));
  for (const c of i.comments) {
    if (c.deleted) continue;
    lines.push("", `— ${c.author} ${c.createdAt}${c.local ? ` · local ${c.kind}` : ""}`, c.body);
    if (c.local && c.kind === "question" && c.options?.length) lines.push(`  options: ${c.options.join(" · ")}`);
  }
  return lines.join("\n");
}

function show(ctx: Ctx, v: unknown, text: () => string) { ctx.out(ctx.json ? JSON.stringify(v, null, 2) : text()); }

/** sleepAfterMin lives in the registry (hubs.json), the others in config.json. */
const CONFIG_KEYS = ["sleepAfterMin", "chooseReposShown", "hubUrl", "token", "launch.program", "launch.argv", "launch.name", "launch.prompt", "launch.base", "reviewPrompt"];
const CONFIG_DEFAULTS: Record<string, string> = {
  "launch.name": DEFAULT_CLAIM_NAME, "launch.prompt": DEFAULT_START_PROMPT, "launch.base": DEFAULT_BASE, reviewPrompt: DEFAULT_REVIEW_PROMPT,
};

export const COMMANDS: Record<string, (ctx: Ctx, a: Args) => Promise<number>> = {
  async login(ctx, a) {
    const url = need(a.pos[1], "<url>"), token = need(a.pos[2], "<token>");
    const me = await ctx.makeClient(url, token).meta(); // refuses a bad token before anything is written
    ctx.config.save({ hubUrl: url, token });
    show(ctx, { hubUrl: url, me: me.me }, () => `logged in to ${url} as ${(me.me as { name: string }).name}`);
    return 0;
  },
  async config(ctx, a) {
    const op = a.pos[1], key = a.pos[2];
    if (!["get", "set", "unset"].includes(op ?? "")) throw new UsageError("config get <key> | config set <key> <value> | config unset <key>");
    if (!key || !CONFIG_KEYS.includes(key)) throw new UsageError(`config keys are ${CONFIG_KEYS.join(", ")}`);
    if (key === "chooseReposShown") {
      const r = op === "get" ? { chooseReposShown: ctx.registry.load()?.chooseReposShown ?? false } : await setChooseReposShown(ctx, op === "set" ? a.pos[3] : "false");
      show(ctx, r, () => String(r.chooseReposShown));
      return 0;
    }
    if (key === "sleepAfterMin") {
      const r = op === "get" ? { sleepAfterMin: ctx.registry.load()?.sleepAfterMin ?? DEFAULT_SLEEP_AFTER_MIN } : await setSleepAfter(ctx, op === "set" ? a.pos[3] : String(DEFAULT_SLEEP_AFTER_MIN));
      show(ctx, r, () => (op === "get" ? String(r.sleepAfterMin) : `sleepAfterMin = ${r.sleepAfterMin}${r.sleepAfterMin ? "" : " (never)"}`));
      return 0;
    }
    const cur = ctx.config.load();
    const [top, sub] = key.split(".") as [keyof ClientConfig, string | undefined];
    if (op === "get") {
      const raw = sub ? (cur.launch as Record<string, unknown> | undefined)?.[sub] : cur[top];
      const v = raw ?? CONFIG_DEFAULTS[key] ?? "";
      const text = typeof v === "string" ? v : JSON.stringify(v);
      ctx.out(ctx.json ? JSON.stringify({ [key]: v }) : text);
      return 0;
    }
    let patch: ClientConfig;
    if (op === "set") {
      let v: unknown = need(a.pos[3], "<value>");
      if (key === "launch.argv") {
        try { v = JSON.parse(v as string); } catch { v = null; }
        if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new UsageError("launch.argv is a JSON list of strings, e.g. '[\"claude\"]'");
      }
      patch = sub ? { launch: { ...cur.launch, [sub]: v } } : ({ [top]: v } as ClientConfig);
    } else if (sub) {
      const launch = { ...cur.launch } as Record<string, unknown>;
      delete launch[sub];
      patch = { launch: Object.keys(launch).length ? launch : undefined };
    } else patch = { [top]: undefined } as ClientConfig;
    ctx.config.save(patch);
    if (ctx.json) ctx.out(JSON.stringify({ ok: true }));
    return 0;
  },
  async list(ctx, a) {
    const f: Record<string, string> = {};
    for (const k of ["status", "assignee", "label", "worker", "q"]) { const v = one(a, `--${k}`); if (v) f[k] = v; }
    const list = await (await client(ctx, a)).list(f);
    show(ctx, list, () => list.map(issueLine).join("\n"));
    return 0;
  },
  async show(ctx, a) {
    const i = await (await client(ctx, a)).show(need(a.pos[1], "<id>"));
    show(ctx, i, () => issueText(i));
    return 0;
  },
  async start(ctx, a) {
    const i = await (await client(ctx, a)).start(need(a.pos[1], "<id>"), one(a, "--agent") ?? ctx.env.agent ?? "agent", ctx.env.host, ctx.env.terminal, a.bools.has("--force"));
    show(ctx, i, () => `${i.claim?.worker} started ${ref(i)}`);
    return 0;
  },
  async ask(ctx, a) {
    const id = need(a.pos[1], "<id>");
    const text = need(a.pos.slice(2).join(" "), "<text>");
    const options = a.flags.get("--option") ?? null;
    const i = await (await client(ctx, a)).ask(id, text, options, ctx.env.host, ctx.env.terminal);
    show(ctx, i, () => `asked on ${ref(i)}: waiting for the author${options?.length ? ` (${options.length} option${options.length === 1 ? "" : "s"})` : ""}`);
    return 0;
  },
  async note(ctx, a) {
    const id = need(a.pos[1], "<id>");
    const i = await (await client(ctx, a)).note(id, need(a.pos.slice(2).join(" "), "<text>"));
    show(ctx, i, () => `noted on ${ref(i)}`);
    return 0;
  },
  /** Clears the Needs you flag once the author answered in the terminal. A stale version exits 3 (main.ts). */
  async resume(ctx, a) {
    const c = (await client(ctx, a));
    const cur = await c.show(need(a.pos[1], "<id>"));
    const i = await c.clear(cur.id, cur.version, "resume");
    show(ctx, i, () => cur.needsYou ? `resumed ${ref(i)}` : `nothing was waiting on ${ref(i)}`);
    return 0;
  },
  async launch(ctx, a) {
    const c = (await client(ctx, a));
    const issue = await c.show(need(a.pos[1], "<id>"));
    const repo = String((await c.meta()).repo ?? "");
    const r = await launch({ issue, repo, cfg: ctx.config.load().launch ?? {}, cwd: one(a, "--cwd") ?? ctx.env.cwd, terminal: ctx.env.terminal, focus: a.bools.has("--focus"), run: ctx.run, space: one(a, "--space"), excludeLocally: (f, l) => ctx.appendLine(f, l) });
    show(ctx, r, () => `${r.excluded ? "added worktrees/ to .git/info/exclude\n" : ""}${r.reused ? "reused" : "created"} ${r.worktree} (${r.branch}), tab ${r.tab}`);
    return 0;
  },
  async step(ctx, a) {
    const r = one(a, "--round");
    if (r !== undefined && !/^[1-9]\d*$/.test(r)) throw new UsageError("--round is a positive whole number");
    const i = await (await client(ctx, a)).step(need(a.pos[1], "<id>"), need(a.pos[2], "<step>"), r === undefined ? undefined : Number(r));
    const p = i.progress;
    show(ctx, i, () => `${ref(i)}${p ? ` → ${p.index}/${p.total} ${p.label}${p.round > 1 ? ` · round ${p.round}` : ""}` : ""}`);
    return 0;
  },
  async review(ctx, a) {
    if (!ctx.env.terminal) throw new UsageError("run hgs review from the lead's terminal");
    const pr = one(a, "--pr");
    if (!pr || !/^[1-9]\d*$/.test(pr)) throw new UsageError("review <id> --pr <n>");
    const c = (await client(ctx, a));
    const issue = await c.show(need(a.pos[1], "<id>"));
    const repo = String((await c.meta()).repo ?? "");
    const cfg = ctx.config.load();
    const r = await review({ issue, repo, pr: Number(pr), reviewers: cfg.reviewers ?? DEFAULT_REVIEWERS, prompt: cfg.reviewPrompt ?? DEFAULT_REVIEW_PROMPT, terminal: ctx.env.terminal, run: ctx.run });
    show(ctx, r, () => `started ${r.terminals.join(", ")}`);
    return 0;
  },
  async stop(ctx, a) {
    const id = need(a.pos[1], "<id>");
    let clean: Awaited<ReturnType<typeof cleanWorktree>> | undefined;
    if (a.bools.has("--clean")) {
      try {
        const issue = await (await client(ctx, a)).show(id);
        clean = await cleanWorktree({ issue, cwd: ctx.env.cwd, run: ctx.run });
      } catch (e) {
        ctx.out(ctx.json ? JSON.stringify({ error: `cleanup failed, claim kept: ${(e as Error).message}` }) : `cleanup failed, claim kept: ${(e as Error).message}`);
        return 1;
      }
      if (!ctx.json) {
        if (clean.removed) ctx.out(`removed ${clean.removed}`);
        if (clean.keptBranch) ctx.out(`kept branch ${clean.keptBranch}: not merged yet`);
      }
    }
    const i = await (await client(ctx, a)).stop(id);
    show(ctx, clean ? { ...i, clean: { removed: clean.removed, branchDeleted: clean.branchDeleted } } : i, () => `stopped ${ref(i)}`);
    return 0;
  },
  async events(ctx, a) {
    const since = one(a, "--since");
    const code = await (await client(ctx, a)).events((e) => ctx.out(JSON.stringify(e)), since === undefined ? undefined : Number(since));
    return code === 4401 ? 1 : 0;
  },
  async sync(ctx, a) {
    const c = (await client(ctx, a));
    if (a.pos[1] === "status") {
      const s = await c.syncStatus();
      show(ctx, s, () => [
        `${s.repo} · ${s.project === "none" ? "no Project" : s.project ? s.project.title ?? s.project.id : "no Project chosen"}${s.state ? ` · ${s.state}` : ""}`,
        s.paused ? s.paused.banner : `last cycle: ${s.lastCycle ? `${s.lastCycle.finishedAt} (${s.lastCycle.points} points, ${s.lastCycle.pulled} pulled)` : "never"}`,
        `next cycle: ${s.nextCycleAt ?? "-"} · budget: ${s.budget ? `${s.budget.remaining}/${s.budget.limit}` : "-"}`,
      ].join("\n"));
      return 0;
    }
    if (a.pos[1] === "run") {
      if (a.bools.has("--force") || a.flags.size || a.pos.length > 2) throw new UsageError("sync run takes no flags");
      const r = await c.syncRun();
      show(ctx, r, () => `pulled ${r.pulled}, ${r.points} points${r.paused ? `, paused (${r.paused})` : ""}`);
      return 0;
    }
    throw new UsageError("sync status | sync run");
  },
  async repos(ctx, a) {
    if (a.pos[1] !== "scan") throw new UsageError("repos scan <folder>…");
    const r = await reposScan(ctx, a.pos.slice(2));
    show(ctx, r, () => [
      `GitHub: ${r.login}${r.hasProjectScope ? "" : " (no project scope: gh auth refresh -s project)"} · lookup ${r.points} point${r.points === 1 ? "" : "s"}`,
      ...r.repos.map((x) => `${x.repo.padEnd(36)} ${x.answer ?? "new"}${x.readable ? "" : ` · ${x.error?.cause ?? "no access"}`}${x.projects.length ? ` · ${x.projects.length} Project${x.projects.length === 1 ? "" : "s"}` : ""}${x.measuredPerHour === null ? "" : ` · ${x.measuredPerHour} points/h`}`),
      ...r.notRepos.map((f) => `${f}: not a GitHub checkout`),
    ].join("\n"));
    return 0;
  },
  async repo(ctx, a) {
    const op = a.pos[1], name = need(a.pos[2], "<owner/name>");
    if (op === "on") {
      const r = await repoOn(ctx, name, { project: one(a, "--project"), noStart: a.bools.has("--no-start"), repoId: one(a, "--repo-id") });
      show(ctx, r, () => `${r.repo} is on (port ${r.port})${r.started ? ", hub started" : ""}${r.error ? `; the hub didn't start: ${r.error}` : ""}`);
      return r.error ? 1 : 0;
    }
    if (op === "off" || op === "never") {
      const r = await repoOffOrNever(ctx, name, op);
      show(ctx, r, () => `${r.repo} is ${op === "off" ? "off; its store is kept" : "never synced; its store is kept"}`);
      return 0;
    }
    if (op === "project") {
      const r = await repoProject(ctx, name, a.pos[3]);
      show(ctx, r, () => `${r.repo}: ${r.project === "none" ? "no Project" : `Project ${r.project?.title ?? r.project?.id}`}`);
      return 0;
    }
    throw new UsageError("repo on|off|never|project <owner/name>");
  },
  async hub(ctx, a) {
    const op = a.pos[1], name = need(a.pos[2], "<owner/name>");
    if (op === "start" || op === "restart") {
      const r = op === "start" ? await hubStart(ctx, name) : await hubRestart(ctx, name);
      show(ctx, r, () => startText(r));
      return r.error ? 1 : 0;
    }
    if (op === "stop") {
      const r = await hubStop(ctx, name);
      show(ctx, r, () => r.stopped ? `stopped the hub for ${r.repo}` : `the hub for ${r.repo} wasn't running (or wasn't started by hgs)`);
      return 0;
    }
    throw new UsageError("hub start|stop|restart <owner/name>");
  },
  async hubs(ctx) {
    const r = await hubsList(ctx);
    show(ctx, r, () => r.length ? r.map((h) => `${h.repo.padEnd(36)} ${h.answer.padEnd(5)} :${h.port} ${h.running ? h.state ?? "running" : "-"}`).join("\n") : "no repos yet: hgs repo on <owner/name>");
    return 0;
  },
  async user(ctx, a) {
    if (a.pos[1] !== "add") throw new UsageError("user add <name> --role <role>");
    const r = await (await client(ctx, a)).addUser(need(a.pos[2], "<name>"), need(one(a, "--role"), "--role"), one(a, "--owner"));
    show(ctx, r, () => `token for ${r.name} (${r.role}), shown once:\n${r.token}`);
    return 0;
  },
};

export const USAGE = `usage: hgs <command> [--json] [--repo <owner/name>]
  repos scan <folder>…           repo on <owner/name> [--project <id|none>] [--no-start]
  repo off|never <owner/name>    repo project <owner/name> <projectId|none>
  hub start|stop|restart <owner/name>   hubs      repo on … [--repo-id <R_…>]
  config set sleepAfterMin <0|10|20|30|60>   config set chooseReposShown true|false
  login <url> <token>            config get|set|unset <key> [value]
  list [--status --assignee --label --worker --q]
  show <id>
  ask <id> <text…> [--option <choice>]…   note <id> <text…>   resume <id>
  start <id> [--agent <name>] [--force]   launch <id> [--focus] [--cwd <path>] [--space <id>]   stop <id> [--clean]
  review <id> --pr <n>
  step <id> <step> [--round <n>]
  events [--since <seq>]         sync status | sync run
  user add <name> --role <role> [--owner <name>]
  -- ends the flags: what follows is text (hgs ask 12 -- use --force?)`;

