// The issue view model, read-only (pane-design.md "Read-only hub (v3)" → "Issue view, read-only"; the layout
// is §8's "Issue view sections (v2)" and "Issue view layout and timeline (v2.1)"): GitHub's assignees, labels,
// Status and links, then the local agents and branch, and the page order head → scroll (→ side).
// Nothing here edits: the hub only reads GitHub.

const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);
const isSet = (v) => !(v == null || v === "" || (Array.isArray(v) && !v.length));

/** The Project box: Status only (the hub reads no other Project field). */
function projectBox(issue, ctx) {
  const v = issue.fields.Status;
  return { key: "project", title: ctx.meta?.project?.title ?? "Project", rows: [{ key: "Status", label: "Status", value: isSet(v) ? String(v) : null }] };
}

/** The sidebar sections, in GitHub's order. ctx: { meta, parent, agents, local } */
export function properties(issue, ctx = {}) {
  const f = issue.fields;
  const out = [
    { key: "assignees", items: (f.assignees ?? []).map((login) => ({ login, initials: initials(login) })), empty: "No one assigned" },
    { key: "labels", items: [...(f.labels ?? [])], empty: "None yet" },
    projectBox(issue, ctx),
  ];
  // Native links, read from GitHub; the rows (an issue the hub holds, or #n) are model.linksOf's.
  if (ctx.parent || issue.links?.length) out.push({ key: "relationships" });
  if (ctx.agents?.length) out.push({ key: "agents", rows: ctx.agents });
  if (ctx.local) out.push({ key: "development", local: ctx.local });
  return out;
}

/** ctx: { bp, h, meta?, parent?, agents?, local? } */
export function issueView(issue, ctx) {
  const { bp, h } = ctx;
  const layout = bp === "board" ? "sidebar" : "single";
  const order = layout === "sidebar"
    ? { head: ["title", "meta"], scroll: ["notices", "description", "subIssues", "timeline"], side: ["properties"], pinned: [] }
    : { head: ["title", "meta"], scroll: ["notices", "properties", "description", "subIssues", "timeline"], side: [], pinned: [] };
  const repo = ctx.meta?.repo;
  return {
    layout, sections: properties(issue, ctx), notices: [], order,
    fieldsCollapsed: h < 420 && layout !== "sidebar",
    editable: false,
    openOnGitHub: repo && issue.number != null ? `https://github.com/${repo}/issues/${issue.number}` : null,
  };
}
