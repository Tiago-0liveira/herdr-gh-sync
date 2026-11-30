// The Board tab's Table view (pane-design.md §6a, v3 "Table"): columns from the table's own width, Needs you
// rows pinned on top, the rest in board order with sub-issues under their parent, Archive last, folding,
// and the cell data mod/ui/table.js draws.
import { matchesFilters } from "./model.js";
import { clock, dayMonth, issueId } from "./format.js";
import { boardColumns, needsYouOrder, finishedFirst, inNeedsYou, NEEDS_YOU, ARCHIVE, DONE } from "./placement.js";
import { BOARD_SORT, compareIssues, withinStatus, sortValue } from "./sort.js";
import { DEFAULT_LAYOUT, layoutColumns } from "./columns.js";
import { canStart } from "./runs.js";

const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);

/** Columns at table width T with the default layout. */
export function tableColumns(T, sort = BOARD_SORT) {
  return layoutColumns(T, DEFAULT_LAYOUT, sort).columns;
}

/** meta with the Status options reversed: the table's order when the Status header was clicked twice. */
function statusFlipped(meta) {
  return { ...meta, fields: (meta?.fields ?? []).map((f) => (f.name === "Status" ? { ...f, options: [...(f.options ?? [])].reverse() } : f)) };
}

function closedKind(f) {
  if (f.state !== "CLOSED") return "open";
  return String(f.stateReason ?? "COMPLETED").toUpperCase() === "COMPLETED" ? "completed" : "not_planned";
}
const isClosed = (i) => i.fields.state === "CLOSED";

/** Default fold: top-level parents open, deeper ones closed. folds: { [id]: "open" | "closed" } overrides it. */
const folded = (folds, id, depth) => (folds?.[id] ? folds[id] === "closed" : depth > 0);

/** Flips a row's fold from what it shows now. */
export function toggleFold(folds, row) {
  return { ...folds, [row.key]: row.chevron === "open" ? "closed" : "open" };
}

/** The Archive group's header row key (it folds like a parent; the choice is saved per person). */
export const ARCHIVE_ROW = "§Archive";
const ARCHIVE_PAGE = 10;

/**
 * issues: every issue on the board (insertion order); meta: GET /meta.
 * o: { width (T), folds, filters, selected, isFresh?, localOf? (issue → Local | null), agentsOf? (issue → AgentRow[]),
 *      blocked? (Set of ids), askOf? (issue → asks.askCard), goneOf? (issue → bool, Agent gone), archiveFolded? (true), archiveShown? (10) }
 * Rows follow the columns (placement.js): Needs you rows pinned on top, flat, whatever the filters (Agent gone last); then the tree of the Status groups
 * (Done holds today's); then the Archive header row and, unfolded, its rows flat, 10 at a time. `groups` lists
 * the columns in that order with their counts.
 */
export function tableView(issues, meta, { width, folds = {}, filters = {}, selected = null, isFresh = () => false, sort = BOARD_SORT, now = Date.now(), layout = DEFAULT_LAYOUT, runOf = () => null, localOf = () => null, agentsOf = () => [], blocked = new Set(), askOf = () => null, goneOf = () => false, archiveFolded = true, archiveShown = ARCHIVE_PAGE, project = undefined }) {
  const opts = meta?.fields?.find((f) => f.name === "Status")?.options ?? [];
  const orderMeta = layout.statusDir === "desc" ? statusFlipped(meta) : meta; // order only; colors come from meta
  const rankOpts = orderMeta?.fields?.find((f) => f.name === "Status")?.options ?? [];
  const rank = new Map(rankOpts.map((o, n) => [o.name, n]));
  const byNode = new Map(issues.filter((i) => i.nodeId).map((i) => [i.nodeId, i]));
  const board = issues.map((i, n) => ({ i, n })).sort((a, b) => (rank.get(a.i.fields.Status) ?? rankOpts.length) - (rank.get(b.i.fields.Status) ?? rankOpts.length) || a.n - b.n).map((x) => x.i);
  const order = new Map(board.map((i, n) => [i.id, n]));
  const progress = (i) => { const k = kidsOf(i); return k.length ? { done: k.filter((x) => x.fields.Status === DONE || isClosed(x)).length, total: k.length } : null; };
  const cmp = withinStatus(compareIssues(sort, orderMeta, { progress, local: localOf }), orderMeta); // children too: Status, then the sort
  const byBoard = (a, b) => cmp(a, b) || order.get(a.id) - order.get(b.id);

  const cols = boardColumns(issues.filter((i) => inNeedsYou(i, blocked) || matchesFilters(i, filters)), { options: opts, blocked, now, project }); // v4: the hub's Project ("none"/null: Open, Done, Archive)
  const groupOf = new Map(cols.flatMap((c) => c.issues.map((i) => [i.id, c.key])));
  const groups = cols.map((c) => ({ key: c.key, label: c.label, local: c.local, count: c.count }));
  const needs = needsYouOrder(cols[0].issues, goneOf), archived = finishedFirst(cols.at(-1).issues);
  const shown = new Set([...groupOf].filter(([, g]) => g !== NEEDS_YOU && g !== ARCHIVE).map(([id]) => id)); // the tree's issues

  const parentLink = (i) => i.links.find((x) => x.kind === "parent" && x.to === i.nodeId) ?? null;
  const parentOf = (i) => { const l = parentLink(i); return l ? byNode.get(l.from) ?? null : null; };
  const kidsOf = (i) => i.links.filter((l) => l.kind === "parent" && l.from === i.nodeId).map((l) => byNode.get(l.to)).filter(Boolean);
  /** Every sub-issue GitHub lists (model.subIssueRows): held ones in board order, then the numbers of those the hub doesn't hold. */
  const subsOf = (i) => {
    const held = new Map(), refs = new Set();
    for (const l of i.links) {
      if (l.kind !== "parent" || l.from !== i.nodeId || l.to === i.nodeId) continue;
      const k = byNode.get(l.to);
      if (k) held.set(k.id, k); else if (l.toNumber != null) refs.add(l.toNumber);
    }
    return { held: [...held.values()].sort(byBoard), refs: [...refs].sort((a, b) => a - b) };
  };
  // The blocked dot counts held blockers only: one outside the scope (not fetched) can't be known open or closed.
  const blockedBy = (i) => i.links.some((l) => l.kind === "blocked_by" && l.from === i.nodeId && byNode.get(l.to) && !isClosed(byNode.get(l.to)));
  /** "#3" for a top-level row that is someone's sub-issue: its parent sits elsewhere, is filtered out, or isn't held. */
  const subOf = (i) => { const l = parentLink(i); if (!l) return null; const p = byNode.get(l.from); return p ? issueId(p) : l.fromNumber != null ? `#${l.fromNumber}` : null; };
  const cells = (i, o) => rowOf(i, { kids: kidsOf(i), blocked: blockedBy(i), opts, selected, fresh: isFresh(i.id), sortValue: sortValue(i, sort, now), agent: runOf(i) ?? null, local: localOf(i) ?? null, agents: agentsOf(i) ?? [], group: groupOf.get(i.id), ...o });

  const rows = [];
  needs.forEach((i, n) => rows.push({ ...cells(i, { depth: 0, parentKey: null, chevron: null }), pinned: true, lastPinned: n === needs.length - 1, ask: askOf(i) ?? null }));
  const placed = new Set(); // each issue once, even if the links loop
  const emit = (i, depth, parentKey) => {
    if (placed.has(i.id)) return;
    placed.add(i.id);
    const subs = subsOf(i);
    const fold = subs.held.length || subs.refs.length ? (folded(folds, i.id, depth) ? "closed" : "open") : null;
    rows.push(cells(i, { depth, parentKey, chevron: fold, subOf: depth === 0 ? subOf(i) : null }));
    if (fold !== "open") return;
    for (const k of subs.held) {
      if (shown.has(k.id)) { emit(k, depth + 1, i.id); continue; }
      // Off the board (in Archive, in Needs you, or hidden by the filters): a dim leaf under its parent, keyed apart
      // from the issue's own row; `id` is the issue it opens.
      const g = groupOf.get(k.id);
      const why = g === ARCHIVE ? null : g === NEEDS_YOU ? "in Needs you" : "filtered"; // Archive's row says "done 19 Nov"
      rows.push({ ...cells(k, { depth: depth + 1, parentKey: i.id, chevron: null, group: g }), key: `${i.id}›${k.id}`, ghost: true, why, archived: g === ARCHIVE });
    }
    // Not held: outside the scope (not assigned to you, so not fetched). Its number, opening on github.com, as in the issue view.
    for (const n of subs.refs) {
      const key = `§ref ${i.id} #${n}`;
      rows.push({ kind: "ref", key, id: null, parentKey: i.id, depth: depth + 1, chevron: null, number: null, idText: `#${n}`,
        url: meta?.repo ? `https://github.com/${meta.repo}/issues/${n}` : null, why: "not assigned to you", selected: selected === key });
    }
  };
  const roots = board.filter((i) => { const p = parentOf(i); return shown.has(i.id) && !(p && shown.has(p.id)); }) // else drawn under its parent
    .sort(byBoard);
  for (const i of roots) emit(i, 0, null);
  const inLoop = (i) => { const seen = new Set(); for (let p = parentOf(i); p; p = parentOf(p)) { if (p.id === i.id) return true; if (seen.has(p.id)) return false; seen.add(p.id); } return false; };
  for (const i of board) if (shown.has(i.id) && !placed.has(i.id) && inLoop(i)) emit(i, 0, null); // a loop has no root

  rows.push({ kind: "archive", key: ARCHIVE_ROW, group: ARCHIVE, count: archived.length, chevron: archiveFolded ? "closed" : "open", parentKey: null });
  let archiveMore = null;
  if (!archiveFolded) {
    for (const i of archived.slice(0, archiveShown)) rows.push({ ...cells(i, { depth: 0, parentKey: null, chevron: null }), archived: true });
    if (archived.length > archiveShown) archiveMore = `Show ${archived.length - archiveShown} more`;
  }
  const lc = layoutColumns(width, layout, sort);
  return { columns: lc.columns, contentWidth: lc.contentWidth, rows, groups, archiveMore };
}

function rowOf(i, { depth, parentKey, chevron, kids, blocked, opts, selected, fresh, sortValue, agent, local, agents, group, subOf = null }) {
  const f = i.fields, as = f.assignees ?? [], ls = f.labels ?? [];
  const opt = opts.find((o) => o.name === f.Status);
  const done = kids.filter((k) => k.fields.Status === DONE || isClosed(k)).length;
  const at = i.statusChangedAt ?? i.closedAt ?? i.updatedAt;
  return {
    kind: "issue", key: i.id, id: i.id, parentKey, ghost: false, why: null, number: depth === 0 ? i.number ?? null : null, depth, chevron, group, subOf,
    state: closedKind(f), blocked, title: f.title ?? "", idText: issueId(i),
    worker: i.claim?.worker ?? null, // the claim names the agent; the hub reads no Worker field
    assignees: { first: as.length ? { login: as[0], initials: initials(as[0]) } : null, more: Math.max(0, as.length - 1) },
    status: { name: f.Status ?? "No Status", color: opt?.color ?? "GRAY" },
    labels: { items: ls.slice(0, 2), more: Math.max(0, ls.length - 2) },
    doneText: group === DONE ? `done today ${clock(at)}` : group === ARCHIVE ? `done ${dayMonth(at)}` : null,
    progress: kids.length ? { done, total: kids.length, pct: Math.round((done / kids.length) * 100), segmented: kids.length <= 10 } : null,
    fresh, selected: selected === i.id, sortValue, agent, startable: canStart(i), local, agents,
  };
}

/** The row the selection stands on: `cursor` (the row key last moved to or clicked) while it still shows the selected
 *  issue, else the row keyed by it, else the first row of that issue (a sub-issue shown under its parent). */
export function tableRowAt(rows, sel, cursor = null) {
  const c = cursor != null ? rows.findIndex((r) => r.key === cursor && (r.key === sel || r.id === sel)) : -1;
  if (c >= 0) return c;
  const k = rows.findIndex((r) => r.key === sel);
  return k >= 0 || sel == null ? k : rows.findIndex((r) => r.id === sel);
}

/** ↑↓ move, → unfolds, ← folds or goes to the parent. Returns { select } (a row key) | { fold } | { unfold } | null. */
export function tableKey(rows, sel, action, cursor = null) {
  if (!rows.length) return null;
  const at = tableRowAt(rows, sel, cursor);
  const r = rows[at];
  if (action === "down" || action === "up") {
    if (at < 0) return { select: rows[0].key };
    const next = Math.max(0, Math.min(rows.length - 1, at + (action === "down" ? 1 : -1)));
    return { select: rows[next].key };
  }
  if (action === "first") return { select: rows[0].key };
  if (action === "last") return { select: rows[rows.length - 1].key };
  if (!r) return null;
  if (action === "right") return r.chevron === "closed" ? { unfold: r.key } : null;
  if (action === "left") {
    if (r.chevron === "open") return { fold: r.key };
    return r.parentKey ? { select: r.parentKey } : null;
  }
  return null;
}

/** The saved per-person choice: "table" (default) or "board". */
export const boardViewOf = (saved) => (saved === "board" ? "board" : "table");
export const nextBoardView = (v) => (v === "board" ? "table" : "board");

/** The Agent cell's step count width (mono "10/11"). */
export const AGENT_COUNT_W = 34;
/** The Agent cell's bar: 48 px after agent icons, 66 px alone (v2.5); compact, what is left of the column after the
 *  cell's padding (10 + 10), the count and the gap, so the v2.5 fallback fits 88 px. */
export function agentBarWidth(col, hasIcons) {
  if (col.mode === "compact") return Math.max(12, Math.min(36, col.width - 20 - AGENT_COUNT_W - 6));
  return hasIcons ? 48 : 66;
}

/** The hovered row after an enter or a leave; a leave from a row that isn't the hot one (its enter came later) is ignored. */
export function hotAfter(current, key, on) {
  return on ? key : current === key ? null : current;
}
