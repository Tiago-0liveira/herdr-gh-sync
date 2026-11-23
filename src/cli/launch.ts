// hgs launch: a git worktree per issue and a Herdr tab running the configured agent. Every external command goes through the injected Runner.
import { dirname, join } from "node:path";
import type { HubIssue } from "../shared/types.ts";
import { repoFromRemote, DEFAULT_ARGV, DEFAULT_BASE, DEFAULT_CLAIM_NAME, DEFAULT_START_PROMPT, branchName, claimName, fill, reviewTerminalName, nextReviewRound, type LaunchConfig, type Reviewer } from "../shared/agent-runs.ts";

export type Runner = (cmd: string, args: string[], opts?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;

export function issueUrl(repo: string, i: HubIssue): string {
  return i.number ? `https://github.com/${repo}/issues/${i.number}` : "not on GitHub yet";
}

/** excludeLocally appends a line to a git exclude file (the CLI's main.ts does the file write). */
export interface LaunchOpts { issue: HubIssue; repo: string; cfg: LaunchConfig; cwd: string; terminal: string | null; focus: boolean; run: Runner; space?: string; excludeLocally?: (file: string, line: string) => Promise<void> }

export async function launch(o: LaunchOpts): Promise<{ tab: string; worktree: string; branch: string; reused: boolean; excluded: boolean }> {
  const { issue, cfg, run } = o;
  const label = issue.number ? `#${issue.number}` : issue.id;
  const status = String(issue.fields.Status ?? "");
  if (status !== "Ready") throw new Error(`${label} is ${status || "without a status"}, not Ready`);
  if (issue.claim) throw new Error(`${label} is already claimed by ${issue.claim.worker}`);

  const ok = async (cmd: string, args: string[]) => {
    const r = await run(cmd, args);
    if (r.code !== 0) throw new Error(`${[cmd, ...args.slice(0, 4)].join(" ")} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
    return r;
  };

  const common = (await ok("git", ["-C", o.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
  const main = dirname(common);
  // The folder must be a checkout of the hub's repo, or the agent would work in the wrong project.
  const remote = await run("git", ["-C", main, "remote", "get-url", "origin"]);
  const hint = `start from a Space in a ${o.repo} checkout`;
  if (remote.code !== 0) throw new Error(`${main} has no origin remote, so it isn't a checkout of ${o.repo}; ${hint}`);
  const found = repoFromRemote(remote.stdout);
  if (found?.toLowerCase() !== o.repo.toLowerCase()) throw new Error(`${main} is a checkout of ${found ?? remote.stdout.trim()}, not ${o.repo}; ${hint}`);

  // Worktrees must stay out of the repo. When the repo doesn't ignore worktrees/, add it to the local exclude
  // file (.git/info/exclude): never committed, so the repo itself doesn't change.
  let excluded = false;
  if ((await run("git", ["-C", main, "check-ignore", "-q", "worktrees/"])).code !== 0) {
    if (!o.excludeLocally) throw new Error("add worktrees/ to .gitignore first, so worktrees stay out of the repo");
    await o.excludeLocally(join(common, "info", "exclude"), "worktrees/");
    excluded = true;
  }

  const branch = branchName(issue);
  const rel = `worktrees/${branch}`, worktree = `${main}/${rel}`;
  const list = (await ok("git", ["-C", main, "worktree", "list", "--porcelain"])).stdout;
  const reused = list.split("\n").some((l) => l === `worktree ${worktree}`);
  if (!reused) {
    await ok("git", ["-C", main, "fetch", "origin"]);
    const exists = (await run("git", ["-C", main, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0;
    await ok("git", ["-C", main, "worktree", "add", rel, ...(exists ? [branch] : ["-b", branch, cfg.base ?? DEFAULT_BASE])]);
  }

  let space: string | undefined = o.space;
  if (!space && o.terminal) {
    const labels = (JSON.parse((await ok("hc", ["get", o.terminal])).stdout) as { labels?: Record<string, string> }).labels ?? {};
    space = labels["herdr.space"];
  }

  const n = issue.number ? String(issue.number) : issue.id;
  const title = String(issue.fields.title ?? "");
  const task = fill(cfg.prompt ?? DEFAULT_START_PROMPT, { n, title, url: issueUrl(o.repo, issue), name: claimName(cfg.name ?? DEFAULT_CLAIM_NAME, n) });
  const full = `#${n} ${title}`;
  const name = full.length > 40 ? `${full.slice(0, 39)}…` : full;
  const payload = { name, folder: worktree, argv: cfg.argv?.length ? cfg.argv : DEFAULT_ARGV, task, focus: o.focus, ...(space ? { space } : {}) };
  const tab = (await ok("herdr-app", ["do", "tab.new", JSON.stringify(payload)])).stdout.trim();
  return { tab, worktree, branch, reused, excluded };
}

async function ok(run: Runner, cmd: string, args: string[]) {
  const r = await run(cmd, args);
  if (r.code !== 0) throw new Error(`${[cmd, ...args.slice(0, 4)].join(" ")} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
  return r;
}

export interface ReviewOpts { issue: HubIssue; repo: string; pr: number; reviewers: Reviewer[]; prompt: string; terminal: string; run: Runner }

/** Names of every terminal `hc ls --all --json` knows (live or finished); [] when hc can't say. */
async function reviewTerminalNames(run: Runner): Promise<string[]> {
  const r = await run("hc", ["ls", "--all", "--json"]);
  if (r.code !== 0) return [];
  try {
    const j = JSON.parse(r.stdout);
    const list: unknown[] = Array.isArray(j) ? j : Array.isArray(j?.terminals) ? j.terminals : [];
    return list.map((t) => (t as { name?: unknown })?.name).filter((x): x is string => typeof x === "string");
  } catch { return []; }
}

export async function review(o: ReviewOpts): Promise<{ terminals: string[] }> {
  const { issue } = o;
  const n = issue.number ? String(issue.number) : issue.id;
  const existing = await reviewTerminalNames(o.run);
  const text = fill(o.prompt, { pr: `#${o.pr}`, n, title: String(issue.fields.title ?? ""), url: issueUrl(o.repo, issue) });
  const terminals: string[] = [];
  for (const rv of o.reviewers) {
    const name = reviewTerminalName(rv.name, issue.id, nextReviewRound(existing, rv.name, issue.id));
    const argv = rv.argv.map((a) => fill(a, { prompt: text }));
    await ok(o.run, "hc", ["run", "--bg", "--parent", o.terminal, "--outlive-parent", "--no-notify", "--label", `hgs.issue=${issue.id}`, "--label", `hgs.review=${rv.name}`, "--name", name, "--", ...argv]);
    terminals.push(name);
  }
  return { terminals };
}

export async function cleanWorktree(o: { issue: HubIssue; cwd: string; run: Runner }): Promise<{ removed: string | null; branchDeleted: boolean; keptBranch?: string }> {
  const { run } = o;
  const common = (await ok(run, "git", ["-C", o.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
  const main = dirname(common);
  // A hub-born issue keeps its L-<n> id after it gets a number, so its branch may carry either prefix.
  const prefixes = [o.issue.number, o.issue.id.startsWith("L-") ? o.issue.id.toLowerCase() : null].filter((p) => p != null).map((p) => `${p}-`);
  const root = `${main}/worktrees/`;
  let path: string | null = null, branch: string | null = null, cur: string | null = null;
  for (const l of (await ok(run, "git", ["-C", main, "worktree", "list", "--porcelain"])).stdout.split("\n")) {
    if (l.startsWith("worktree ")) cur = l.slice(9);
    else if (l.startsWith("branch refs/heads/") && cur?.startsWith(root) && !cur.slice(root.length).includes("/") && prefixes.some((p) => l.slice(18).startsWith(p))) { path = cur; branch = l.slice(18); break; }
  }
  if (!path || !branch) return { removed: null, branchDeleted: false };
  await ok(run, "git", ["-C", main, "worktree", "remove", path]);
  const d = await run("git", ["-C", main, "branch", "-d", branch]);
  return { removed: path, branchDeleted: d.code === 0, ...(d.code === 0 ? {} : { keptBranch: branch }) };
}
