import { BOARD_SORT, sortIssues } from "./sort.js";
import { boardColumns, isNoProject, needsYouOrder, finishedFirst, inNeedsYou, NEEDS_YOU, ARCHIVE, DONE, OPEN } from "./placement.js";

// The board as the pane holds it: snapshot + live events, filters, the columns (pane-design.md §8, §13, v3).

export const EVENTS_HANDLED = ["issue.updated", "issue.created", "comment.created", "comment.updated", "comment.deleted", "needs_you", "note", "cycle", "sync.state", "hub.state"];
const ISSUE_EVENTS = new Set(["issue.updated", "issue.created", "comment.created", "comment.updated", "comment.deleted", "needs_you", "note"]);
const FRESH_MS = 60_000;

/** The filter rule; it mirrors the hub's GET /issues (every set filter must hold). */
export function matchesFilters(issue, f = {}) {
  const fl = issue.fields;
  if (f.assignee) {
    const as = fl.assignees ?? [];
    if (f.assignee === "none" ? as.length > 0 : !as.includes(f.assignee)) return false;
  }
  const want = Array.isArray(f.label) ? f.label : f.label ? [f.label] : [];
  if (want.length) {
    const has = fl.labels ?? [];
    if (want.includes("none") ? has.length > 0 : !want.every((l) => has.includes(l))) return false; // AND, as on the hub
  }
  if (f.state === "open" && fl.state === "CLOSED") return false; // State is client-side (the pane holds every issue)
  if (f.state === "closed" && fl.state !== "CLOSED") return false;
  if (f.worker) {
    const w = issue.claim?.worker ?? null; // the hub doesn't read a Worker field: the claim names the agent
    if (f.worker === "any" ? !w : w !== f.worker) return false;
  }
  if (f.q) {
    const q = f.q.toLowerCase();
    const hay = `${issue.number != null ? `#${issue.number}` : ""} ${issue.id}\n${fl.title ?? ""}\n${fl.body ?? ""}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

const newestFirst = (list) => [...list].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));

export function createModel({ me = null, owner = me, now = () => Date.now() } = {}) {
  let issues = new Map(); // insertion order is board order; ids never change (L-3 stays L-3)
  let meta = null;
  const fresh = new Map(); // id → when it changed
  let loading = null; // events applied since beginSnapshot: the snapshot body may be older than them
  const m = {
    seq: 0, state: "connecting", sync: null, me, owner,
    /** From GET /meta's `me` ({ name, owner }). */
    setMe(identity) { m.me = identity.name; m.owner = identity.owner ?? identity.name; },
    get hasSnapshot() { return meta !== null; },
    get meta() { return meta; },

    /** A snapshot for hub seq `seq` is on its way: events after it apply now and again on top of the snapshot. */
    beginSnapshot(seq) { m.seq = seq; loading = []; },
    cancelSnapshot() { loading = null; },

    /** With `seq`, the events buffered since beginSnapshot after it re-apply, unless the snapshot holds a newer version. */
    applySnapshot(list, metaBody, seq) {
      issues = new Map(list.filter((i) => !i.gone).map((i) => [i.id, i]));
      meta = metaBody;
      fresh.clear();
      const pending = loading ?? [];
      loading = null;
      if (typeof seq !== "number") return;
      m.seq = seq;
      for (const ev of pending) {
        const had = ev.data?.issue ? issues.get(ev.data.issue.id) : null;
        if (had && had.version > ev.data.issue.version) { m.seq = Math.max(m.seq, ev.seq); continue; }
        m.applyEvent(ev);
      }
    },

    applyEvent(ev) {
      if (typeof ev.seq === "number") {
        if (ev.seq <= m.seq) return { changedIds: [] };
        m.seq = ev.seq;
        loading?.push(ev);
      }
      if (ev.type === "cycle" || ev.type === "sync.state" || ev.type === "hub.state") { m.sync = ev.data; return { changedIds: [] }; }
      if (!ISSUE_EVENTS.has(ev.type)) return { changedIds: [] };
      const { issue, by } = ev.data;
      if (issue.gone) { issues.delete(issue.id); fresh.delete(issue.id); return { changedIds: [issue.id] }; }
      issues.set(issue.id, issue);
      if (by !== m.me) fresh.set(issue.id, now());
      return { changedIds: [issue.id] };
    },

    connection(state) {
      m.state = state;
      if (state === "signedOut") { issues = new Map(); meta = null; fresh.clear(); m.sync = null; m.seq = 0; }
    },

    issue: (id) => issues.get(id) ?? null,
    all: () => [...issues.values()],
    statusOptions: () => meta?.fields?.find((f) => f.name === "Status")?.options ?? [],

    matches: (issue, f) => matchesFilters(issue, f),

    /**
     * The columns (placement.js boardColumns), each sorted: Status columns by `sort`, Needs you by waiting time
     * (Agent gone last), Done and Archive newest first. Filters and search apply to every column but Needs you,
     * which always holds every flagged or blocked issue.
     * ctx: { local?(issue) → Local | null (the Local sort), blocked?: Set of ids, now?: ms, goneOf?(issue) → bool }.
     */
    sections(f = {}, sort = BOARD_SORT, ctx = {}) {
      const blocked = ctx.blocked ?? new Set();
      const shown = [...issues.values()].filter((i) => inNeedsYou(i, blocked) || m.matches(i, f));
      const cols = boardColumns(shown, { options: m.statusOptions(), blocked, now: ctx.now ?? now(), project: m.project() });
      const plain = isNoProject({ project: m.project(), options: m.statusOptions(), issues: shown });
      for (const c of cols) {
        c.issues = c.key === NEEDS_YOU ? needsYouOrder(c.issues, ctx.goneOf) : c.key === DONE || c.key === ARCHIVE ? finishedFirst(c.issues)
          : plain && c.key === OPEN && sort.key === "board" ? newestFirst(c.issues) // no Project: Open is newest first in board order
          : sortIssues(c.issues, sort, meta, { progress: m.progress, local: ctx.local });
      }
      return cols;
    },

    /** The hub's Project (v4 GET /sync): { id… }, "none", null (not chosen: no Status), or undefined (a hub that doesn't say). */
    project: () => (m.sync && "project" in m.sync ? m.sync.project : undefined),

    myClaims() {
      return [...issues.values()].filter((i) => i.claim && i.claim.owner === m.owner)
        .sort((a, b) => Date.parse(b.claim.since) - Date.parse(a.claim.since));
    },

    byNode(node) {
      for (const i of issues.values()) if (i.nodeId === node) return i;
      return null;
    },
    children(issue) {
      return issue.links.filter((l) => l.kind === "parent" && l.from === issue.nodeId).map((l) => m.byNode(l.to)).filter(Boolean);
    },
    parent(issue) {
      const l = issue.links.find((x) => x.kind === "parent" && x.to === issue.nodeId);
      return l ? m.byNode(l.from) : null;
    },
    progress(issue) {
      const kids = m.children(issue);
      if (!kids.length) return null;
      return { done: kids.filter((k) => k.fields.Status === DONE || k.fields.state === "CLOSED").length, total: kids.length };
    },
    /** Blocked by / Blocks / Relates to rows (parent links are the sub-issue section's). An end the hub doesn't hold
     *  (outside the scope) is { issue: null, ref: "#n" } from the link's number; with no number the row is skipped. */
    linksOf(issue) {
      const out = [];
      for (const l of issue.links) {
        if (l.kind === "parent") continue;
        const mine = l.from === issue.nodeId;
        const other = m.byNode(mine ? l.to : l.from);
        const n = mine ? l.toNumber : l.fromNumber;
        if (!other && n == null) continue;
        const kind = l.kind === "relates_to" ? "relates_to" : mine ? "blocked_by" : "blocks";
        const label = { blocked_by: "Blocked by", blocks: "Blocks", relates_to: "Relates to" }[kind];
        out.push(other ? { kind, label, issue: other } : { kind, label, issue: null, ref: `#${n}` });
      }
      return out;
    },
    /** Every sub-issue GitHub lists: a held one as { issue }, one outside the scope as { issue: null, ref: "#n" }. */
    subIssueRows(issue) {
      const out = [];
      for (const l of issue.links) {
        if (l.kind !== "parent" || l.from !== issue.nodeId) continue;
        const kid = m.byNode(l.to);
        if (kid) out.push({ issue: kid });
        else if (l.toNumber != null) out.push({ issue: null, ref: `#${l.toNumber}` });
      }
      return out;
    },

    isFresh: (id) => fresh.has(id),
    freshIds: () => [...fresh.keys()],
    clearFresh(id) { return fresh.delete(id); },
    tick() {
      const t = now();
      for (const [id, at] of fresh) if (t - at >= FRESH_MS) fresh.delete(id);
    },
  };
  return m;
}
