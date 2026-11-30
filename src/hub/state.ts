// Pure rules for the hub's state: when it sleeps, what a fetch leaves it in, the points it spent, which Project it uses.
// No I/O and no clock: callers pass `now` (epoch ms) and local-time helpers.
import type { AccountReading, ErrorCause, FetchLogEntry, HubStateName, PointsSummary, ProjectRef } from "../shared/types.ts";

export type { AccountReading, ErrorCause, FetchLogEntry, HubStateName, PointsSummary, ProjectRef };

const MIN = 60_000;
/** While Herdr is closed a hub sleeps this long after the last `hgs` command. Fixed. */
export const CLOSED_SLEEP_MIN = 10;
export const DEFAULT_SLEEP_AFTER_MIN = 30;
/** How long every fetch's points are kept (store meta `fetchLog`). */
export const FETCH_LOG_MS = 48 * 60 * MIN;
/** How many recent fetches `avgPerFetch` averages. */
export const AVG_FETCHES = 12;
/** Linked Projects are re-read at most this often while no Project is chosen. */
export const LINKED_REREAD_MS = 60 * MIN;

export interface SleepInput { lastActionAt: number; lastCliAt: number | null; herdrOpen: boolean; sleepAfterMin: number }

/** When the sleep rule fires if nothing happens (epoch ms), or null when it never does. */
export function sleepsAt(i: SleepInput): number | null {
  if (i.herdrOpen) return i.sleepAfterMin > 0 ? i.lastActionAt + i.sleepAfterMin * MIN : null;
  return (i.lastCliAt ?? i.lastActionAt) + CLOSED_SLEEP_MIN * MIN;
}

/** Herdr open: `sleepAfterMin` (0 = never) since the last action. Herdr closed: 10 minutes since the last `hgs` command. */
export function sleepDue(i: SleepInput & { now: number }): boolean {
  const at = sleepsAt(i);
  return at !== null && i.now >= at;
}

export type FetchOutcome =
  | { kind: "ok" }
  | { kind: "budget"; resetAt: string | null }
  | { kind: "error"; error: { cause: ErrorCause; message: string } };

/** The state a finished fetch leaves the hub in. */
export function stateAfterFetch(o: FetchOutcome): { state: HubStateName; error: { cause: ErrorCause; message: string } | null; pausedUntil: string | null } {
  if (o.kind === "ok") return { state: "live", error: null, pausedUntil: null };
  if (o.kind === "budget") return { state: "paused", error: null, pausedUntil: o.resetAt };
  return { state: "error", error: o.error, pausedUntil: null };
}

/** Local-time helpers, injectable so tests don't depend on the machine's zone. */
export interface LocalTime { midnight(now: number): number; hour(t: number): number }
export const systemLocal: LocalTime = {
  midnight: (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); },
  hour: (t) => new Date(t).getHours(),
};
export const utcLocal: LocalTime = {
  midnight: (now) => { const d = new Date(now); d.setUTCHours(0, 0, 0, 0); return d.getTime(); },
  hour: (t) => new Date(t).getUTCHours(),
};

/** The log without entries older than 48 hours. */
export function pruneFetchLog(log: FetchLogEntry[], now: number): FetchLogEntry[] {
  return log.filter((e) => Date.parse(e.at) > now - FETCH_LOG_MS);
}

/**
 * thisHour since `account.resetAt − 60 min` (0 with no reading, or once that window has reset: GitHub's hour is over);
 * today and byHour in local time; avg of the last 12.
 */
export function pointsSummary(o: { fetchLog: FetchLogEntry[]; account: AccountReading | null; now: number; local?: LocalTime }): PointsSummary {
  const local = o.local ?? systemLocal;
  const hourStart = o.account && o.now < Date.parse(o.account.resetAt) ? Date.parse(o.account.resetAt) - 60 * MIN : null;
  const midnight = local.midnight(o.now);
  const byHour: number[] = Array(24).fill(0);
  let thisHour = 0, today = 0;
  for (const e of o.fetchLog) {
    const t = Date.parse(e.at);
    if (hourStart !== null && t >= hourStart) thisHour += e.points;
    if (t >= midnight && t <= o.now) { today += e.points; byHour[local.hour(t)]! += e.points; }
  }
  const last = [...o.fetchLog].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-AVG_FETCHES);
  const avgPerFetch = last.length ? last.reduce((s, e) => s + e.points, 0) / last.length : null;
  return { thisHour, today, byHour, avgPerFetch };
}

/** The Project the hub reads: the chosen one; "none" → none; not chosen → the only linked one, else none. */
export function effectiveProject(chosen: ProjectRef | "none" | null, linked: ProjectRef[] | null): ProjectRef | null {
  if (chosen === "none") return null;
  if (chosen) {
    // The migrated entry knows only the id: fill number and title from the linked Projects.
    const l = linked?.find((p) => p.id === chosen.id);
    return l ? { id: chosen.id, number: chosen.number ?? l.number, title: chosen.title ?? l.title } : chosen;
  }
  if (!linked || linked.length !== 1) return null;
  const { id, number, title } = linked[0]!;
  return { id, number, title };
}
