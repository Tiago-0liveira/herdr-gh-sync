// The hub keeper's decisions (final review C1, I1, I2, I5, I6, I7). The keeper runs in the Issues button copy, the one
// copy Herdr always shows: it plans hub starts and stops, listens to every other running hub, sends the "still here",
// posts the toasts and takes their clicks. Pure: mod/keeper.js calls Herdr, hgs and the hubs.
import { entryOf } from "./registry.js";

const low = (r) => String(r ?? "").toLowerCase();
const STEPS = [30_000, 60_000, 120_000, 300_000];

/** The wait after the n-th failed start in a row: 30 s, 1 min, 2 min, then 5 min. */
export const startBackoff = (n) => STEPS[Math.min(Math.max(1, n), STEPS.length) - 1];

/** A start failed: { message, at, count, nextAt }. */
export function failedStart(prev, message, now) {
  const count = (prev?.count ?? 0) + 1;
  return { message, at: now, count, nextAt: now + startBackoff(count) };
}

export const startDue = (err, now) => !err || now >= err.nextAt;

/** The planned starts minus those still backing off. errors: { [repo]: failedStart() }. */
export function holdStarts(starts, errors, now) {
  return starts.filter((r) => {
    const k = Object.keys(errors ?? {}).find((x) => low(x) === low(r));
    return startDue(k ? errors[k] : null, now);
  });
}

/** A running hub whose GET /sync has no `state` runs pre-v4 code: restart it once (it would never sleep). */
export const oldHub = (sync) => !!sync && typeof sync === "object" && !("state" in sync);

const projectId = (sync) => (sync?.project && typeof sync.project === "object" ? sync.project.id ?? null : sync?.project ?? null);

/**
 * Should the pane read the snapshot (and /meta) again after this event? prevSync: its sync before the event.
 * Yes for the hub's "meta" event; for hub.state reaching live from starting, waking or error (a first import or a
 * fetch after an error has filled the store); and when the Project changed (its Status options are in /meta).
 */
export function resnapshotNeeded(prevSync, ev) {
  if (!ev) return false;
  if (ev.type === "meta") return true;
  if (ev.type !== "hub.state" && ev.type !== "cycle" && ev.type !== "sync.state") return false;
  const next = ev.data ?? {};
  if (ev.type === "hub.state" && next.state === "live" && ["starting", "waking", "error"].includes(prevSync?.state)) return true;
  if (prevSync && "project" in next && projectId(prevSync) !== projectId(next)) return true;
  return false;
}

/** Only one copy runs lifecycle work: the lease { owner, at } is free, mine, or stale (its holder stopped 30 s ago). */
export const leaseOk = (lease, me, now) => !lease || lease.owner === me || now - (lease.at ?? 0) > 30_000;

/** The shown Space's repo, its hub's state as the keeper knows it (HUBS_KEY.shown). */
export function shownHub(row, reg, sync, { busy, errors }) {
  const base = { repo: null, kind: row?.kind ?? null, space: row?.name ?? null, machine: row?.machine ?? null, state: null, error: null, stateSince: null };
  if (!row || row.kind === "pending") return base;
  if (row.kind !== "repo") return { ...base, state: row.kind };
  const found = entryOf(reg, row.repo);
  const repo = found?.[0] ?? row.repo, answer = found?.[1]?.answer ?? null;
  if (answer !== "on") return { ...base, repo, state: answer === "off" || answer === "never" ? answer : "new" };
  const errKey = Object.keys(errors ?? {}).find((x) => low(x) === low(repo));
  if (!sync && errKey) return { ...base, repo, state: "error", error: { cause: "start_failed", message: errors[errKey].message } };
  if (!sync) return { ...base, repo, state: "starting" };
  return { ...base, repo, state: sync.state ?? "live", error: sync.error ?? null, stateSince: sync.stateSince ?? null };
}

/** What the keeper shares (HUBS_KEY): small and only what changes with state, so it doesn't redraw every mod each minute. */
export function hubsValue({ shown, elsewhere, busy, errors, login, legacy }) {
  const s = shown ?? {};
  return {
    legacy: !!legacy, login: login ?? null,
    shown: { repo: s.repo ?? null, kind: s.kind ?? null, space: s.space ?? null, machine: s.machine ?? null, state: s.state ?? null, error: s.error ?? null, stateSince: s.stateSince ?? null },
    elsewhere: elsewhere ?? [],
    busy: [...(busy ?? [])],
    errors: Object.fromEntries(Object.entries(errors ?? {}).map(([r, e]) => [r, { message: e.message, nextAt: e.nextAt }])),
  };
}

/** Choose repos opens once: until the registry records it was shown (also after the upgrade's migration), when a
 *  GitHub Space is open on this Mac, and not twice in one session. */
export function chooseReposDue({ reg, rows, opened }) {
  if (opened || reg?.chooseReposShown) return false;
  return (rows ?? []).some((r) => r.kind === "repo");
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** "Add the scope" / "gh auth login": the terminal restarts the repo's hub when gh is done, so it reads the new token.
 *  The repo goes in as a positional parameter, never into the script text. */
export function fixArgv(argv, repo) {
  const a = argv ?? [];
  const auth = a[0] === "gh" && a[1] === "auth" && (a[2] === "refresh" || a[2] === "login");
  if (!auth || !repo || !REPO_RE.test(repo)) return a;
  return ["sh", "-c", `${a.join(" ")} && hgs hub restart "$1"`, "sh", repo];
}

/** A pane's request to the keeper (HUB_REQ_KEY { kind, repo, at, nonce }): start or restart, once per nonce, under 30 s old. */
export function requestOf(r, seenNonce, now) {
  if (!r?.nonce || r.nonce === seenNonce || !r.repo || !["start", "restart"].includes(r.kind)) return null;
  if (now - (r.at ?? 0) > 30_000) return null;
  return { kind: r.kind, repo: r.repo };
}

/** Folders that weren't a GitHub checkout: read again on the minute tick (a clone or `git remote add` later). */
export const notRepoFolders = (rows) => (rows ?? []).filter((r) => r.kind === "notRepo").map((r) => r.folder);
