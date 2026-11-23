// Pure rules for the agents running in an issue (spec 2026-11-23 §4): who counts, their order, the stack the
// Table, panel rows and cards draw, the popup's rows, and what a click on one does.
import { issueId } from "./format.js";
import { branchIssue } from "./local.js";

export const STATUS_ORDER = ["blocked", "working", "idle", "finished"];

const HERDR = { blocked: "blocked", working: "working", idle: "idle", done: "idle" };
const WORD = { blocked: "needs you", working: "working", idle: "idle", finished: "finished" };
const trim = (p) => String(p).replace(/\/+$/, "");
/** A folder equal to one of the roots or inside one (a sibling like /rx is not inside /r). */
const inside = (cwd, roots) => !!cwd && (roots ?? []).some((r) => { const a = trim(cwd), b = trim(r); return !!b && (a === b || a.startsWith(`${b}/`)); });
const rank = (s) => { const i = STATUS_ORDER.indexOf(s); return i < 0 ? STATUS_ORDER.length : i; };

/** How a finished reviewer ended, in the words of its chip: "Finished" or "Failed (exit 1)". */
function ended(chip) {
  if (chip.state !== "failed") return "Finished";
  const t = String(chip.text ?? "").replace(/^[^a-zA-Z]+/, "");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Failed";
}

/**
 * The agents in an issue, most urgent first (needs you, working, idle, finished; discovery order within one):
 * the lead matched to the claim, the reviewers (review chips, live or finished), and any other Herdr agent pane
 * whose git branch belongs to the issue and whose folder is in this checkout (`roots`: the main worktree and the linked
 * ones; none known, no others). Nothing is listed twice.
 */
export function issueAgents(issue, { lead = null, run = null, panes = [], terminals = [], chips = [], agents = [], roots = [] } = {}) {
  const termOf = (address) => (terminals ?? []).find((t) => t?.address === address) ?? null;
  const paneOf = (terminal) => (panes ?? []).find((p) => p?.terminal === terminal) ?? null;
  const rows = [];
  const taken = new Set();
  if (lead?.address) {
    const t = termOf(lead.address);
    rows.push({ key: `lead:${lead.address}`, name: t?.name || lead.tab_name || lead.title || lead.address, role: "lead",
      program: lead.program ?? t?.program ?? null, status: HERDR[lead.status] ?? "idle", pane: lead.pane ?? paneOf(lead.address)?.pane ?? null,
      terminal: lead.address, address: lead.address, step: run?.text ?? null, round: null });
    taken.add(lead.address);
  }
  for (const c of chips ?? []) {
    if (!c?.address || taken.has(c.address)) continue;
    const t = termOf(c.address);
    rows.push({ key: `review:${c.address}`, name: c.name, role: "reviewer", program: t?.program ?? null,
      status: c.live ? "working" : "finished", pane: c.live ? paneOf(c.address)?.pane ?? null : null,
      terminal: c.address, address: c.address, step: null, round: c.round ?? null, ended: c.live ? null : ended(c) });
    taken.add(c.address);
  }
  if (issue?.number != null) {
    for (const p of panes ?? []) {
      if (!p?.status || !p.terminal || taken.has(p.terminal) || (lead && p.pane === lead.pane)) continue;
      if (branchIssue(p.branch) !== issue.number || !inside(p.cwd, roots)) continue;
      const t = termOf(p.terminal), a = (agents ?? []).find((x) => x?.pane === p.pane);
      rows.push({ key: `pane:${p.terminal}`, name: t?.name || a?.tab_name || p.title || p.terminal, role: null,
        program: p.program ?? t?.program ?? null, status: HERDR[p.status] ?? "idle", pane: p.pane, terminal: p.terminal,
        address: p.terminal, step: null, round: null });
      taken.add(p.terminal);
    }
  }
  return rows.map((r, i) => [r, i]).sort((a, b) => rank(a[0].status) - rank(b[0].status) || a[1] - b[1]).map(([r]) => r);
}

/** The icons a cell draws, mode "full" (3 + n), "compact" (3, or 2 + n) or "one" (the lead's icon, the count). */
export function agentStack(rows, mode) {
  const list = rows ?? [];
  const n = list.length;
  if (!n) return null;
  const urgent = list[0].status;
  const icon = (r) => ({ program: r.program, status: r.status });
  if (mode === "one") {
    const who = list.find((r) => r.role === "lead") ?? list[0];
    return { icons: [{ program: who.program, status: urgent }], more: 0, count: n > 1 ? n : null, urgent };
  }
  const shown = mode === "compact" ? (n <= 3 ? n : 2) : Math.min(n, 3);
  return { icons: list.slice(0, shown).map(icon), more: n - shown, count: n, urgent };
}

const where = (live) => ({ panes: live?.panes ?? [], terminals: live?.terminals ?? [] });

/** What a click does: "go" focuses the agent's pane (peeks one without its own pane), "peek" peeks; a finished
 *  reviewer opens its saved output; a target that went away is "gone". */
export function agentAction(row, how, live) {
  if (!row) return { kind: "gone" };
  if (row.status === "finished") return row.address ? { kind: "read", address: row.address } : { kind: "gone" };
  const { panes, terminals } = where(live);
  const exists = row.pane ? panes.some((p) => p?.pane === row.pane) : !!row.terminal && terminals.some((t) => t?.address === row.terminal);
  if (!exists) return { kind: "gone" };
  if (how === "go" && row.pane) return { kind: "focus", pane: row.pane };
  return row.terminal ? { kind: "peek", terminal: row.terminal } : { kind: "gone" };
}

/** The popup's second line: "Needs you · 9/11 Review", "Reviewing · round 1", "Idle", "Failed (exit 1) · round 1". */
export function agentLine(row) {
  const round = row.round != null ? ` · round ${row.round}` : "";
  if (row.status === "finished") return `${row.ended ?? "Finished"}${round}`;
  if (row.role === "reviewer" && row.status === "working") return `Reviewing${round}`;
  const word = row.status === "blocked" ? "Needs you" : row.status === "working" ? "Working" : "Idle";
  return row.step ? `${word} · ${row.step}` : word;
}

/** "lead-10 needs you · review-claude-10 working · fix-lint idle". */
export function stackTooltip(rows) {
  return (rows ?? []).map((r) => `${r.name} ${WORD[r.status] ?? r.status}`).join(" · ");
}

const ROLE = { lead: "Lead", reviewer: "Reviewer" };

/** The Agents popup: its title, the count and one row per agent, the first (most urgent) selected. */
export function agentsPopup(issue, rows) {
  const list = rows ?? [];
  return {
    title: `Agents on ${issueId(issue)}`,
    count: list.length,
    rows: list.map((r, i) => ({ key: r.key, name: r.name, role: ROLE[r.role] ?? null, line: agentLine(r), status: r.status, program: r.program, selected: i === 0, agent: r })),
  };
}

/** Runs an agentAction with Herdr's `run` injected: a focus or a peek that throws (the pane went away just now)
 *  says "That terminal is gone", like a target that was already missing. deps: { run(name, args), read(action), toast(title, row) } */
export async function doAgentAction(a, row, { run, read, toast }) {
  try {
    if (a.kind === "focus") { run("pane.focus", { pane: a.pane }); return; }
    if (a.kind === "peek") { run("terminal.peek", { terminal: a.terminal }); return; }
    if (a.kind === "read") { await read(a); return; }
  } catch { /* fall through to the toast */ }
  toast("That terminal is gone", row);
}
