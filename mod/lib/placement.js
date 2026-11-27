// Which column an issue sits in (spec 2026-11-27 "Columns"; pane-design v3 "Columns and order"):
// Needs you first, then the Project's Status options in their order, Done holding today's only, then Archive.
// Pure and self-contained: it imports nothing. Archive is derived here, so nothing runs at midnight.

export const NEEDS_YOU = "Needs you", ARCHIVE = "Archive", DONE = "Done";
/** Needs you is first (where reading starts, never scrolled away); Archive is last. */
export const LOCAL_ORDER = { needsYou: "first", archive: "last" };

/** ms of today's 00:00, local time. */
export function localMidnight(nowMs) {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** In Done, and it entered Done before today's local midnight (or at an unknown time). */
export function isArchived(issue, nowMs) {
  if (issue.fields?.Status !== DONE) return false;
  const at = issue.statusChangedAt == null ? NaN : Date.parse(issue.statusChangedAt);
  return !Number.isFinite(at) || at < localMidnight(nowMs);
}

/** The column name. options: [{ name, color }] in board order; blocked: Set of ids (my claim's agent is blocked). */
export function columnOf(issue, { options = [], blocked = new Set(), now = Date.now() } = {}) {
  if (issue.needsYou || blocked.has(issue.id)) return NEEDS_YOU;
  const status = issue.fields?.Status ?? null;
  const col = options.some((o) => o.name === status) ? status : options[0]?.name ?? status ?? null;
  return col === DONE && isArchived(issue, now) ? ARCHIVE : col;
}

/**
 * Every column, empty ones included: [{ key, label, status, color, local, count, issues }] with Needs you first,
 * the options in order, then any column the options don't name (only before /meta has options), then Archive.
 * `status` repeats `key` so section-shaped callers keep working. Issues keep their given order.
 */
export function boardColumns(issues, { options = [], blocked = new Set(), now = Date.now() } = {}) {
  const make = (key, color, local) => ({ key, label: key ?? "No Status", status: key, color, local, count: 0, issues: [] });
  const needs = make(NEEDS_YOU, null, true), archive = make(ARCHIVE, null, true);
  const mid = options.map((o) => make(o.name, o.color, false));
  const by = new Map([[NEEDS_YOU, needs], [ARCHIVE, archive], ...mid.map((c) => [c.key, c])]);
  for (const i of issues) {
    const key = columnOf(i, { options, blocked, now });
    let c = by.get(key);
    if (!c) { c = make(key, "GRAY", false); by.set(key, c); mid.push(c); }
    c.issues.push(i);
    c.count++;
  }
  return [needs, ...mid, archive];
}

/** How many Needs you issues each Status column would hold without the flag or the block: its "n in Needs you" line. */
export function needsByStatus(needsIssues, { options = [], now = Date.now() } = {}) {
  const out = new Map();
  for (const i of needsIssues) {
    const key = columnOf({ ...i, needsYou: null }, { options, now });
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

const ms = (iso) => { const t = iso == null ? NaN : Date.parse(iso); return Number.isFinite(t) ? t : 0; };
const finishedAt = (i) => ms(i.statusChangedAt ?? i.closedAt ?? i.updatedAt);

/** Needs you's order: flagged issues by how long they've waited, longest first (pane-design v3); then the
 *  blocked-only ones (the pane can't know since when) in the order given. */
export function needsYouOrder(list) {
  return [...list].sort((a, b) => (!a.needsYou - !b.needsYou) || (a.needsYou && b.needsYou ? ms(a.needsYou.at) - ms(b.needsYou.at) : 0));
}

/** Done's and Archive's order: the newest finished first, whatever the sort. */
export function finishedFirst(list) {
  return [...list].sort((a, b) => finishedAt(b) - finishedAt(a));
}

/** A card dragged from one column to another: only leaving Needs you does something (it clears the flag). */
export function dropAction(fromKey, toKey) {
  return fromKey === NEEDS_YOU && toKey !== NEEDS_YOU ? "clear" : null;
}
