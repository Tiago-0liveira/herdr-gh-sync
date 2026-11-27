// The issue view model, read-only (pane-design.md "Read-only hub (v3)" → "Issue view, read-only"; the layout
// is §8's "Issue view sections (v2)" and "Issue view layout and timeline (v2.1)"): GitHub's assignees, labels,
// Status and links, then the local agents and branch, and the page order head → scroll (→ side).
// Nothing here edits: the hub only reads GitHub.

import { clock, short } from "./format.js";

const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);
const isSet = (v) => !(v == null || v === "" || (Array.isArray(v) && !v.length));
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "since Tue 14:20" (local time), from status_changed_at. */
const sinceText = (iso) => { const t = iso == null ? NaN : Date.parse(iso); return Number.isFinite(t) ? `since ${DAYS[new Date(t).getDay()]} ${clock(t)}` : null; };

/**
 * The two boxes (pane-design v3 "Issue view, read-only"), then the v2.6 Agents box.
 * 1. From GitHub: Status (and since when), Assignees, Labels, then the read-only relationships when there are any.
 * 2. Local (never sent to GitHub): the claim's agent (shown even when Herdr sees no live agent for it), whether a run
 *    or reviews show (main draws them), the local branch. Left out when empty.
 * ctx: { meta, parent, agents, local, now, fetchedAt?, agentState? (the live agent's status), run? (a run or reviews) }
 */
export function properties(issue, ctx = {}) {
  const f = issue.fields, now = ctx.now ?? Date.now();
  const status = isSet(f.Status) ? String(f.Status) : null;
  const out = [{
    key: "github", title: "From GitHub", note: ctx.fetchedAt ? `fetched ${clock(ctx.fetchedAt)}` : null,
    rows: [
      { key: "Status", label: "Status", value: status, since: status ? sinceText(issue.statusChangedAt) : null },
      { key: "Assignees", label: "Assignees", items: (f.assignees ?? []).map((login) => ({ login, initials: initials(login) })), empty: "None" },
      { key: "Labels", label: "Labels", items: [...(f.labels ?? [])], empty: "None" },
    ],
    // Native links, read from GitHub; the rows (an issue the hub holds, or #n) are model.linksOf's.
    relationships: !!(ctx.parent || issue.links?.length),
  }];
  const c = issue.claim;
  const agent = c ? { text: c.worker, state: ctx.agentState ?? "claim", since: `claimed ${short(c.since, now)} ago` } : null;
  if (agent || ctx.run || ctx.local) out.push({ key: "local", title: "Local", note: "never sent to GitHub", agent, run: !!ctx.run, local: ctx.local ?? null });
  if (ctx.agents?.length) out.push({ key: "agents", rows: ctx.agents });
  return out;
}

/** ctx: { bp, h, meta?, parent?, agents?, local?, now?, fetchedAt?, agentState?, run? } */
export function issueView(issue, ctx) {
  const { bp, h } = ctx;
  const layout = bp === "board" ? "sidebar" : "single";
  const order = layout === "sidebar"
    ? { head: ["title", "meta"], scroll: ["notices", "description", "subIssues", "timeline"], side: ["properties"], pinned: ["note"] }
    : { head: ["title", "meta"], scroll: ["notices", "properties", "description", "subIssues", "timeline"], side: [], pinned: ["note"] };
  const repo = ctx.meta?.repo;
  return {
    layout, sections: properties(issue, ctx), notices: [], order,
    fieldsCollapsed: h < 420 && layout !== "sidebar",
    editable: false,
    openOnGitHub: issueUrl(repo, issue),
  };
}

/** The issue on github.com, or null (no repo yet, or a hub-born issue). The header's "Open on GitHub", g, the row menu
 *  and Copy link all use it, so the tested value is the one opened. */
export function issueUrl(repo, issue) {
  return repo && issue?.number != null ? `https://github.com/${repo}/issues/${issue.number}` : null;
}
