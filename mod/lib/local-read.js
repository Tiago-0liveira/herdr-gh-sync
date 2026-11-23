// Reads the local branch state through an injected `run(command, args, opts?) → Promise<{ code, stdout }>`
// (Herdr's exec in the pane, a fake in tests). Read-only and lock-free: every command that looks at a
// working tree carries --no-optional-locks; the only writing command is fetchBase's fetch of the base branch.
import { branchIssue, parseAheadBehind, parseNumstat, parseRefs, parseStatus, parseWorktrees, fetchArgv, FETCH_TIMEOUT_MS } from "./local.js";

export const ARGV = {
  worktrees: (main) => ["-C", main, "worktree", "list", "--porcelain"],
  refs: (main) => ["-C", main, "for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"],
  base: (main, base) => ["-C", main, "rev-parse", "--abbrev-ref", base],
  commonDir: (main) => ["-C", main, "rev-parse", "--path-format=absolute", "--git-common-dir"],
  count: (main, base, branch) => ["-C", main, "rev-list", "--left-right", "--count", `${base}...${branch}`],
  status: (path) => ["-C", path, "--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all"],
  numstat: (path) => ["-C", path, "--no-optional-locks", "diff", "--numstat", "HEAD"],
};

/** stdout of a successful call, or null (non-zero exit, a throw, or junk). */
async function out(run, command, args, opts) {
  try {
    const r = opts ? await run(command, args, opts) : await run(command, args);
    return r && r.code === 0 && typeof r.stdout === "string" ? r.stdout : null;
  } catch { return null; }
}

/** The modification time (ms) of FETCH_HEAD in the repo's common git dir, or null. */
async function fetchedAt(run, main) {
  const dir = (await out(run, "git", ARGV.commonDir(main)))?.trim();
  if (!dir) return null;
  const abs = dir.startsWith("/") ? dir : `${main.replace(/\/$/, "")}/${dir}`;
  const t = Number((await out(run, "stat", ["-f", "%m", `${abs}/FETCH_HEAD`]))?.trim());
  return Number.isFinite(t) && t > 0 ? t * 1000 : null;
}

/**
 * One full read: the base, the worktrees, the branches whose issue number is in `numbers`, their ahead/behind
 * and, for checked-out ones, the uncommitted state. Null when the repo can't be read at all; a branch whose own
 * call fails is left out.
 */
export async function readLocal(run, main, base, numbers, { now }) {
  try {
    const want = numbers instanceof Set ? numbers : new Set(numbers ?? []);
    const resolved = (await out(run, "git", ARGV.base(main, base)))?.trim() || base;
    const wtText = await out(run, "git", ARGV.worktrees(main));
    if (wtText == null) return null;
    const refsText = await out(run, "git", ARGV.refs(main));
    if (refsText == null) return null;
    const pathOf = new Map();
    for (const w of parseWorktrees(wtText)) if (w.branch && !pathOf.has(w.branch)) pathOf.set(w.branch, w.path);
    const byIssue = {};
    for (const ref of parseRefs(refsText)) {
      const n = branchIssue(ref.name);
      if (n == null || !want.has(n)) continue;
      const ab = parseAheadBehind(await out(run, "git", ARGV.count(main, resolved, ref.name)));
      if (!ab) continue;
      const path = pathOf.get(ref.name) ?? null;
      let tree = null;
      if (path) {
        const st = await out(run, "git", ARGV.status(path));
        const ns = st == null ? null : await out(run, "git", ARGV.numstat(path));
        if (st == null || ns == null) continue;
        tree = { ...parseStatus(st), ...parseNumstat(ns) };
      }
      (byIssue[n] ??= []).push({ name: ref.name, path, committedAt: ref.committedAt, ahead: ab.ahead, behind: ab.behind, tree });
    }
    return { at: now, base: resolved, fetchedAt: await fetchedAt(run, main), fetchFailed: false, byIssue };
  } catch { return null; }
}

/** Fetches the base's remote branch with a 20 s timeout; never throws. */
export async function fetchBase(run, main, base) {
  const argv = fetchArgv(main, base);
  if (!argv) return { ok: false };
  try {
    const r = await run(argv.command, argv.args, { timeout: FETCH_TIMEOUT_MS });
    return { ok: !!r && r.code === 0 };
  } catch { return { ok: false }; }
}
