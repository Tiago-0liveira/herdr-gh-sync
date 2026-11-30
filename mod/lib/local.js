// Pure rules for the Table's Local column: which branch belongs to an issue, git output parsing,
// the cell, its tooltip, the sort value, the fetch schedule and the shared snapshot (spec 2026-11-23 §1).
// No I/O: mod/lib/local-read.js runs git through an injected `run`.
import { ago } from "./format.js";

export const READ_MS = 15000;
export const FETCH_MS = 300000;
export const FETCH_TIMEOUT_MS = 20000;
export const LOCAL_FRESH_MS = 90000;
export const LOCAL_KEY = "herdr-gh-sync.local";
/** v4: one snapshot per repo (copies can follow different repos): herdr-gh-sync.local/<owner/name>. */
export const localKey = (repo) => (repo ? `${LOCAL_KEY}/${repo}` : LOCAL_KEY);

const lines = (text) => String(text ?? "").split("\n").filter((l) => l.length > 0);
const num = (s) => { const n = Number(s); return Number.isFinite(n) ? n : 0; };

/** The issue number a branch belongs to: the short name starts with the number, then a non-digit or the end. */
export function branchIssue(name) {
  const m = /^(\d+)(?!\d)/.exec(String(name ?? ""));
  return m ? Number(m[1]) : null;
}

/** `git worktree list --porcelain` → [{ path, branch }]; a detached or bare entry has branch null. */
export function parseWorktrees(text) {
  const out = [];
  let cur = null;
  for (const l of String(text ?? "").split("\n")) {
    if (l.startsWith("worktree ")) { cur = { path: l.slice(9), branch: null }; out.push(cur); }
    else if (cur && l.startsWith("branch ")) { const ref = l.slice(7); cur.branch = ref.startsWith("refs/heads/") ? ref.slice(11) : ref; }
    else if (cur && (l === "prunable" || l.startsWith("prunable "))) cur.prunable = true; // its folder is gone
  }
  return out;
}

/** `for-each-ref --format=%(refname:short)%09%(committerdate:unix)` → [{ name, committedAt (ms) }]. */
export function parseRefs(text) {
  const out = [];
  for (const l of lines(text)) {
    const tab = l.lastIndexOf("\t");
    if (tab <= 0) continue;
    const t = Number(l.slice(tab + 1));
    if (!Number.isFinite(t)) continue;
    out.push({ name: l.slice(0, tab), committedAt: t * 1000 });
  }
  return out;
}

/** `rev-list --left-right --count base...branch` → { behind, ahead }, or null. */
export function parseAheadBehind(text) {
  const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(String(text ?? ""));
  return m ? { behind: Number(m[1]), ahead: Number(m[2]) } : null;
}

/** `status --porcelain=v1` → { files, untracked, modified }. Ignored entries (!!) don't count; a rename is one file. */
export function parseStatus(text) {
  let files = 0, untracked = 0;
  for (const l of lines(text)) {
    if (l.startsWith("!!")) continue;
    files++;
    if (l.startsWith("??")) untracked++;
  }
  return { files, untracked, modified: files - untracked };
}

/** `diff --numstat HEAD` → { added, removed }; a binary file ("-") counts 0. */
export function parseNumstat(text) {
  let added = 0, removed = 0;
  for (const l of lines(text)) {
    const [a, r] = l.split("\t");
    added += a === "-" ? 0 : num(a);
    removed += r === "-" ? 0 : num(r);
  }
  return { added, removed };
}

const dirty = (b) => (b?.tree?.files ?? 0) > 0;
const order = (a, b) => (dirty(b) - dirty(a)) || ((b.committedAt ?? 0) - (a.committedAt ?? 0));

/** The branch that speaks for an issue: one with uncommitted changes first, then the newest commit. */
export function pickBranch(branches) {
  const list = [...(branches ?? [])].filter(Boolean).sort(order);
  return list.length ? { branch: list[0], more: list.length - 1 } : null;
}

/** An issue's local state from a snapshot, or null (no snapshot, no number, no branch). */
export function localFor(issue, snapshot) {
  if (!snapshot || issue?.number == null) return null;
  const branches = snapshot.byIssue?.[issue.number];
  const pick = pickBranch(branches);
  if (!pick) return null;
  const b = pick.branch, t = b.tree;
  const kind = !b.path || !t ? "branch" : t.files > 0 ? "dirty" : "clean";
  return {
    kind,
    files: t?.files ?? 0, untracked: t?.untracked ?? 0, modified: t?.modified ?? 0, added: t?.added ?? 0, removed: t?.removed ?? 0,
    ahead: b.ahead ?? 0, behind: b.behind ?? 0, more: pick.more,
    branch: b.name, path: b.path ?? null,
    branches: [...branches].filter(Boolean).sort(order).map((x) => x.name),
  };
}

/** 999 → "999", 1000 → "1k", 1204 → "1.2k", 12345 → "12.3k". */
export function shortCount(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) < 1000) return String(v);
  return `${(v / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

const count = (n) => ({ text: shortCount(n), zero: !n });

/** What the Local cell draws, mode "full" | "compact"; null draws an empty cell. */
export function localCell(local, mode) {
  if (!local) return null;
  const full = mode !== "compact";
  const isDirty = local.kind === "dirty";
  const files = !isDirty ? null : full ? `${shortCount(local.files)} ${local.files === 1 ? "file" : "files"}` : shortCount(local.files);
  const lineCounts = full && isDirty && local.modified > 0;
  return {
    kind: local.kind,
    dot: isDirty,
    files,
    added: lineCounts ? `+${shortCount(local.added)}` : null,
    removed: lineCounts ? `−${shortCount(local.removed)}` : null,
    word: !full ? null : local.kind === "clean" ? "clean" : local.kind === "branch" ? "not checked out" : null,
    ahead: count(local.ahead),
    behind: count(local.behind),
    more: local.more > 0 ? `+${local.more}` : null,
  };
}

/** "10-x · /r/wt/10-x · 2 modified · 1 untracked · 1 ahead of origin/main, 0 behind · fetched 2 min ago". */
export function localTooltip(local, snapshot, now) {
  if (!local) return "";
  const parts = [local.branch, local.path ?? "not checked out"];
  if (local.kind === "dirty") {
    if (local.modified) parts.push(`${local.modified} modified`);
    if (local.untracked) parts.push(`${local.untracked} untracked`);
  }
  parts.push(`${local.ahead} ahead of ${snapshot?.base ?? "the base"}, ${local.behind} behind`);
  const others = (local.branches ?? []).filter((n) => n !== local.branch);
  if (others.length) parts.push(`also ${others.join(", ")}`);
  if (snapshot?.fetchFailed) parts.push(`couldn't fetch · last fetched ${ago(snapshot.fetchedAt, now)}`);
  else if (snapshot?.fetchedAt != null) parts.push(`fetched ${ago(snapshot.fetchedAt, now)}`);
  return parts.join(" · ");
}

/** The Development section's counts line: "3 files changed +42 −7 · 1 ahead, 0 behind main". */
export function localLine(local, base) {
  if (!local) return "";
  const b = String(base ?? "the base").replace(/^[^/]+\//, "");
  const head = local.kind === "branch" ? "Not checked out"
    : local.kind === "clean" ? "No uncommitted changes"
    : `${shortCount(local.files)} ${local.files === 1 ? "file" : "files"} changed${local.modified > 0 ? ` +${shortCount(local.added)} −${shortCount(local.removed)}` : ""}`;
  return `${head} · ${local.ahead} ahead, ${local.behind} behind ${b}`;
}

/** Sort value for "Most changes first": files changed, then commits ahead; no branch is null (last). */
export function localSortValue(local) {
  return local ? local.files * 100000 + local.ahead : null;
}

const old = (t, now) => t == null || now - t >= FETCH_MS;

/** Only a base that resolved and is a remote-tracking ref (refs/remotes/<base>) is ever fetched. */
export function canFetch(snapshot) {
  return !!snapshot && !snapshot.noBase && !!snapshot.remoteBase && !!fetchArgv(snapshot.main ?? "/", snapshot.base);
}

/** The Local header's tooltip when the base branch can't be found, else null. */
export function baseTip(snapshot) {
  return snapshot?.noBase ? `Can't find the base branch (${snapshot.base}). Set launch.base in Settings › Start.` : null;
}

/** The checkout's folders (the main worktree and every live linked one), from the shared value whatever its age:
 *  paths don't go stale the way counts do. issueAgents matches "other" agents' folders against them. */
export function localRoots(value) {
  const r = value?.snapshot?.roots;
  return Array.isArray(r) ? r.filter((x) => typeof x === "string" && x) : [];
}

/** A fetch is due when the switch is on, none is running, and both the last fetch and the last try are 5 min old. */
export function fetchDue({ now, fetchedAt, lastTryAt, running, enabled }) {
  return !!enabled && !running && old(fetchedAt, now) && old(lastTryAt, now);
}

/** The fetch of the base's remote branch, never prompting; null for a base that is not remote-tracking. `sshCommand` is
 *  the repo's core.sshCommand (null when unset): BatchMode is added to it through -c, not GIT_SSH_COMMAND, which would
 *  override it (and a user's own GIT_SSH_COMMAND). */
export function fetchArgv(main, base, sshCommand = null) {
  const b = String(base ?? "");
  const slash = b.indexOf("/");
  if (slash <= 0 || slash === b.length - 1) return null;
  const remote = b.slice(0, slash), branch = b.slice(slash + 1);
  return {
    command: "env",
    // No prompt of any kind: git's own, Git Credential Manager's, ssh's. No submodule fetches, no maintenance.
    args: ["GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never", "git", "-c", `core.sshCommand=${String(sshCommand ?? "").trim() || "ssh"} -o BatchMode=yes`, "-C", main, "fetch", "--quiet", "--no-tags", "--no-auto-maintenance", "--no-recurse-submodules", remote, branch],
  };
}

/** The shared-state value of a snapshot (every copy reads the one the reader published). */
export function localToShared(snapshot) {
  return snapshot ? { at: snapshot.at, snapshot } : null;
}

/** The snapshot in a shared value, or null when missing, malformed or older than LOCAL_FRESH_MS. */
export function localFromShared(value, now) {
  if (!value || typeof value !== "object") return null;
  const s = value.snapshot;
  if (!s || typeof s !== "object" || !s.byIssue || typeof s.byIssue !== "object") return null;
  if (!Number.isFinite(value.at) || now - value.at >= LOCAL_FRESH_MS) return null;
  return s;
}

// ---------------------------------------------------------------- scheduling across copies

/** A copy skips its read when another one published a snapshot this recently (reads are read-only and cheap). */
export const READ_SKIP_MS = READ_MS - 2000;
/** An unchanged snapshot is republished only this often, so readers can tell the key is alive. */
export const LOCAL_HEARTBEAT_MS = 45000;

const maxOf = (...xs) => { const v = xs.filter((x) => Number.isFinite(x)); return v.length ? Math.max(...v) : null; };

/**
 * The snapshot this copy publishes: its read, with the newest fetch-try time any copy has recorded (never an older
 * one) and the fetch outcome: mine.fetchFailed when this copy just fetched, else the shared failure, which clears once
 * FETCH_HEAD is from the last try's second or later (someone fetched since; stat gives whole seconds, tries are ms).
 */
export function localValue(snapshot, prev, mine = {}) {
  const p = prev?.snapshot ?? null;
  const fetchTryAt = maxOf(snapshot.fetchTryAt, p?.fetchTryAt, mine.tryAt);
  const failed = typeof mine.fetchFailed === "boolean" ? mine.fetchFailed
    : !!(p?.fetchFailed && fetchTryAt != null && !(snapshot.fetchedAt != null && snapshot.fetchedAt >= Math.floor(fetchTryAt / 1000) * 1000));
  return { ...snapshot, fetchTryAt, fetchFailed: failed };
}

/** Right before its fetch runs: does this copy still fetch? Not when another copy that passed localNext at the same
 *  moment published a later try (localValue keeps the newest, so that one sees its own and goes ahead). Needs no
 *  read-your-own-write: an older shared value means go. */
export function fetchStillMine(prev, tryAt) {
  const t = prev?.snapshot?.fetchTryAt;
  return !(Number.isFinite(t) && t > tryAt);
}

const body = (s) => { if (!s) return null; const { at, ...rest } = s; return JSON.stringify(rest); };

/** Publish when the content changed, or the shared copy is 45 s old (the runs heartbeat pattern). */
export function localPublishNeeded(prev, next, now) {
  const p = prev?.snapshot ?? null;
  if (!p || !Number.isFinite(prev.at)) return true;
  if (body(p) !== body(next)) return true;
  return now - prev.at >= LOCAL_HEARTBEAT_MS;
}

/**
 * The reader's next step. Without a snapshot: "read", or "skip" when a read is running in this copy or another copy
 * published under 13 s ago (force: Start just returned). With the snapshot just read: "fetch" (with the try time to
 * publish before fetching) when a fetch is due by the newest shared try time and nothing is fetching here; else
 * "publish" (with the value) when localPublishNeeded; else "skip".
 */
export function localNext({ now, prev, mine = {}, snapshot = null, enabled = false, canFetch = false, force = false }) {
  if (!snapshot) {
    if (mine.reading) return { kind: "skip" };
    const at = prev?.snapshot && Number.isFinite(prev.at) ? prev.at : null;
    if (!force && at != null && now - at < READ_SKIP_MS) return { kind: "skip" };
    return { kind: "read" };
  }
  const lastTryAt = maxOf(prev?.snapshot?.fetchTryAt, mine.tryAt, snapshot.fetchTryAt);
  if (canFetch && fetchDue({ now, fetchedAt: snapshot.fetchedAt, lastTryAt, running: !!mine.fetching, enabled })) return { kind: "fetch", tryAt: now };
  const value = localValue(snapshot, prev, mine);
  return localPublishNeeded(prev, value, now) ? { kind: "publish", value } : { kind: "skip" };
}

/** The checkout lookup's cache: only a found folder is kept (5 min), so a Space opened later is seen on the next read. */
export const CHECKOUT_MS = 300000;
export function checkoutCache(folder, now) { return folder ? { folder, at: now } : null; }
export function cachedCheckout(cache, now) { return cache && now - cache.at < CHECKOUT_MS ? cache.folder : null; }
/** The cache after a read of its folder: the main worktree in place of a linked one (which can be removed under it),
 *  and nothing when the read failed, so the next read looks for the checkout again instead of for up to 5 min. */
export function checkoutAfterRead(cache, snap) {
  if (!cache || !snap) return null;
  return typeof snap.main === "string" && snap.main ? { ...cache, folder: snap.main } : cache;
}
