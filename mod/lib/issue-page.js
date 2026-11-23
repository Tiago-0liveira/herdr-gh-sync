// The issue view model, as on GitHub (pane-design.md §8 "Issue view sections (v2)" and
// "Issue view layout and timeline (v2.1)"): the properties in GitHub's sidebar order with no
// "None" rows, and the page order head → scroll (→ side) → pinned composer.
import { prLines, prView } from "./pr.js";
import { errorRetry, fieldLabel, short } from "./format.js";

const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);
const isSet = (v) => !(v == null || v === "" || (Array.isArray(v) && !v.length));
/** Project fields after Status, in GitHub's order; Worker only when claimed. */
const PROJECT_ROWS = ["Priority", "Size", "Estimate", "Iteration", "Start date", "Target date"];
const ROW_LABEL = { "Start date": "Start", "Target date": "Target" };

function markOf(issue, key) {
  const s = issue.sync;
  if (s.errors.some((e) => e.field === key)) return "error";
  if (s.conflicts.some((c) => c.field === key)) return "conflict";
  if (s.pendingFields.includes(key)) return "pending";
  return null;
}

const row = (issue, key, extra = {}) => ({ key, label: ROW_LABEL[key] ?? fieldLabel(key), value: isSet(issue.fields[key]) ? String(issue.fields[key]) : null, mark: markOf(issue, key), empty: false, ...extra });

function projectBox(issue, ctx) {
  const f = issue.fields;
  const metaNames = new Set((ctx.meta?.fields ?? []).map((x) => x.name));
  const rows = [row(issue, "Status")];
  for (const k of PROJECT_ROWS) if (isSet(f[k])) rows.push(row(issue, k));
  if (isSet(f.Worker)) rows.push(row(issue, "Worker", { age: issue.claim?.since && ctx.now ? short(issue.claim.since, ctx.now) : null }));
  const empty = PROJECT_ROWS.filter((k) => !isSet(f[k]) && metaNames.has(k));
  if (ctx.showAllFields) for (const k of empty) rows.push({ ...row(issue, k), value: "Add…", empty: true });
  return { key: "project", title: ctx.meta?.project?.title ?? "Project", rows, more: !ctx.showAllFields && empty.length > 0 };
}

/** GitHub's sidebar sections, in its order. ctx: { meta, parent, now, showAllFields } */
export function properties(issue, ctx = {}) {
  const f = issue.fields;
  const out = [
    { key: "assignees", items: (f.assignees ?? []).map((login) => ({ login, initials: initials(login) })), empty: "No one assigned", mark: markOf(issue, "assignees") },
    { key: "labels", items: [...(f.labels ?? [])], empty: "None yet", mark: markOf(issue, "labels") },
  ];
  if (isSet(f.issueType)) out.push({ key: "type", value: String(f.issueType), mark: markOf(issue, "issueType") });
  out.push(projectBox(issue, ctx));
  if (isSet(f.milestone)) out.push({ key: "milestone", value: String(f.milestone), mark: markOf(issue, "milestone") });
  if (ctx.parent || issue.links?.length) out.push({ key: "relationships" });
  if (ctx.agents?.length) out.push({ key: "agents", rows: ctx.agents });
  const prs = (issue.prs ?? []).map((pr) => ({ ...pr, view: prView(pr), lines: prLines(pr) }));
  if (prs.length || ctx.local) out.push({ key: "development", prs, local: ctx.local ?? null });
  return out;
}

/** ctx: { bp, h, meta?, parent?, now?, showAllFields?, stale?, connection? } */
export function issueView(issue, ctx) {
  const { bp, h } = ctx;
  const layout = bp === "board" ? "sidebar" : "single";
  const notices = [
    ...issue.sync.conflicts.map((c) => ({ kind: "conflict", field: c.field, heading: `${fieldLabel(c.field)}: the hub's value won`, ghValue: c.ghValue, detectedAt: c.detectedAt, commentId: c.commentId })),
    ...issue.sync.errors.map((e) => ({ kind: "error", field: e.field, heading: `${fieldLabel(e.field)} didn't reach GitHub`, reason: e.message, retry: errorRetry(e) })),
    ...(ctx.stale ? [{ kind: "stale", ...ctx.stale }] : []),
  ];
  const order = layout === "sidebar"
    ? { head: ["title", "meta"], scroll: ["notices", "description", "subIssues", "timeline"], side: ["properties", "sync"], pinned: ["composer"] }
    : { head: ["title", "meta"], scroll: ["notices", "properties", "description", "subIssues", "timeline"], side: [], pinned: ["composer"] };
  return {
    layout, sections: properties(issue, ctx), notices, order,
    sidebarSync: layout === "sidebar", fieldsCollapsed: h < 420 && layout !== "sidebar",
    composer: bp === "narrow" ? "line" : h < 420 ? "row" : "full",
    editable: ctx.connection !== "unreachable",
  };
}
