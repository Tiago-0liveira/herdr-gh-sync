// Pure rules for agent runs: progress bar, Needs you, review chips, Start, shared runs.
// Imports nothing but format.js. The three defaults below mirror src/shared/agent-runs.ts
// byte for byte; test/mod/contract.test.js keeps them equal.
import { issueId } from "./format.js";

export const RUNS_KEY = "herdr-gh-sync.runs";
export const STARTING_MS = 120000;

export const DEFAULT_CLAIM_NAME = "lead-{n}";
/** The agent Start runs when none is configured: Claude Code (mirrors src/shared/agent-runs.ts). */
export const DEFAULT_PROGRAM = "claude";
export const DEFAULT_ARGV = ["claude"];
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
const DEFAULT_BASE = "origin/HEAD";

export function segments(index, total, tone) {
  return Array.from({ length: total }, (_, i) => (i < index ? tone : ""));
}

export function runView(issue, agent, owner) {
  const claim = issue.claim ?? null;
  const p = issue.progress ?? null;
  if (!claim && !p) return null;
  const mine = !!claim && claim.owner === owner;
  const live = !!agent;
  const blocked = mine && agent?.status === "blocked";
  const tone = blocked ? "blk" : live ? "on" : "dim";
  const index = p?.index ?? 0;
  const total = p?.total ?? 0;
  const label = p?.label ?? "";
  const round = p?.round ?? 1;
  const base = p ? `${index}/${total} ${label}` : "claimed";
  const text = round > 1 ? `${base} · round ${round}` : base;
  const tooltip = `${issueId(issue)} ${issue.fields?.title ?? ""} · ${base}${live ? "" : " · no live agent here"}`;
  const stopped = p && !claim ? `Stopped at ${index}/${total} ${label} · no live agent` : null;
  return { text, label, index, total, round, segs: segments(index, total, tone), live, blocked, mine, tooltip, stopped };
}

export function blockedIds(issues, agentFor, owner) {
  const out = new Set();
  for (const issue of issues) {
    if (issue.claim?.owner === owner && agentFor(issue)?.status === "blocked") out.add(issue.id);
  }
  return out;
}

export function needsYouFirst(sections, blocked, mode) {
  if (!blocked || blocked.size === 0) return sections;
  if (mode === "top") {
    return sections.map((s) => {
      const first = s.issues.filter((i) => blocked.has(i.id));
      if (!first.length) return s;
      return { ...s, issues: [...first, ...s.issues.filter((i) => !blocked.has(i.id))] };
    });
  }
  const hit = [];
  const rest = sections.map((s) => {
    const mine = s.issues.filter((i) => blocked.has(i.id));
    if (!mine.length) return s;
    hit.push(...mine);
    const issues = s.issues.filter((i) => !blocked.has(i.id));
    return { ...s, issues, count: issues.length };
  });
  return [{ status: "Needs you", color: "RED", needsYou: true, count: hit.length, issues: hit }, ...rest];
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function reviewChips(issue, terms) {
  const re = new RegExp(`^review-([a-z0-9]+)-${escapeRe(String(issue.id).toLowerCase())}(?:-r(\\d+))?$`);
  const best = new Map();
  for (const t of terms ?? []) {
    const m = re.exec(t.name ?? "");
    if (!m) continue;
    const round = m[2] ? Number(m[2]) : 1;
    const cur = best.get(m[1]);
    if (!cur || round > cur.round) best.set(m[1], { t, round });
  }
  return [...best].map(([reviewer, { t, round }]) => {
    const live = t.state === "live";
    const code = t.exitCode;
    const state = live ? "reviewing" : code === 0 ? "done" : code == null ? "finished" : "failed";
    const text = state === "reviewing" ? "● reviewing" : state === "done" ? "✓ done" : state === "failed" ? `✕ failed (exit ${code})` : "finished";
    return { reviewer: cap(reviewer), name: t.name, round, state, text, address: t.address, live };
  });
}

/** What a click on a review chip does: peek a live reviewer (terminal.peek), read a finished one's output (hc read). */
export function chipAction(chip) {
  if (!chip || typeof chip.address !== "string" || !chip.address) return null;
  return { kind: chip.live ? "peek" : "read", address: chip.address };
}

/** The last `max` lines of a reviewer's output for the read-only popup. */
export function outputTail(text, max) {
  const t = String(text ?? "").replace(/\s+$/, "");
  if (!t) return "(no output)";
  const lines = t.split("\n");
  return lines.length <= max ? t : `… ${lines.length - max} earlier lines not shown\n${lines.slice(-max).join("\n")}`;
}

export function canStart(issue) {
  return issue.fields?.Status === "Ready" && !issue.claim && issue.fields?.state !== "CLOSED";
}

export function parseLaunch(cfg) {
  const l = cfg?.launch ?? {};
  const set = Array.isArray(l.argv) ? l.argv.filter((a) => typeof a === "string") : [];
  const argv = set.length ? set : DEFAULT_ARGV;
  return {
    program: typeof l.program === "string" && l.program ? l.program : set.length ? set[0] : DEFAULT_PROGRAM,
    argv,
    name: typeof l.name === "string" && l.name ? l.name : DEFAULT_CLAIM_NAME,
    prompt: typeof l.prompt === "string" && l.prompt ? l.prompt : DEFAULT_START_PROMPT,
    base: typeof l.base === "string" && l.base ? l.base : DEFAULT_BASE,
    reviewPrompt: typeof cfg?.reviewPrompt === "string" && cfg.reviewPrompt ? cfg.reviewPrompt : DEFAULT_REVIEW_PROMPT,
  };
}

export function startSubtitle(launch, issue) {
  const name = launch.name.replace(/\{n\}/g, String(issue.id).toLowerCase());
  return `${launch.program} · ${name} · new tab, this Space`;
}

export function launchArgs(issue, cwd, space = null) {
  return ["launch", String(issue.number ?? issue.id), "--focus", "--cwd", cwd, ...(space ? ["--space", space] : [])];
}

export function startingText(startedAt, now) {
  return now - startedAt < STARTING_MS ? "starting…" : null;
}

export function runsShared(entries, owner) {
  const out = {};
  const rows = entries.filter((e) => e.agent?.address && e.issue.claim?.owner === owner);
  rows.sort((a, b) => (a.agent.address < b.agent.address ? -1 : a.agent.address > b.agent.address ? 1 : 0));
  for (const { issue, agent } of rows) {
    const p = issue.progress;
    out[agent.address] = {
      issue: issueId(issue),
      title: issue.fields?.title ?? "",
      label: p?.label ?? "",
      index: p?.index ?? 0,
      total: p?.total ?? 0,
      round: p?.round ?? 1,
      blocked: agent.status === "blocked",
    };
  }
  return out;
}

export function reviewsPending(issues) {
  return issues.some((i) => i.claim && i.fields?.Status === "In review");
}

export function needsYouCount(hubIds, blocked) {
  return new Set([...(hubIds ?? []), ...(blocked ?? [])]).size;
}

// ------------------------------------------------------------------ reviewer terminals (hc ls / hc get), settings saves

const isReview = (t) => String(t?.name ?? "").startsWith("review-");

/** Rows for reviewChips from `hc ls --all --json` (an array, or { terminals }) plus cached exit codes by address. */
export function reviewRows(ls, exitCodes) {
  const list = Array.isArray(ls) ? ls : Array.isArray(ls?.terminals) ? ls.terminals : [];
  return list.filter((t) => t && typeof t.address === "string" && isReview(t))
    .map((t) => ({ address: t.address, name: t.name, state: t.state === "live" ? "live" : "finished", exitCode: exitCodes?.get(t.address) ?? null }));
}

/** Finished reviewers whose exit code hasn't been read yet (one `hc get` each, once). */
export function exitCodesToRead(rows, exitCodes) {
  return rows.filter((r) => r.state === "finished" && isReview(r) && !exitCodes.has(r.address)).map((r) => r.address);
}

/** `hc get <address>` JSON → exit code, or null. */
export function exitCodeOf(text) {
  try {
    const j = JSON.parse(text);
    const c = j?.exit_code ?? j?.terminal?.exit_code;
    return typeof c === "number" ? c : null;
  } catch { return null; }
}

/** The `hgs` argument lists that save one Start setting; value null resets to the default (unset). */
export function settingsSaves(key, value) {
  if (key === "agent") return [["config", "set", "launch.program", value.key], ["config", "set", "launch.argv", JSON.stringify(value.run)]];
  const path = { name: "launch.name", prompt: "launch.prompt", reviewPrompt: "reviewPrompt" }[key];
  if (!path) return [];
  return [value == null ? ["config", "unset", path] : ["config", "set", path, String(value)]];
}

export const RUNS_FRESH_MS = 90_000;
export const RUNS_HEARTBEAT_MS = 30_000;

/** The value of the shared runs key: the map plus the ISO time it was published. */
export function runsValue(map, nowIso) {
  return { at: nowIso, runs: map };
}

/** The runs map of a shared value, or {} when it is missing, has no time, or is older than 90 s (no pane is running).
 *  Mirrored by mod-agents/lib/progress.js; test/mod-agents keeps the two equal. */
export function freshRuns(value, now) {
  const at = typeof value?.at === "string" ? Date.parse(value.at) : NaN;
  if (!Number.isFinite(at) || now - at >= RUNS_FRESH_MS || !value.runs || typeof value.runs !== "object") return {};
  return value.runs;
}

/** Publish when the runs changed, or on the 30 s heartbeat while there are runs. */
export function publishNeeded(prev, map, now) {
  const prevRuns = prev && typeof prev.runs === "object" && prev.runs ? prev.runs : null;
  if (!prevRuns) return Object.keys(map).length > 0 || (prev != null && Object.keys(prev).length > 0);
  if (JSON.stringify(prevRuns) !== JSON.stringify(map)) return true;
  if (Object.keys(map).length === 0) return false;
  const at = Date.parse(prev.at);
  return !Number.isFinite(at) || now - at >= RUNS_HEARTBEAT_MS;
}

/** Issue ids (no "#") of the blocked runs in the shared runs value (ignored when stale). */
export function blockedFromShared(value, now) {
  return Object.values(freshRuns(value, now)).filter((r) => r?.blocked).map((r) => String(r.issue).replace(/^#/, ""));
}

/** Reviewer rows for the chips: the last `hc ls` snapshot only while reviews are pending (polling runs), else the live terminals. */
export function reviewTerms(polled, pending, live) {
  return pending && polled ? polled : live;
}

/** Start is allowed for a startable issue that isn't already starting (a second hgs launch would open a second agent). */
export function startAllowed(issue, startingAt, now) {
  return canStart(issue) && (startingAt == null || startingText(startingAt, now) == null);
}

/** Folders to try for Start, as [{ folder, space }]: the focused Space first (the focused pane's folder, its terminal
 *  panes, the Space's own folder), then every other Space the same way; each folder once. */
export function startCandidates(foc, panes, spaces) {
  const out = [], seen = new Set();
  const add = (folder, space) => { if (folder && !seen.has(folder)) { seen.add(folder); out.push({ folder, space }); } };
  const list = spaces ?? [];
  const order = foc ? [...list.filter((sp) => sp.id === foc.space), ...list.filter((sp) => sp.id !== foc.space)] : list;
  for (const sp of order) {
    if (foc && sp.id === foc.space) add(foc.cwd, sp.id);
    const tabs = new Set((sp.tabs ?? []).map((t) => t.id));
    const here = (panes ?? []).filter((p) => p.terminal && p.cwd && tabs.has(p.tab));
    for (const p of [...here.filter((p) => p.focused), ...here.filter((p) => !p.focused)]) add(p.cwd, sp.id);
    add(sp.folder, sp.id);
  }
  return out;
}

/** "owner/name" from a GitHub remote URL, or null (mirrors src/shared/agent-runs.ts repoFromRemote). */
export function repoFromRemote(url) {
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(String(url ?? "").trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** True when a git remote URL points at the hub's repo ("owner/name"), whatever the URL form or case. */
export function isCheckoutOf(url, repo) {
  const found = repoFromRemote(url);
  return !!found && !!repo && found.toLowerCase() === String(repo).toLowerCase();
}
