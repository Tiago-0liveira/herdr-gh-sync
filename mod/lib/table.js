// The Board tab's Table view (pane-design.md §6a): columns from the table's own width, rows in board
// order with sub-issues under their parent, folding, and the cell data mod/ui/table.js draws.
import { matchesFilters } from "./model.js";
import { issueId } from "./format.js";
import { BOARD_SORT, compareIssues, sortColumn, sortedHeader, sortValue } from "./sort.js";

const DONE = "Done";
const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);

/** Columns at table width T: < 940 drops PRs, < 800 compacts Sub-issues, < 680 drops # and shrinks Assignees. */
export function tableColumns(T, extraColumns = [], sort = BOARD_SORT) {
  const cols = [];
  const sc = sortColumn(sort), sh = sortedHeader(sort);
  if (T >= 680) cols.push({ id: "num", label: "", width: 40 });
  cols.push({ id: "title", label: "Title", width: null, min: 280 });
  cols.push(T >= 680 ? { id: "assignees", label: "Assignees", width: 168, mode: "full" } : { id: "assignees", label: "Who", width: 48, mode: "avatar" });
  cols.push({ id: "status", label: "Status", width: 132 });
  if (T >= 940) cols.push({ id: "prs", label: "Linked PRs", width: 120 });
  cols.push(T >= 800 ? { id: "progress", label: "Sub-issues", width: 156, mode: "full" } : { id: "progress", label: "Sub-issues", width: 96, mode: "compact" });
  cols.push(...extraColumns);
  cols.push({ id: "add", label: "", width: 36 });
  if (sc && T >= 1040) cols.splice(cols.findIndex((c) => c.id === "title") + 1, 0, sc);
  if (sh) { const c = cols.find((x) => x.id === sh.column); if (c) c.sorted = sh.dir; }
  return cols;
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
 * o: { width (T), folds, filters, selected, extraColumns, isFresh? }
 */
export function tableView(issues, meta, { width, folds = {}, filters = {}, selected = null, extraColumns = [], isFresh = () => false, sort = BOARD_SORT, now = Date.now() }) {
  const opts = meta?.fields?.find((f) => f.name === "Status")?.options ?? [];
  const rank = new Map(opts.map((o, n) => [o.name, n]));
  const byNode = new Map(issues.filter((i) => i.nodeId).map((i) => [i.nodeId, i]));
  const board = issues.map((i, n) => ({ i, n })).sort((a, b) => (rank.get(a.i.fields.Status) ?? opts.length) - (rank.get(b.i.fields.Status) ?? opts.length) || a.n - b.n).map((x) => x.i);
  const order = new Map(board.map((i, n) => [i.id, n]));
  const cmp = compareIssues(sort, meta);
  const byBoard = (a, b) => cmp(a, b) || order.get(a.id) - order.get(b.id);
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
    rows.push(rowOf(i, { depth, parentKey, chevron: fold, kids, blocked: blocked(i), opts, selected, fresh: isFresh(i.id), sortValue: sortValue(i, sort, now) }));
    if (fold === "open") for (const k of visibleKids) emit(k, depth + 1, i.id);
  };
  const rootRank = (i) => rank.get(i.fields.Status) ?? opts.length;
  const roots = board.filter((i) => { const p = parentOf(i); return shown.has(i.id) && !(p && shown.has(p.id)); }) // else drawn under its parent
    .sort((a, b) => rootRank(a) - rootRank(b) || byBoard(a, b));
  for (const i of roots) emit(i, 0, null);
  const inLoop = (i) => { const seen = new Set(); for (let p = parentOf(i); p; p = parentOf(p)) { if (p.id === i.id) return true; if (seen.has(p.id)) return false; seen.add(p.id); } return false; };
  for (const i of board) if (shown.has(i.id) && !placed.has(i.id) && inLoop(i)) emit(i, 0, null); // a loop has no root
  return { columns: tableColumns(width, extraColumns, sort), rows };
}

function rowOf(i, { depth, parentKey, chevron, kids, blocked, opts, selected, fresh, sortValue }) {
  const f = i.fields, as = f.assignees ?? [], prs = i.prs ?? [];
  const opt = opts.find((o) => o.name === f.Status);
  const done = kids.filter((k) => k.fields.Status === DONE || isClosed(k)).length;
  return {
    key: i.id, parentKey, number: depth === 0 ? i.number ?? null : null, depth, chevron,
    state: closedKind(f), blocked, title: f.title ?? "", idText: issueId(i), pendingId: i.number == null,
    worker: i.claim?.worker ?? f.Worker ?? null, sync: i.sync.state === "synced" ? null : i.sync.state,
    assignees: { first: as.length ? { login: as[0], initials: initials(as[0]) } : null, more: Math.max(0, as.length - 1) },
    status: { name: f.Status ?? "No Status", color: opt?.color ?? "GRAY" },
    prs: prs.length ? { first: { number: prs[0].number, state: String(prs[0].state).toLowerCase() }, more: prs.length - 1 } : null,
    progress: kids.length ? { done, total: kids.length, pct: Math.round((done / kids.length) * 100), segmented: kids.length <= 10 } : null,
    fresh, selected: selected === i.id, extra: {}, sortValue,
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
