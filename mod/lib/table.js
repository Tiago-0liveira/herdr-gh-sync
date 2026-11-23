// The Board tab's Table view (pane-design.md §6a): columns from the table's own width, rows in board
// order with sub-issues under their parent, folding, and the cell data mod/ui/table.js draws.
import { matchesFilters } from "./model.js";
import { issueId } from "./format.js";
import { BOARD_SORT, compareIssues, withinStatus, sortValue } from "./sort.js";
import { DEFAULT_LAYOUT, layoutColumns } from "./columns.js";
import { canStart } from "./runs.js";
import { prView } from "./pr.js";

const DONE = "Done";
const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);

/** Columns at table width T with the default layout; extraColumns go before the + column. */
export function tableColumns(T, extraColumns = [], sort = BOARD_SORT) {
  const cols = layoutColumns(T, DEFAULT_LAYOUT, sort).columns;
  cols.splice(cols.length - 1, 0, ...extraColumns);
  return cols;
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

/**
 * issues: every issue on the board (insertion order); meta: GET /meta.
 * o: { width (T), folds, filters, selected, extraColumns, isFresh?, localOf? (issue → Local | null), agentsOf? (issue → AgentRow[]) }
 */
export function tableView(issues, meta, { width, folds = {}, filters = {}, selected = null, extraColumns = [], isFresh = () => false, sort = BOARD_SORT, now = Date.now(), layout = DEFAULT_LAYOUT, runOf = () => null, first = null, localOf = () => null, agentsOf = () => [] }) {
  const opts = meta?.fields?.find((f) => f.name === "Status")?.options ?? [];
  const orderMeta = layout.statusDir === "desc" ? statusFlipped(meta) : meta; // order only; colors come from meta
  const rankOpts = orderMeta?.fields?.find((f) => f.name === "Status")?.options ?? [];
  const rank = new Map(rankOpts.map((o, n) => [o.name, n]));
  const byNode = new Map(issues.filter((i) => i.nodeId).map((i) => [i.nodeId, i]));
  const board = issues.map((i, n) => ({ i, n })).sort((a, b) => (rank.get(a.i.fields.Status) ?? rankOpts.length) - (rank.get(b.i.fields.Status) ?? rankOpts.length) || a.n - b.n).map((x) => x.i);
  const order = new Map(board.map((i, n) => [i.id, n]));
  const progress = (i) => { const k = kidsOf(i); return k.length ? { done: k.filter((x) => x.fields.Status === DONE || isClosed(x)).length, total: k.length } : null; };
  const cmp = withinStatus(compareIssues(sort, orderMeta, { progress, local: localOf }), orderMeta); // children too: Status, then the sort
  // first: ids to put at the top of their Status group (Needs you first), others keep the sort.
  const lead = (a, b) => (first && first.size && a.fields.Status === b.fields.Status ? (first.has(b.id) ? 1 : 0) - (first.has(a.id) ? 1 : 0) : 0);
  const byBoard = (a, b) => lead(a, b) || cmp(a, b) || order.get(a.id) - order.get(b.id);
  const shown = new Set(board.filter((i) => matchesFilters(i, filters)).map((i) => i.id));

  const parentOf = (i) => { const l = i.links.find((x) => x.kind === "parent" && x.to === i.nodeId); return l ? byNode.get(l.from) ?? null : null; };
  const kidsOf = (i) => i.links.filter((l) => l.kind === "parent" && l.from === i.nodeId).map((l) => byNode.get(l.to)).filter(Boolean);
  const blocked = (i) => i.links.some((l) => l.kind === "blocked_by" && l.from === i.nodeId && byNode.get(l.to) && !isClosed(byNode.get(l.to)));

  const rows = [];
  const placed = new Set(); // each issue once, even if the links loop
  const emit = (i, depth, parentKey) => {
    if (placed.has(i.id)) return;
    placed.add(i.id);
    const kids = kidsOf(i);
    const visibleKids = kids.filter((k) => shown.has(k.id)).sort(byBoard);
    const fold = kids.length ? (folded(folds, i.id, depth) ? "closed" : "open") : null;
    rows.push(rowOf(i, { depth, parentKey, chevron: fold, kids, blocked: blocked(i), opts, selected, fresh: isFresh(i.id), sortValue: sortValue(i, sort, now), agent: runOf(i) ?? null, local: localOf(i) ?? null, agents: agentsOf(i) ?? [] }));
    if (fold === "open") for (const k of visibleKids) emit(k, depth + 1, i.id);
  };
  const roots = board.filter((i) => { const p = parentOf(i); return shown.has(i.id) && !(p && shown.has(p.id)); }) // else drawn under its parent
    .sort(byBoard);
  for (const i of roots) emit(i, 0, null);
  const inLoop = (i) => { const seen = new Set(); for (let p = parentOf(i); p; p = parentOf(p)) { if (p.id === i.id) return true; if (seen.has(p.id)) return false; seen.add(p.id); } return false; };
  for (const i of board) if (shown.has(i.id) && !placed.has(i.id) && inLoop(i)) emit(i, 0, null); // a loop has no root
  const lc = layoutColumns(width, layout, sort);
  lc.columns.splice(lc.columns.length - 1, 0, ...extraColumns);
  return { columns: lc.columns, contentWidth: lc.contentWidth, rows };
}

function rowOf(i, { depth, parentKey, chevron, kids, blocked, opts, selected, fresh, sortValue, agent, local, agents }) {
  const f = i.fields, as = f.assignees ?? [], prs = i.prs ?? [];
  const opt = opts.find((o) => o.name === f.Status);
  const done = kids.filter((k) => k.fields.Status === DONE || isClosed(k)).length;
  return {
    key: i.id, parentKey, number: depth === 0 ? i.number ?? null : null, depth, chevron,
    state: closedKind(f), blocked, title: f.title ?? "", idText: issueId(i), pendingId: i.number == null,
    worker: i.claim?.worker ?? f.Worker ?? null, sync: i.sync.state === "synced" ? null : i.sync.state,
    assignees: { first: as.length ? { login: as[0], initials: initials(as[0]) } : null, more: Math.max(0, as.length - 1) },
    status: { name: f.Status ?? "No Status", color: opt?.color ?? "GRAY" },
    prs: prs.length ? { first: prView(prs[0]), more: prs.length - 1 } : null, prUrl: prs[0]?.url || null,
    progress: kids.length ? { done, total: kids.length, pct: Math.round((done / kids.length) * 100), segmented: kids.length <= 10 } : null,
    fresh, selected: selected === i.id, extra: {}, sortValue, agent, startable: canStart(i), local, agents,
  };
}

/** ↑↓ move, → unfolds, ← folds or goes to the parent. Returns { select } | { fold } | { unfold } | null. */
export function tableKey(rows, sel, action) {
  if (!rows.length) return null;
  const at = rows.findIndex((r) => r.key === sel);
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
