// Which column an issue sits in (spec 2026-11-27 "Columns"; pane-design v3 "Columns and order"):
// Needs you first, then the Project's Status options in their order, Done holding today's only, then Archive.
// With no Project (v4): Needs you, Open, Done (closed today), Archive.
// Pure: it imports asks.js only (askKey). Archive is derived here, so nothing runs at midnight.

import { askKey } from "./asks.js";

export const NEEDS_YOU = "Needs you", ARCHIVE = "Archive", DONE = "Done", OPEN = "Open";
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

const hasStatus = (i) => i.fields?.Status != null;

/**
 * A board with no Project (pane-design v4 "Project picker"): `project` "none", or null (not chosen yet: the hub reads
 * no Status until a pick); with no project given, no options and issues that all lack a Status, the same.
 */
export function isNoProject({ project, options = [], issues = null } = {}) {
  if (project === "none" || project === null) return true;
  if (project !== undefined || options.length) return false;
  return Array.isArray(issues) && issues.length > 0 && !issues.some(hasStatus);
}

/** No Project: closed today is Done, closed earlier (or at an unknown time) is Archive, else Open. */
function plainColumn(issue, now) {
  if (issue.fields?.state !== "CLOSED") return OPEN;
  const at = issue.closedAt == null ? NaN : Date.parse(issue.closedAt);
  return Number.isFinite(at) && at >= localMidnight(now) ? DONE : ARCHIVE;
}

/** The column name. options: [{ name, color }] in board order; blocked: Set of ids (my claim's agent is blocked);
 *  project: the hub's (null or "none": no Project, so Open, Done and Archive); noProject: force that. */
export function columnOf(issue, { options = [], blocked = new Set(), now = Date.now(), project, noProject = false } = {}) {
  if (issue.needsYou || blocked.has(issue.id)) return NEEDS_YOU;
  if (noProject || project === "none" || project === null) return plainColumn(issue, now);
  const status = issue.fields?.Status ?? null;
  const col = options.some((o) => o.name === status) ? status : options[0]?.name ?? status ?? null;
  return col === DONE && isArchived(issue, now) ? ARCHIVE : col;
}

/**
 * Every column, empty ones included: [{ key, label, status, color, local, count, issues }] with Needs you first,
 * the options in order, then any column the options don't name (only before /meta has options), then Archive.
 * `status` repeats `key` so section-shaped callers keep working. Issues keep their given order.
 */
export function boardColumns(issues, { options = [], blocked = new Set(), now = Date.now(), project, noProject = false } = {}) {
  const make = (key, color, local) => ({ key, label: key ?? "No Status", status: key, color, local, count: 0, issues: [] });
  const needs = make(NEEDS_YOU, null, true), archive = make(ARCHIVE, null, true);
  const plain = noProject || isNoProject({ project, options, issues });
  // No Project: Open (an ansi2 dot), Done (closed today) between Needs you and Archive.
  const mid = plain ? [make(OPEN, "GREEN", false), make(DONE, "GRAY", false)] : options.map((o) => make(o.name, o.color, false));
  const by = new Map([[NEEDS_YOU, needs], [ARCHIVE, archive], ...mid.map((c) => [c.key, c])]);
  for (const i of issues) {
    const key = columnOf(i, { options, blocked, now, noProject: plain });
    let c = by.get(key);
    if (!c) { c = make(key, "GRAY", false); by.set(key, c); mid.push(c); }
    c.issues.push(i);
    c.count++;
  }
  return [needs, ...mid, archive];
}

/** How many Needs you issues each Status column would hold without the flag or the block: its "n in Needs you" line. */
export function needsByStatus(needsIssues, { options = [], now = Date.now(), project, noProject = false } = {}) {
  const out = new Map();
  for (const i of needsIssues) {
    const key = columnOf({ ...i, needsYou: null }, { options, now, project, noProject });
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

const ms = (iso) => { const t = iso == null ? NaN : Date.parse(iso); return Number.isFinite(t) ? t : 0; };
const finishedAt = (i) => ms(i.statusChangedAt ?? i.closedAt ?? i.updatedAt);

/** Needs you's order: flagged issues by how long they've waited, longest first (pane-design v3); then the
 *  blocked-only ones (the pane can't know since when) in the order given; Agent gone cards (gone(issue)) last. */
export function needsYouOrder(list, gone = () => false) {
  return [...list].sort((a, b) => (!!gone(a) - !!gone(b)) || (!a.needsYou - !b.needsYou) || (a.needsYou && b.needsYou ? ms(a.needsYou.at) - ms(b.needsYou.at) : 0));
}

/** In Needs you whatever the filters say: flagged, or my claim's agent is blocked. The column always shows every
 *  one of them (it matches the Issues button's count), so filters and search apply to the other columns only. */
export const inNeedsYou = (issue, blocked = new Set()) => !!issue.needsYou || blocked.has(issue.id);

/** Done's and Archive's order: the newest finished first, whatever the sort. */
export function finishedFirst(list) {
  return [...list].sort((a, b) => finishedAt(b) - finishedAt(a));
}

/** A card dragged from one column to another: only leaving Needs you does something (it clears the flag). */
export function dropAction(fromKey, toKey) {
  return fromKey === NEEDS_YOU && toKey !== NEEDS_YOU ? "clear" : null;
}

/** Less movement than this is a click (pane-design v3 "Dragged out"). */
export const DRAG_SLOP = 4;

/** A press on a card: a drag starts only on a flagged Needs you card (a permission-only one has no flag to clear). */
export function beginCardDrag(issue, fromKey, x, y) {
  if (fromKey !== NEEDS_YOU || !issue?.needsYou) return null;
  return { id: issue.id, version: issue.version, key: askKey(issue), from: fromKey, x0: x, y0: y, live: false, over: fromKey };
}

/** The pointer moved (over: the column under it, if known): DRAG_SLOP px makes the drag live. */
export function moveCardDrag(d, x, y, over = null) {
  if (!d) return d;
  const live = d.live || Math.hypot(x - d.x0, y - d.y0) >= DRAG_SLOP;
  return { ...d, live, over: over ?? d.over };
}

/** The release over column `over`: { clear: id, version, key (the question it was pressed on, askKey) } out of Needs you, { cancel } back inside, { click } when it
 *  never moved, {} with no drag. */
export function endCardDrag(d, over) {
  if (!d) return {};
  if (!d.live) return { click: true };
  return dropAction(d.from, over ?? d.over) === "clear" ? { clear: d.id, version: d.version, key: d.key } : { cancel: true };
}
