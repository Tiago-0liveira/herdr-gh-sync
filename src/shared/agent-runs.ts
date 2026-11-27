import { ValidationError } from "./errors.ts";
import type { Progress, Step } from "./types.ts";

export const DEFAULT_STEPS: Step[] = [
  { id: "intake", label: "Intake" },
  { id: "design", label: "Design" },
  { id: "plan", label: "Plan" },
  { id: "tree", label: "Issue tree" },
  { id: "assign", label: "Assign" },
  { id: "implement", label: "Implement" },
  { id: "pr", label: "PR" },
  { id: "verify", label: "Verify" },
  { id: "review", label: "Review" },
  { id: "merge", label: "Merge queue" },
  { id: "close", label: "Close" },
];

export interface LaunchConfig { program?: string; argv?: string[]; name?: string; prompt?: string; base?: string }
export interface Reviewer { name: string; argv: string[] }

export const DEFAULT_CLAIM_NAME = "lead-{n}";
/** The agent Start runs when none is configured: Claude Code. */
export const DEFAULT_PROGRAM = "claude";
export const DEFAULT_ARGV: string[] = ["claude"];
export const DEFAULT_BASE = "origin/HEAD";
export const DEFAULT_START_PROMPT = `You are the lead for issue #{n} "{title}" ({url}) on this repo's board.
1. Run \`hgs start {n} --agent {name}\` first. It claims the issue on the hub.
2. Follow the factory-lead loop. When you begin each step, report it:
   \`hgs step {n} <intake|design|plan|tree|assign|implement|pr|verify|review|merge|close>\`.
   Report a repeated verify or fix pass by running the same step again.
3. When the PR is open, run \`hgs review {n} --pr <its number>\`.
4. When the loop closes the issue, run \`hgs step {n} close\`, then \`hgs stop {n} --clean\`.
When you need the author to answer or do something by hand (run a command, log in, approve), run \`hgs ask {n} "<question or what to run>"\` and wait for the reply.
When the answer is one of a few choices, add \`--option "<choice>"\` for each (at most 6).
For progress notes only the author needs to see, run \`hgs note {n} "<text>"\`.`;
export const DEFAULT_REVIEW_PROMPT = `Review PR {pr} for issue #{n} "{title}" ({url}). Check it against the issue's acceptance criteria and the design doc it links. Report each finding with file and line, most severe first; say "no findings" if there are none. Do not change any file.`;
export const DEFAULT_REVIEWERS: Reviewer[] = [{ name: "Claude", argv: ["claude", "-p", "{prompt}"] }];

/** The progress after reporting `step`. Repeating the current step adds a round; a new step starts at round 1. */
export function nextProgress(steps: Step[], prev: Progress | null, step: string, o: { round?: number; at: string; by: string }): Progress {
  const i = steps.findIndex((s) => s.id === step);
  if (i < 0) throw new ValidationError(`unknown step "${step}"`, { field: "step", allowed: steps.map((s) => s.id) });
  if (o.round !== undefined && (!Number.isInteger(o.round) || o.round < 1)) throw new ValidationError("round must be an integer of 1 or more", { field: "round" });
  const round = o.round ?? (prev?.step === step ? prev.round + 1 : 1);
  return { step, label: steps[i]!.label, index: i + 1, total: steps.length, round, at: o.at, by: o.by };
}

export function slugify(title: string, max = 30): string {
  const full = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // Cut at max; when that lands inside a word, drop the partial word (unless it is the only word).
  let s = full.slice(0, max);
  if (full.length > max && full[max] !== "-" && s.includes("-")) s = s.slice(0, s.lastIndexOf("-"));
  s = s.replace(/-+$/, "");
  return s || "issue";
}

export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? vars[k]! : m));
}

export function claimName(template: string, id: string): string {
  const name = fill(template, { n: id.toLowerCase() });
  if (!/^[a-z0-9._-]{1,40}$/.test(name)) throw new ValidationError(`claim name "${name}" must match ^[a-z0-9._-]{1,40}$`, { field: "name" });
  return name;
}

export function reviewTerminalName(reviewer: string, id: string, round: number): string {
  return `review-${reviewer.toLowerCase()}-${id.toLowerCase()}${round > 1 ? `-r${round}` : ""}`;
}

/** The next round for a reviewer on an issue: one past the highest round among existing terminals named
 *  review-<reviewer>-<id>[-r<k>], or 1 when there are none. Finished terminals count: their names stay taken. */
export function nextReviewRound(names: string[], reviewer: string, id: string): number {
  const base = reviewTerminalName(reviewer, id, 1);
  let max = 0;
  for (const n of names) {
    if (n === base) max = Math.max(max, 1);
    else if (n.startsWith(`${base}-r`) && /^\d+$/.test(n.slice(base.length + 2))) max = Math.max(max, Number(n.slice(base.length + 2)));
  }
  return max + 1;
}

export function branchName(issue: { id: string; number: number | null; fields: { title?: unknown } }): string {
  const title = typeof issue.fields.title === "string" ? issue.fields.title : "";
  return `${issue.number ?? issue.id.toLowerCase()}-${slugify(title)}`;
}

/** "owner/name" from a GitHub remote URL (https, ssh:// or scp form), or null when it isn't one. */
export function repoFromRemote(url: string): string | null {
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}
