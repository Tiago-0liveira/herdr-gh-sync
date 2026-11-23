// View models: plain data that mod/ui draws one to one (pane-design.md §5, §6, §8).
// Nothing here knows the theme; colors are picked in mod/ui from tokens.js.
import { BOARD_SORT } from "./sort.js";
import { fitRow } from "./layout.js";
import { settingsModel } from "./settings.js";
import { agentStack, stackTooltip } from "./issue-agents.js";
import { ago, clock, errorRetry, fieldLabel, issueId, pausedBanner, short, syncMeta } from "./format.js";

/** Rough text width at a size: wide (CJK, emoji) characters count double. */
export function textW(s, px = 11) {
  let n = 0;
  for (const ch of String(s ?? "")) n += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1;
  return Math.ceil(n * px * 0.6);
}

const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);
const workerOf = (i) => i.claim?.worker ?? i.fields.Worker ?? null;
const ageOf = (i, now) => short(i.statusChangedAt ?? i.updatedAt, now);
const syncOf = (i) => (i.sync.state === "error" ? { syncGlyph: null, errorPill: true } : { syncGlyph: i.sync.state, errorPill: false });
const hubBorn = (i) => i.number == null;

/** The collapsed agent stack in the Worker chip's place, when Herdr sees one of the issue's agents here (spec 2026-11-23 §4). */
function agentsPart(rows, worker) {
  if (!rows?.length) return null;
  const stack = agentStack(rows, "one");
  // The stack takes the Worker chip's place, so the claim's name moves to its tooltip.
  return { key: "agents", stack, tip: `${worker ? `${worker} · ` : ""}${stackTooltip(rows)}`, w: 18 + (stack.count ? 14 : 0) };
}

/** The 5 px dot's tone from the most urgent agent status (null: a claim with no agent here, as v2.5). */
export function dotTone(workerTone) {
  if (workerTone == null) return "working";
  return workerTone === "blocked" ? "blocked" : workerTone === "working" ? "working" : workerTone === "idle" ? "muted" : "dim";
}

function workerPart(i, agent, rows) {
  const ap = agentsPart(rows, workerOf(i));
  if (ap) return ap;
  const w = workerOf(i);
  if (!w) return null;
  return { key: "worker", text: w, state: agent?.status ?? "claim", w: textW(w) + 19 };
}

const runOf = (ctx) => ctx.run ?? null;
const runBits = (ctx) => { const r = runOf(ctx); return { run: r ? { segs: r.segs, blocked: r.blocked } : null, needsYou: !!r?.blocked }; };
const stepText = (ctx) => runOf(ctx)?.text ?? ctx.starting ?? null;
/** The ▶ Start button on a Ready, unclaimed row or card: shown while it is hovered or selected (ctx.startable from startAllowed). */
const showStart = (ctx) => !!ctx.startable && (!!ctx.hovered || !!ctx.selected);

/** One row of the stacked board. ctx: { bp, width, agent, now, progress?, parent?, fresh?, selected? } */
export function rowView(issue, ctx) {
  const { bp, width, agent = null, now } = ctx;
  const f = issue.fields, id = issueId(issue), wide = bp === "wide" || bp === "board";
  const base = { id: issue.id, idText: id, title: f.title ?? "", closed: f.state === "CLOSED", ...syncOf(issue), fresh: !!ctx.fresh, selected: !!ctx.selected , showStart: showStart(ctx) };
  const agents = ctx.agents ?? [];
  const claimed = !!workerOf(issue) || agents.length > 0;
  const workerTone = agents.length ? agents[0].status : null;
  if (bp === "narrow") {
    return { ...base, lines: 1, line1: ["id", ...(claimed ? ["workerDot"] : []), "title", "sync"], line2: [], ...runBits(ctx), workerDot: claimed, workerTone, avatar: null, dropped: [], age: null };
  }
  const parts = [];
  if (!wide) parts.push({ key: "id", text: id, w: textW(id) });
  const wp = workerPart(issue, agent, agents);
  if (wp) parts.push(wp);
  const step = stepText(ctx);
  if (step) parts.push({ key: "step", text: step, w: textW(step) + 8 });
  const chips = ctx.reviews ?? [];
  if (chips.length) parts.push({ key: "review", chips, w: chips.reduce((n, c) => n + textW(c.text) + 14, 0) });
  if (f.Priority) parts.push({ key: "priority", text: f.Priority, p0: f.Priority === "P0", w: textW(f.Priority) });
  if (ctx.progress?.total) parts.push({ key: "progress", text: `${ctx.progress.done}/${ctx.progress.total}`, ...ctx.progress, w: 26 + textW("0/0") });
  if (f.Size) parts.push({ key: "size", text: f.Size, w: textW(f.Size) + 10 });
  if (wide && f.labels?.length) {
    const items = f.labels.slice(0, 2), more = f.labels.length - items.length;
    parts.push({ key: "labels", items, more, w: items.reduce((n, l) => n + textW(l) + 14, 0) + (more ? textW(`+${more}`) : 0) });
  }
  if (wide && ctx.parent) { const text = `↳ ${ctx.parent.id} ${ctx.parent.title}`; parts.push({ key: "parent", text, w: Math.min(textW(text), 140) }); }
  const available = width - 58; // list px8×2, row px8×2, avatar 16, gap 10
  const fit = fitRow(bp, parts, available);
  const line2 = fit.shown.filter((k) => k !== "workerDot").map((k) => { const { w, ...p } = parts.find((x) => x.key === k); return p; });
  if (hubBorn(issue)) line2.push({ key: "note", text: "not on GitHub yet" });
  const as = f.assignees ?? [];
  return {
    ...base, ...runBits(ctx), lines: 2, line1: wide ? ["id", "title", "age", "sync"] : ["title", "sync"], line2,
    workerDot: fit.shown.includes("workerDot"), workerTone, avatar: { initials: initials(as[0]) }, dropped: fit.dropped, age: wide ? ageOf(issue, now) : null,
  };
}

/** A boxed card in board-columns mode. */
export function cardView(issue, ctx) {
  const f = issue.fields;
  const meta = [{ key: "id", text: issueId(issue) }];
  if (f.Priority) meta.push({ key: "priority", text: f.Priority, p0: f.Priority === "P0" });
  if (f.Size) meta.push({ key: "size", text: f.Size });
  const sk = (ctx.sort ?? BOARD_SORT).key;
  const at = sk === "updated" ? issue.updatedAt : sk === "created" ? issue.createdAt : null;
  if (at == null || !Number.isFinite(Date.parse(at))) meta.push({ key: "age", text: `⟶ ${ageOf(issue, ctx.now)}` });
  else if (sk === "updated") meta.push({ key: "age", text: `updated ${short(issue.updatedAt, ctx.now)}`, sorted: true });
  else if (sk === "created") meta.push({ key: "age", text: `created ${short(issue.createdAt, ctx.now)}`, sorted: true });
  else meta.push({ key: "age", text: `⟶ ${ageOf(issue, ctx.now)}` });
  const bottom = [{ key: "avatar", initials: initials((f.assignees ?? [])[0]) }];
  const wp = workerPart(issue, ctx.agent, ctx.agents);
  if (wp) { const { w, ...p } = wp; bottom.push(p); }
  if (ctx.progress?.total) bottom.push({ key: "progress", text: `${ctx.progress.done}/${ctx.progress.total}`, ...ctx.progress });
  if (f.labels?.length) bottom.push({ key: "label", text: f.labels[0] });
  const r = runOf(ctx);
  return { id: issue.id, idText: issueId(issue), title: f.title ?? "", closed: f.state === "CLOSED", meta, bottom, progress: r ? { segs: r.segs, text: r.text } : null, reviews: ctx.reviews ?? [], needsYou: !!r?.blocked, ...syncOf(issue), fresh: !!ctx.fresh, selected: !!ctx.selected, showStart: showStart(ctx), note: hubBorn(issue) ? "not on GitHub yet" : null };
}

export function sectionView(section, { folded, doneBadge = 0 }) {
  const done = section.status === "Done";
  return {
    key: section.status ?? "__none", label: section.status ?? "No Status", status: section.status, color: section.color, count: section.count, folded,
    badge: done && folded && doneBadge > 0 ? `+${doneBadge}` : null,
    note: done && folded ? `${section.count} done · show` : null,
    empty: !folded && section.count === 0 ? "No issues" : null,
  };
}

/** Which header pieces show. */
export function headerView({ view, bp, h, filtersActive = 0, sync, connection, split = false, boardButton = false }) {
  let icons;
  const tab = boardButton ? ["boardTab"] : [];
  if (view.kind === "issue") icons = split ? ["sync", "more"] : ["back", "sync", "openBeside", "more"];
  else if (view.kind === "settings") icons = ["back"];
  else if (bp === "board") icons = ["agents", ...tab, "plus", "settings"];
  else if (bp === "wide") icons = [...tab, "plus", "settings"];
  else icons = [...(bp === "narrow" || h < 260 ? ["search"] : []), "filter", ...tab, "plus", "settings"];
  return {
    icons, filterCount: filtersActive, connection,
    cycle: !sync ? "none" : h < 420 ? "dot" : "strip",
    errorCount: sync?.errors?.length ?? 0,
  };
}

const PAUSED_WHY = {
  unreachable: "GitHub isn't answering. Edits still save to the hub and go out in order when it's back.",
  budget: "GitHub budget is low; edits still save to the hub and go out in order when it's back.",
};

/** Banners in order; hub unreachable hides the paused one (the pane can't know). */
export function bannerView(sync, connection, h, { copyAt = null, retryIn = null } = {}) {
  const oneLine = h < 420;
  if (connection === "unreachable") {
    return [{ kind: "unreachable", oneLine, line1: "Can't reach the hub", line2: `${copyAt ? `Showing the copy from ${clock(copyAt)}. ` : ""}Editing is off until it answers.`, retry: retryIn != null ? `Reconnecting · next try in ${retryIn} s` : "Reconnecting" }];
  }
  if (sync?.paused) return [{ kind: "paused", oneLine, line1: pausedBanner(sync), line2: PAUSED_WHY[sync.paused.reason] ?? PAUSED_WHY.unreachable }];
  return [];
}

// The issue view model lives in issue-page.js (properties as on GitHub, page order, notices).
export { issueView } from "./issue-page.js";

/** What the pane body shows. The settings view works signed out; a kept snapshot shows through unreachable. */
export function screenFor({ connection, hasSnapshot, view }) {
  if (view.kind === "settings") return "settings";
  if (connection === "signedOut") return "signedOut";
  if (connection === "refused") return "refused";
  if (!hasSnapshot) return connection === "unreachable" ? "unreachable" : "loading";
  return view.kind === "issue" ? "issue" : "board";
}

/** A board column: Done shows its newest 5 (by statusChangedAt) until expanded. */
export function columnView(section, { expanded = false, sort = BOARD_SORT } = {}) {
  const done = section.status === "Done";
  let issues = section.issues;
  if (done) issues = [...issues].sort((a, b) => Date.parse(b.statusChangedAt ?? b.updatedAt) - Date.parse(a.statusChangedAt ?? a.updatedAt));
  const cut = done && !expanded && issues.length > 5;
  return {
    key: section.status ?? "__none", label: section.status ?? "No Status", status: section.status, color: section.color, count: section.count,
    keep: done && sort.key !== "board" ? "newest finished" : null,
    issues: cut ? issues.slice(0, 5) : issues, more: cut ? `Show ${issues.length - 5} more` : null,
    empty: section.count === 0 ? "No issues" : null, newLabel: `+ New in ${section.status ?? "No Status"}`,
  };
}

// ------------------------------------------------------------------ filters (GET /issues?assignee=&label=&worker=&q=)

const FILTER_KEYS = ["assignee", "label", "worker"];
export const FILTER_KINDS = ["assignee", "label", "worker", "state"];
const labelsOf = (f) => (Array.isArray(f?.label) ? f.label : f?.label ? [f.label] : []);
const isSet = (f, k) => (k === "label" ? labelsOf(f).length > 0 : k === "state" ? !!f?.state && f.state !== "all" : !!f?.[k]);
export const activeFilters = (f) => FILTER_KINDS.filter((k) => isSet(f, k)).length;

const chipText = (k, v) => (k === "assignee" ? (v === "none" ? "Unassigned" : `@${v}`) : k === "worker" && v === "any" ? "Any agent" : v);
export function filterChips(f) {
  return FILTER_KINDS.filter((k) => isSet(f, k)).map((k) => ({ key: k, text: k === "label" || k === "state" ? filterButtonText(k, f) : chipText(k, f[k]) }));
}

// ------------------------------------------------------------------ v2 filter menus (design §8 "Filter bar (v2)")

const STATES = [["all", "All"], ["open", "Open"], ["closed", "Closed"]];
const has = (q, ...xs) => !q || xs.some((x) => x != null && String(x).toLowerCase().includes(q));

/**
 * One filter menu's rows. data: { me, users: GET /users, labels: GET /labels, workers: GET /workers (+ title) };
 * current: the filters; query: the menu's search text. Selected rows come first (selectedCount of them).
 */
export function filterMenu(kind, data, current = {}, query = "") {
  const q = query.trim().toLowerCase();
  let rows, multi = false, search = true;
  if (kind === "assignee") {
    rows = [{ value: "none", text: "Assigned to nobody", on: current.assignee === "none", avatar: null },
      ...(data?.users ?? []).map((u) => ({ value: u.login, text: u.login, on: current.assignee === u.login, avatar: initials(u.login), ...(u.login === data?.me || u.hubUser === data?.me ? { hint: "you" } : {}) }))];
    rows = rows.filter((r) => has(q, r.text));
  } else if (kind === "label") {
    multi = true;
    const on = labelsOf(current);
    rows = [{ value: "none", text: "No labels", on: on.includes("none"), color: null, description: null },
      ...(data?.labels ?? []).map((l) => ({ value: l.name, text: l.name, on: on.includes(l.name), color: l.color ?? null, description: l.description ?? null }))];
    rows = rows.filter((r) => has(q, r.text, r.description));
  } else if (kind === "worker") {
    const ws = [...(data?.workers ?? [])].sort((a, b) => (b.owner === data?.me) - (a.owner === data?.me));
    rows = [{ value: "any", text: "Any agent", on: current.worker === "any" },
      ...ws.map((w) => ({ value: w.worker, text: w.worker, on: current.worker === w.worker, description: `@${w.owner} · #${w.issue}${w.title ? ` ${w.title}` : ""}`, ...(w.owner === data?.me ? { hint: "yours" } : {}) }))];
    rows = rows.filter((r) => has(q, r.text, r.description));
  } else {
    search = false;
    const cur = current.state && current.state !== "all" ? current.state : "all";
    rows = STATES.map(([value, text]) => ({ value, text, on: value === cur }));
  }
  const selected = kind === "state" ? [] : rows.filter((r) => r.on);
  if (selected.length) rows = [...selected, ...rows.filter((r) => !r.on)];
  return { kind, search, multi, rows, selectedCount: selected.length };
}

/** The Label menu's labels: GET /labels when it has any, else /meta's names (no colors yet). */
export function menuLabels(hubLabels, metaLabels) {
  if (Array.isArray(hubLabels) && hubLabels.length) return hubLabels;
  return (metaLabels ?? []).map((l) => (typeof l === "string" ? { name: l, color: null, description: null } : l));
}

/** Row height in a filter menu: 44 for labels and agents (a second line), else 32. */
/** The panel filter bar: search 42 + the buttons row 30 (two rows under 420 px) + the Needs you first row 34 (h28 + pb6), only while someone needs you. */
export const filterBarHeight = (w, needsCount) => 42 + (w < 420 ? 60 : 30) + (needsCount > 0 ? 34 : 0);
export const filterRowH = (kind) => (kind === "label" || kind === "worker" ? 44 : 32);

/** The popup height for a menu: padding 10, header 30, search 36, rows (max 320), separator 9. */
export function filterMenuHeight(menu) {
  return 10 + 30 + (menu.search ? 36 : 0) + Math.min(320, menu.rows.length * filterRowH(menu.kind) + (menu.selectedCount ? 9 : 0));
}

/** A closed filter button's text: the kind when unset, else what's set. */
export function filterButtonText(kind, f = {}) {
  if (kind === "assignee") return !f.assignee ? "Assignee" : f.assignee === "none" ? "Nobody" : `@${f.assignee}`;
  if (kind === "label") {
    const ls = labelsOf(f);
    return !ls.length ? "Label" : ls[0] === "none" ? "No labels" : ls.length === 1 ? ls[0] : `${ls[0]} +${ls.length - 1}`;
  }
  if (kind === "worker") return !f.worker ? "Worker" : f.worker === "any" ? "Any agent" : f.worker;
  return !isSet(f, "state") ? "State" : f.state === "open" ? "Open" : "Closed";
}

/** The four closed buttons: text, whether set, and the avatar or label dots they lead with. */
export function filterButtons(f = {}, data = {}) {
  return FILTER_KINDS.map((kind) => {
    const set = isSet(f, kind), b = { kind, text: filterButtonText(kind, f), set };
    if (set && kind === "assignee") b.avatar = f.assignee === "none" ? null : initials(f.assignee);
    if (set && kind === "label") b.dots = labelsOf(f).filter((l) => l !== "none").slice(0, 3).map((n) => (data.labels ?? []).find((l) => l.name === n)?.color ?? null);
    if (set && kind === "worker") b.icon = "agent";
    return b;
  });
}

/** The popup groups: Assignee (people + Unassigned), Label, Worker (agents on the board + Any agent). */
export function filterGroups(meta, issues, f = {}) {
  const workers = [...new Set(issues.map((i) => i.fields.Worker ?? i.claim?.worker).filter(Boolean))].sort();
  const g = (key, label, values) => ({ key, label, options: values.map((v) => ({ value: v, text: chipText(key, v), on: f[key] === v })) });
  return [
    g("assignee", "Assignee", [...(meta?.assignable ?? []), "none"]),
    g("label", "Label", meta?.labels ?? []),
    g("worker", "Worker", ["any", ...workers]),
  ].map((x) => ({ ...x, options: x.options.map((o) => (o.on ? o : { value: o.value, text: o.text })) }));
}

/** Assignee, Worker, State: one value (picking it again, null or State "all" clears). Label: a toggled AND list. */
export function setFilter(f, key, value) {
  const next = { ...f };
  if (key === "label" && value != null) {
    const cur = labelsOf(f);
    const ls = value === "none" ? (cur.includes("none") ? [] : ["none"]) : cur.includes(value) ? cur.filter((x) => x !== value) : [...cur.filter((x) => x !== "none"), value];
    if (ls.length) next.label = ls; else delete next.label;
    return next;
  }
  if (value == null || next[key] === value || (key === "state" && value === "all")) delete next[key];
  else next[key] = value;
  return next;
}

export const isEmptyResult = (sections, f) => (activeFilters(f) > 0 || !!f?.q) && sections.every((s) => s.count === 0);

/** A popup's height from what it holds: rows 31, group kickers 27 (+9 separators), search 32, title 27, footnote 30. */
export function popupHeight(spec, max = 420) {
  const groups = spec.groups ?? [];
  const multi = groups.length > 1;
  let h = 10 + (spec.search ? 32 : 0) + (spec.title ? 27 : 0) + (spec.footnote ? 30 : 0) + (spec.lines?.length ?? 0) * 24;
  groups.forEach((g, i) => { h += g.options.length * 31 + (multi && g.label ? 27 : 0) + (i > 0 && g.label ? 9 : 0); });
  return Math.min(max, h);
}

// ------------------------------------------------------------------ issue view pieces

const shown = (v) => (v == null || (Array.isArray(v) && !v.length) || v === "" ? "(empty)" : Array.isArray(v) ? v.join(", ") : String(v));

/** "Changed on both sides in one cycle. GitHub had X (12:38); the hub pushed Y." */
export function conflictText(c, issue) {
  return `Changed on both sides in one cycle. GitHub had ${shown(c.ghValue)} (${clock(c.detectedAt)}); the hub pushed ${shown(issue.fields[c.field])}.`;
}

export function issueMeta(issue, { bp, now, parent }) {
  return {
    status: issue.fields.Status ?? null,
    opened: `@${issue.author} opened ${ago(issue.createdAt, now)}`,
    sync: syncMeta(issue, now),
    crumb: (bp === "wide" || bp === "board") && parent ? `sub-issue of ${parent.id} ${parent.title}` : null,
  };
}

/** A comment row: who, when, tags (via hub, pending, Overwritten by hub), whether it's mine. */
export function commentView(c, { me, now, conflictIds = [] }) {
  const overwritten = conflictIds.includes(c.id) || /^Overwritten by hub/.test(c.body ?? "");
  const author = overwritten ? "hub" : c.viaHub && c.hubUser ? c.hubUser : c.author;
  const tags = overwritten ? ["Overwritten by hub"] : [...(c.viaHub ? ["via hub"] : []), ...(c.state === "pending" ? ["pending"] : [])];
  return {
    id: c.id, author, initials: initials(author), tags, overwritten, deleted: !!c.deleted,
    own: !!me && c.hubUser === me && !overwritten, time: ago(c.createdAt, now),
    body: c.deleted ? "Deleted on GitHub" : c.body,
  };
}

// ------------------------------------------------------------------ settings view (§8, v2 in ./settings.js)

/** The Settings v2 view model; ctx as settingsModel's, with the saved filters as `filters`. */
export function settingsView(ctx) {
  return settingsModel({ ...ctx, chips: filterChips(ctx.filters) });
}
