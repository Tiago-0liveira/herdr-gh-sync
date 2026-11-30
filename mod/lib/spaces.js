// Herdr Spaces → GitHub repos (spec 2026-11-30 §5; pane-design v4 "Repos, Spaces and states"). Pure: the pane execs
// `git -C <folder> remote get-url origin` once per new folder (this Mac only) and passes what it read as `remotes`.
import { repoFromRemote } from "./runs.js";
import { entryOf } from "./registry.js";

const low = (r) => String(r ?? "").toLowerCase();

/** A Space's folder; an empty one is the machine's home. */
export const spaceFolder = (sp, home = "") => sp.folder || home;

/**
 * remotes: { [folder]: origin URL | null } (null: no remote or not a git folder; missing: not read yet).
 * → per Space { spaceId, name, kind: "repo" | "notRepo" | "otherMachine" | "pending", repo?, folder, machine, active }.
 * "pending" (an addition to the contract) while its folder's remote isn't read yet.
 */
export function spaceRepos(spaces, remotes, { home = "" } = {}) {
  return (spaces ?? []).map((sp) => {
    const folder = spaceFolder(sp, home);
    const base = { spaceId: sp.id, name: sp.name, folder, machine: sp.machine ?? null, active: !!sp.active };
    if (sp.machine != null) return { ...base, kind: "otherMachine" };
    if (!(folder in (remotes ?? {}))) return { ...base, kind: "pending" };
    const repo = repoFromRemote(remotes[folder]);
    return repo ? { spaceId: sp.id, name: sp.name, kind: "repo", repo, folder, machine: null, active: base.active } : { ...base, kind: "notRepo" };
  });
}

/** Folders on this Mac whose remote isn't read yet, each once. */
export function foldersToRead(spaces, remotes, { home = "" } = {}) {
  const out = [];
  for (const sp of spaces ?? []) {
    if (sp.machine != null) continue;
    const f = spaceFolder(sp, home);
    if (!(f in (remotes ?? {})) && !out.includes(f)) out.push(f);
  }
  return out;
}

/** Rows grouped by repo (case-insensitive; the first spelling wins), in order: [{ repo, spaces, folders }]. */
export function reposOf(rows) {
  const by = new Map();
  for (const r of rows ?? []) {
    if (r.kind !== "repo") continue;
    const k = low(r.repo);
    if (!by.has(k)) by.set(k, { repo: r.repo, spaces: [], folders: [] });
    const g = by.get(k);
    g.spaces.push({ spaceId: r.spaceId, name: r.name, active: r.active });
    if (!g.folders.includes(r.folder)) g.folders.push(r.folder);
  }
  return [...by.values()];
}

export const shownRow = (rows) => (rows ?? []).find((r) => r.active) ?? null;

/** What, of spaces(), the hub plan depends on: ids, folders, machines and the shown one (not tabs or status). */
export function spacesKey(spaces) {
  return (spaces ?? []).map((s) => `${s.id}\u0001${s.folder}\u0001${s.machine ?? ""}\u0001${s.active ? 1 : 0}`).join("\u0002");
}

/**
 * Which hubs to start and stop. open: repos with ≥ 1 Space open now; prevOpen: at the last plan (null on load: no stops);
 * answering: { [repo]: true } for hubs that answered; busy: repos with an hgs command in flight (never a second one).
 * Start: on repos with a Space open whose hub doesn't answer. Stop: on repos whose last Space closed.
 * keep: repos whose stop waits for a command in flight; the caller adds them to the next prevOpen (and plans again
 * when the command ends), so the stop isn't lost.
 */
export function hubPlan({ open, prevOpen = null, registry, answering = {}, busy = new Set() }) {
  const isBusy = (r) => [...busy].some((b) => low(b) === low(r));
  const ans = (r) => Object.entries(answering).some(([k, v]) => v && low(k) === low(r));
  const start = [], stop = [], keep = [];
  for (const r of open) {
    const e = entryOf(registry, r);
    if (!e || e[1].answer !== "on" || ans(e[0]) || isBusy(e[0]) || start.includes(e[0])) continue;
    start.push(e[0]);
  }
  const nowOpen = new Set(open.map(low));
  for (const r of prevOpen ?? []) {
    if (nowOpen.has(low(r))) continue;
    const e = entryOf(registry, r);
    if (!e || e[1].answer !== "on" || stop.includes(e[0])) continue;
    if (isBusy(e[0])) { if (!keep.includes(e[0])) keep.push(e[0]); continue; } // still "open" for the next plan
    stop.push(e[0]);
  }
  return { start, stop, keep };
}

/** The first Space of a repo, the shown one first; null if none. */
export function spaceOfRepo(rows, repo) {
  const mine = (rows ?? []).filter((r) => r.kind === "repo" && low(r.repo) === low(repo));
  return (mine.find((r) => r.active) ?? mine[0])?.spaceId ?? null;
}

/** The folders `hgs repos scan` gets: every Space on this Mac, once each. */
export function scanFolders(rows) {
  const out = [];
  for (const r of rows ?? []) if (r.kind !== "otherMachine" && !out.includes(r.folder)) out.push(r.folder);
  return out;
}

// Toast actions: Herdr drops an action's args, so the target travels in the command name (as nav.js openAction does).

/** The New repo toast: show the panel on that repo's prompt. */
export const promptAction = (repo) => ({ name: `herdr-gh-sync.prompt:${repo}` });
/** A question in another repo: switch to a Space of that repo and open the issue. */
export const askAction = (repo, issue) => ({ name: `herdr-gh-sync.ask:${repo}#${issue}` });

/** nextCommand()'s text → { kind: "prompt", repo } | { kind: "ask", repo, issue } | null. */
export function parseHubCommand(cmd) {
  const s = String(cmd ?? "");
  let m = /^prompt:([^/\s#]+\/[^/\s#]+)$/.exec(s);
  if (m) return { kind: "prompt", repo: m[1] };
  m = /^ask:([^/\s#]+\/[^/\s#]+)#(\S+)$/.exec(s);
  if (m) return { kind: "ask", repo: m[1], issue: m[2] };
  return null;
}

// Needs you in another repo (pane-design v4): the pane keeps a light listener on every other running hub.

/** A listing → { [issue id]: flag time } of the flagged issues. */
export function needsMap(issues) {
  const out = {};
  for (const i of issues ?? []) if (i?.needsYou?.at) out[i.id] = i.needsYou.at;
  return out;
}

/** One event on a light listener → { map, asked: the issue when a new (or newer) question came, else null }. */
export function applyNeedsEvent(map, ev) {
  if (ev?.type !== "needs_you" || !ev.data?.issue) return { map, asked: null };
  const i = ev.data.issue, prev = map[i.id] ?? null;
  if (!i.needsYou?.at || i.gone) {
    if (prev == null) return { map, asked: null };
    const next = { ...map };
    delete next[i.id];
    return { map: next, asked: null };
  }
  if (prev === i.needsYou.at) return { map, asked: null };
  return { map: { ...map, [i.id]: i.needsYou.at }, asked: i };
}

/** The toast for a question in another repo; its click switches to a Space of that repo and opens the issue. */
export function questionToast(repo, issue) {
  const flag = issue.needsYou ?? {};
  const t0 = Date.parse(flag.at ?? "") || 0;
  const qs = (issue.comments ?? []).filter((c) => c.local && c.kind === "question" && !c.deleted && (Date.parse(c.createdAt) || 0) >= t0);
  const first = String(qs.at(-1)?.body ?? "").split("\n").find((l) => l.trim())?.trim();
  return {
    title: `${flag.by ?? "An agent"} asks in ${repo}`,
    body: first || `#${issue.number ?? issue.id} ${issue.fields?.title ?? ""}`.trim(),
    level: "warning",
    action: askAction(repo, issue.id),
  };
}

/** counts: { [repo]: open questions } from the light listeners → [{ repo, count, space }] for every repo but the shown one. */
export function elsewhere(counts, shownRepo, rows) {
  const out = [];
  for (const [repo, count] of Object.entries(counts ?? {})) {
    if (!count || low(repo) === low(shownRepo)) continue;
    const sp = (rows ?? []).find((r) => r.kind === "repo" && low(r.repo) === low(repo));
    out.push({ repo, count, space: sp?.name ?? null });
  }
  return out;
}
