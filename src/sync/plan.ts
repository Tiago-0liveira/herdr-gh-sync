// Pure rules for the read-only cycle: the searches, what to detail, who left, what expired, when Status changed.
import type { ListedIssue } from "../shared/types.ts";

export const ARCHIVE_DAYS = 30;
export const CLOSED_OVERLAP_MS = 600_000;
const DAY_MS = 86_400_000;

/** What the cycle knows about an issue it already holds. */
export interface HeldRef {
  id: string; nodeId: string; state: "OPEN" | "CLOSED"; closedAt: string | null;
  ghUpdatedAt: string | null; claimed: boolean; gone: boolean;
}

export function assignedQuery(repo: string, login: string, q: { state: "open" } | { state: "closed"; since: string }): string {
  const base = `repo:${repo} is:issue is:${q.state} assignee:${login}`;
  return q.state === "closed" ? `${base} closed:>=${q.since}` : base;
}

/** The closed search's lower bound: the last cycle minus the overlap, or ARCHIVE_DAYS back the first time. */
export function closedSince(lastCycleIso: string | null, now: Date): string {
  const ms = lastCycleIso === null ? now.getTime() - ARCHIVE_DAYS * DAY_MS : Date.parse(lastCycleIso) - CLOSED_OVERLAP_MS;
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

/** Node ids to read in full: new, moved since the last details read, or never detailed. */
export function detailsWanted(listed: ListedIssue[], held: Map<string, HeldRef>): string[] {
  const out = new Set<string>();
  for (const l of listed) {
    const h = held.get(l.nodeId);
    if (!h || h.ghUpdatedAt === null || h.ghUpdatedAt !== l.updatedAt) out.add(l.nodeId);
  }
  return [...out];
}

/** Hub ids of open issues that dropped out of both searches, unless claimed or already gone. */
export function leavers(held: HeldRef[], open: Set<string>, closed: Set<string>): string[] {
  return held.filter((h) => h.state === "OPEN" && !h.claimed && !h.gone && !open.has(h.nodeId) && !closed.has(h.nodeId)).map((h) => h.id);
}

/** Hub ids of unclaimed closed issues that closed more than `days` ago. */
export function expired(held: HeldRef[], now: Date, days = ARCHIVE_DAYS): string[] {
  const cutoff = now.getTime() - days * DAY_MS;
  return held.filter((h) => h.state === "CLOSED" && !h.claimed && h.closedAt !== null && Date.parse(h.closedAt) < cutoff).map((h) => h.id);
}

/** The new statusChangedAt, or null to keep the stored one. */
export function statusSince(o: { isNew: boolean; before: string | null; after: string | null;
  createdAt: string; closedAt: string | null; now: string }): string | null {
  if (o.isNew) return o.after === "Done" ? (o.closedAt ?? o.now) : o.createdAt;
  return o.before === o.after ? null : o.now;
}

/** True when an issue carries a Status the cached options don't know, so the options need a refresh. */
export function optionsStale(statuses: (string | null)[], options: string[]): boolean {
  return statuses.some((s) => s !== null && !options.includes(s));
}
