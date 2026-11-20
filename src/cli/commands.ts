import type { FieldMap, HubIssue } from "../shared/types.ts";
import { UsageError } from "../shared/errors.ts";
import type { ClientConfig } from "../shared/config.ts";
import { DEFAULT_BASE, DEFAULT_REVIEWERS, DEFAULT_CLAIM_NAME, DEFAULT_REVIEW_PROMPT, DEFAULT_START_PROMPT } from "../shared/agent-runs.ts";
import { HubClient, type LinkKindArg } from "./client.ts";
import { cleanWorktree, launch, review, type Runner } from "./launch.ts";

export interface Args { pos: string[]; flags: Map<string, string[]>; bools: Set<string> }
export interface Ctx {
  json: boolean;
  out: (s: string) => void;
  config: { load(): ClientConfig; save(patch: ClientConfig): void };
  client(): HubClient;
  makeClient(hubUrl: string, token: string): HubClient;
  run: Runner;
  /** Appends a line to a file, creating it and its folder if needed (main.ts does the write). */
  appendLine(file: string, line: string): Promise<void>;
  env: { agent: string | null; host: string | null; terminal: string | null; cwd: string };
}

const BOOLS = new Set(["--json", "--remove", "--dry-run", "--force", "--focus", "--clean"]);

export function parseArgs(argv: string[]): Args {
  const a: Args = { pos: [], flags: new Map(), bools: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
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
const many = (a: Args, f: string) => a.flags.get(f) ?? [];
function need(v: string | undefined, what: string): string {
  if (!v) throw new UsageError(`missing ${what}`);
  return v;
}

function issueLine(i: HubIssue): string {
  const id = i.number ? `#${i.number}` : i.id;
  const st = String(i.fields.Status ?? "-");
  const extra = [i.fields.state === "CLOSED" ? "closed" : "", i.fields.Worker ? `[${i.fields.Worker}]` : "", i.sync.state !== "synced" ? `(${i.sync.state})` : ""].filter(Boolean).join(" ");
  return `${id.padEnd(6)} ${st.padEnd(12)} ${i.fields.title}${extra ? "  " + extra : ""}`;
}
function issueText(i: HubIssue): string {
  const f = i.fields;
  const lines = [`${i.number ? `#${i.number}` : i.id} ${f.title}`, `${f.state}${f.stateReason ? ` (${f.stateReason})` : ""} · ${f.Status ?? "-"} · v${i.version} · ${i.sync.state}`];
  for (const k of ["Priority", "Size", "Estimate", "Iteration", "Start date", "Target date", "Worker", "labels", "assignees", "milestone"] as const) {
    const v = f[k];
    if (v !== null && v !== undefined && !(Array.isArray(v) && !v.length)) lines.push(`${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
  }
  if (f.body) lines.push("", String(f.body));
  for (const c of i.comments) if (!c.deleted) lines.push("", `— ${c.hubUser ?? c.author}${c.viaHub ? " via hub" : ""} ${c.createdAt}${c.state === "pending" ? " (pending)" : ""}`, c.body);
  return lines.join("\n");
}

function show(ctx: Ctx, v: unknown, text: () => string) { ctx.out(ctx.json ? JSON.stringify(v, null, 2) : text()); }

const FIELD_FLAGS: Record<string, keyof FieldMap> = {
  "--title": "title", "--body": "body", "--status": "Status", "--priority": "Priority", "--size": "Size",
  "--estimate": "Estimate", "--iteration": "Iteration", "--start": "Start date", "--target": "Target date",
  "--milestone": "milestone", "--worker": "Worker",
};
function fieldsFrom(a: Args): FieldMap {
  const f: FieldMap = {};
  for (const [flag, field] of Object.entries(FIELD_FLAGS)) {
    const v = one(a, flag);
    if (v === undefined) continue;
    f[field] = field === "Estimate" ? (v === "" ? null : Number(v)) : v === "" ? null : v;
  }
  const state = one(a, "--state");
  if (state) {
    if (!["open", "closed"].includes(state.toLowerCase())) throw new UsageError("--state is open or closed");
    f.state = state.toUpperCase();
  }
  const reason = one(a, "--reason");
  if (reason) f.stateReason = reason.toUpperCase();
  return f;
}

const CONFIG_KEYS = ["hubUrl", "token", "launch.program", "launch.argv", "launch.name", "launch.prompt", "launch.base", "reviewPrompt"];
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
    const list = await ctx.client().list(f);
    show(ctx, list, () => list.map(issueLine).join("\n"));
    return 0;
  },
  async show(ctx, a) {
    const i = await ctx.client().show(need(a.pos[1], "<id>"));
    show(ctx, i, () => issueText(i));
    return 0;
  },
  async new(ctx, a) {
    const f = fieldsFrom(a);
    need(f.title as string | undefined, "--title");
    if (many(a, "--label").length) f.labels = many(a, "--label");
    if (many(a, "--assignee").length) f.assignees = many(a, "--assignee");
    const i = await ctx.client().create(f);
    show(ctx, i, () => `created ${i.id}: ${i.fields.title}`);
    return 0;
  },
  async edit(ctx, a) {
    const id = need(a.pos[1], "<id>");
    const c = ctx.client();
    const cur = await c.show(id);
    const f = fieldsFrom(a);
    const setOp = (field: "labels" | "assignees", flag: string) => {
      const add = many(a, `${flag}+`), del = many(a, `${flag}-`), set = many(a, flag);
      if (!add.length && !del.length && !set.length) return;
      const base = set.length ? set : ((cur.fields[field] as string[] | null) ?? []);
      f[field] = [...new Set([...base, ...add])].filter((x) => !del.includes(x)).sort();
    };
    setOp("labels", "--label");
    setOp("assignees", "--assignee");
    if (!Object.keys(f).length) throw new UsageError("nothing to change");
    const v = one(a, "--version");
    const i = await c.edit(id, v === undefined ? cur.version : Number(v), f);
    show(ctx, i, () => issueLine(i));
    return 0;
  },
  async comment(ctx, a) {
    const i = await ctx.client().comment(need(a.pos[1], "<id>"), need(a.pos.slice(2).join(" ") || undefined, "<text>"));
    show(ctx, i, () => `commented on ${i.number ? `#${i.number}` : i.id} (posted at the next cycle)`);
    return 0;
  },
  async link(ctx, a) {
    const id = need(a.pos[1], "<id>");
    const kinds: [string, LinkKindArg][] = [["--blocked-by", "blocked_by"], ["--relates-to", "relates_to"], ["--parent", "parent"], ["--sub", "sub"]];
    const k = kinds.find(([flag]) => one(a, flag) !== undefined);
    if (!k) throw new UsageError("link <id> --blocked-by|--relates-to|--parent|--sub <id> [--remove]");
    const i = await ctx.client().link(id, k[1], one(a, k[0])!, a.bools.has("--remove"));
    show(ctx, i, () => `${a.bools.has("--remove") ? "unlinked" : "linked"} ${id} ${k[0].slice(2)} ${one(a, k[0])}`);
    return 0;
  },
  async start(ctx, a) {
    const i = await ctx.client().start(need(a.pos[1], "<id>"), one(a, "--agent") ?? ctx.env.agent ?? "agent", ctx.env.host, ctx.env.terminal, a.bools.has("--force"));
    show(ctx, i, () => `${i.fields.Worker} started ${i.number ? `#${i.number}` : i.id}`);
    return 0;
  },
  async launch(ctx, a) {
    const c = ctx.client();
    const issue = await c.show(need(a.pos[1], "<id>"));
    const repo = String((await c.meta()).repo ?? "");
    const r = await launch({ issue, repo, cfg: ctx.config.load().launch ?? {}, cwd: one(a, "--cwd") ?? ctx.env.cwd, terminal: ctx.env.terminal, focus: a.bools.has("--focus"), run: ctx.run, space: one(a, "--space"), excludeLocally: (f, l) => ctx.appendLine(f, l) });
    show(ctx, r, () => `${r.excluded ? "added worktrees/ to .git/info/exclude\n" : ""}${r.reused ? "reused" : "created"} ${r.worktree} (${r.branch}), tab ${r.tab}`);
    return 0;
  },
  async step(ctx, a) {
    const r = one(a, "--round");
    if (r !== undefined && !/^[1-9]\d*$/.test(r)) throw new UsageError("--round is a positive whole number");
    const i = await ctx.client().step(need(a.pos[1], "<id>"), need(a.pos[2], "<step>"), r === undefined ? undefined : Number(r));
    const p = i.progress;
    show(ctx, i, () => `${i.number ? `#${i.number}` : i.id}${p ? ` → ${p.index}/${p.total} ${p.label}${p.round > 1 ? ` · round ${p.round}` : ""}` : ""}`);
    return 0;
  },
  async review(ctx, a) {
    if (!ctx.env.terminal) throw new UsageError("run hgs review from the lead's terminal");
    const pr = one(a, "--pr");
    if (!pr || !/^[1-9]\d*$/.test(pr)) throw new UsageError("review <id> --pr <n>");
    const c = ctx.client();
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
        const issue = await ctx.client().show(id);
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
    const i = await ctx.client().stop(id);
    show(ctx, clean ? { ...i, clean: { removed: clean.removed, branchDeleted: clean.branchDeleted } } : i, () => `stopped ${i.number ? `#${i.number}` : i.id}`);
    return 0;
  },
  async events(ctx, a) {
    const since = one(a, "--since");
    const code = await ctx.client().events((e) => ctx.out(JSON.stringify(e)), since === undefined ? undefined : Number(since));
    return code === 4401 ? 1 : 0;
  },
  async sync(ctx, a) {
    const c = ctx.client();
    if (a.pos[1] === "status") {
      const s = await c.syncStatus();
      show(ctx, s, () => [
        `${s.repo} · ${s.project}`,
        s.paused ? s.paused.banner : `last cycle: ${s.lastCycle ? `${s.lastCycle.finishedAt} (${s.lastCycle.points} points, ${s.lastCycle.pushed} pushed, ${s.lastCycle.pulled} pulled)` : "never"}`,
        `next cycle: ${s.nextCycleAt ?? "-"} · queue: ${s.queueLength} · errors: ${s.errors.length} · budget: ${s.budget ? `${s.budget.remaining}/${s.budget.limit}` : "-"}`,
        ...s.errors.map((e) => `  ${e.issue} ${e.field}: ${e.message}`),
      ].join("\n"));
      return 0;
    }
    if (a.pos[1] === "run") {
      const r = await c.syncRun(a.bools.has("--force"), a.bools.has("--dry-run"));
      show(ctx, r, () => r.planned ? (r.planned.length ? r.planned.join("\n") : "nothing to push") : `pushed ${r.pushed}, pulled ${r.pulled}, held ${r.held}, failed ${r.failed}, ${r.points} points${r.paused ? `, paused (${r.paused})` : ""}`);
      return 0;
    }
    throw new UsageError("sync status | sync run [--dry-run] [--force]");
  },
  async user(ctx, a) {
    if (a.pos[1] !== "add") throw new UsageError("user add <name> --role <role>");
    const r = await ctx.client().addUser(need(a.pos[2], "<name>"), need(one(a, "--role"), "--role"), one(a, "--owner"));
    show(ctx, r, () => `token for ${r.name} (${r.role}), shown once:\n${r.token}`);
    return 0;
  },
};

export const USAGE = `usage: hgs <command> [--json]
  login <url> <token>            config get|set|unset <key> [value]
  list [--status --assignee --label --worker --q]
  show <id>                      new --title <t> [--body --status --priority --size --estimate --label --assignee]
  edit <id> [--title --body --status --priority --size --estimate --state --reason --label+ --label- --assignee+ --assignee- --version]
  comment <id> <text>            link <id> --blocked-by|--relates-to|--parent|--sub <id> [--remove]
  start <id> [--agent <name>] [--force]   launch <id> [--focus] [--cwd <path>] [--space <id>]   stop <id> [--clean]
  review <id> --pr <n>
  step <id> <step> [--round <n>]
  events [--since <seq>]         sync status | sync run [--dry-run] [--force]
  user add <name> --role <role> [--owner <name>]`;

