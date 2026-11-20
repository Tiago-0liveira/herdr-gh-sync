// hgs launch: a git worktree per issue and a Herdr tab running the configured agent. Every external command goes through the injected Runner.
import { dirname } from "node:path";
import type { HubIssue } from "../shared/types.ts";
import { DEFAULT_BASE, DEFAULT_CLAIM_NAME, DEFAULT_START_PROMPT, branchName, claimName, fill, type LaunchConfig } from "../shared/agent-runs.ts";

export type Runner = (cmd: string, args: string[], opts?: { cwd?: string }) => Promise<{ code: number; stdout: string; stderr: string }>;

export function issueUrl(repo: string, i: HubIssue): string {
  return i.number ? `https://github.com/${repo}/issues/${i.number}` : "not on GitHub yet";
}

export interface LaunchOpts { issue: HubIssue; repo: string; cfg: LaunchConfig; cwd: string; terminal: string | null; focus: boolean; run: Runner }

export async function launch(o: LaunchOpts): Promise<{ tab: string; worktree: string; branch: string; reused: boolean }> {
  const { issue, cfg, run } = o;
  const label = issue.number ? `#${issue.number}` : issue.id;
  const status = String(issue.fields.Status ?? "");
  if (status !== "Ready") throw new Error(`${label} is ${status || "without a status"}, not Ready`);
  if (issue.claim) throw new Error(`${label} is already claimed by ${issue.claim.worker}`);
  if (!cfg.argv?.length) throw new Error(`pick an agent first: hgs config set launch.argv '["claude"]'`);

  const ok = async (cmd: string, args: string[]) => {
    const r = await run(cmd, args);
    if (r.code !== 0) throw new Error(`${[cmd, ...args.slice(0, 4)].join(" ")} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
    return r;
  };

  const common = (await ok("git", ["-C", o.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
  const main = dirname(common);
  if ((await run("git", ["-C", main, "check-ignore", "-q", "worktrees/"])).code !== 0) throw new Error("add worktrees/ to .gitignore first, so worktrees stay out of the repo");

  const branch = branchName(issue);
  const rel = `worktrees/${branch}`, worktree = `${main}/${rel}`;
  const list = (await ok("git", ["-C", main, "worktree", "list", "--porcelain"])).stdout;
  const reused = list.split("\n").some((l) => l === `worktree ${worktree}`);
  if (!reused) {
    await ok("git", ["-C", main, "fetch", "origin"]);
    const exists = (await run("git", ["-C", main, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0;
    await ok("git", ["-C", main, "worktree", "add", rel, ...(exists ? [branch] : ["-b", branch, cfg.base ?? DEFAULT_BASE])]);
  }

  let space: string | undefined;
  if (o.terminal) {
    const labels = (JSON.parse((await ok("hc", ["get", o.terminal])).stdout) as { labels?: Record<string, string> }).labels ?? {};
    space = labels["herdr.space"];
  }

  const n = issue.number ? String(issue.number) : issue.id;
  const title = String(issue.fields.title ?? "");
  const task = fill(cfg.prompt ?? DEFAULT_START_PROMPT, { n, title, url: issueUrl(o.repo, issue), name: claimName(cfg.name ?? DEFAULT_CLAIM_NAME, n) });
  const full = `#${n} ${title}`;
  const name = full.length > 40 ? `${full.slice(0, 39)}…` : full;
  const payload = { name, folder: worktree, argv: cfg.argv, task, focus: o.focus, ...(space ? { space } : {}) };
  const tab = (await ok("herdr-app", ["do", "tab.new", JSON.stringify(payload)])).stdout.trim();
  return { tab, worktree, branch, reused };
}
