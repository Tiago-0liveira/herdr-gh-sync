// View models: plain data that mod/ui draws one to one (pane-design.md §5, §6, §8).
// Nothing here knows the theme; colors are picked in mod/ui from tokens.js.
import { fitRow } from "./layout.js";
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

function workerPart(i, agent) {
  const w = workerOf(i);
  if (!w) return null;
  return { key: "worker", text: w, state: agent?.status ?? "claim", w: textW(w) + 19 };
}

/** One row of the stacked board. ctx: { bp, width, agent, now, progress?, parent?, fresh?, selected? } */
export function rowView(issue, ctx) {
  const { bp, width, agent = null, now } = ctx;
  const f = issue.fields, id = issueId(issue), wide = bp === "wide" || bp === "board";
  const base = { id: issue.id, idText: id, title: f.title ?? "", ...syncOf(issue), fresh: !!ctx.fresh, selected: !!ctx.selected };
  const claimed = !!workerOf(issue);
  if (bp === "narrow") {
    return { ...base, lines: 1, line1: ["id", ...(claimed ? ["workerDot"] : []), "title", "sync"], line2: [], workerDot: claimed, avatar: null, dropped: [], age: null };
  }
  const parts = [];
  if (!wide) parts.push({ key: "id", text: id, w: textW(id) });
  const wp = workerPart(issue, agent);
  if (wp) parts.push(wp);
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
    ...base, lines: 2, line1: wide ? ["id", "title", "age", "sync"] : ["title", "sync"], line2,
    workerDot: fit.shown.includes("workerDot"), avatar: { initials: initials(as[0]) }, dropped: fit.dropped, age: wide ? ageOf(issue, now) : null,
  };
}

/** A boxed card in board-columns mode. */
export function cardView(issue, ctx) {
  const f = issue.fields;
  const meta = [{ key: "id", text: issueId(issue) }];
  if (f.Priority) meta.push({ key: "priority", text: f.Priority, p0: f.Priority === "P0" });
  if (f.Size) meta.push({ key: "size", text: f.Size });
  meta.push({ key: "age", text: `⟶ ${ageOf(issue, ctx.now)}` });
  const bottom = [{ key: "avatar", initials: initials((f.assignees ?? [])[0]) }];
  const wp = workerPart(issue, ctx.agent);
  if (wp) { const { w, ...p } = wp; bottom.push(p); }
  if (ctx.progress?.total) bottom.push({ key: "progress", text: `${ctx.progress.done}/${ctx.progress.total}`, ...ctx.progress });
  if (f.labels?.length) bottom.push({ key: "label", text: f.labels[0] });
  return { id: issue.id, idText: issueId(issue), title: f.title ?? "", meta, bottom, ...syncOf(issue), fresh: !!ctx.fresh, selected: !!ctx.selected, note: hubBorn(issue) ? "not on GitHub yet" : null };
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

// Issue view fields: the six key ones first (Worker when set), then the rest.
const KEY_FIELDS = ["assignees", "Priority", "Size", "labels", "Iteration", "parent"];
const MORE_FIELDS = ["milestone", "Start date", "Target date", "Worker", "Created by"];
const ROW_LABEL = { parent: "Parent", Size: "Size" };
const show = (v) => (v == null || (Array.isArray(v) && !v.length) ? null : Array.isArray(v) ? v.join(", ") : String(v));

function fieldRow(issue, key, ctx) {
  const f = issue.fields, s = issue.sync;
  const covers = key === "Size" ? ["Size", "Estimate"] : [key];
  const mark = s.errors.some((e) => covers.includes(e.field)) ? "error" : s.conflicts.some((c) => covers.includes(c.field)) ? "conflict" : s.pendingFields.some((p) => covers.includes(p)) ? "pending" : null;
  let value;
  if (key === "parent") value = ctx.parent ? `${ctx.parent.id} ${ctx.parent.title}` : null;
  else if (key === "Size") value = [f.Size, f.Estimate != null ? `${f.Estimate} pt` : null].filter(Boolean).join(" · ") || null;
  else value = show(f[key]);
  return { key, label: ROW_LABEL[key] ?? fieldLabel(key), value, mark, readOnly: key === "Created by" };
}

/** ctx: { bp, h, expanded?, parent?, stale?, connection? } */
export function issueView(issue, ctx) {
  const { bp, h } = ctx;
  const layout = bp === "board" ? "sidebar" : bp === "wide" ? "twoUp" : "single";
  const workerSet = !!issue.fields.Worker;
  const key = workerSet ? [...KEY_FIELDS, "Worker"] : KEY_FIELDS;
  const more = MORE_FIELDS.filter((k) => !key.includes(k));
  const all = [...key, ...more];
  const showAll = layout !== "single" || ctx.expanded;
  const fields = (showAll ? all : key).map((k) => fieldRow(issue, k, ctx));
  const notices = [
    ...issue.sync.conflicts.map((c) => ({ kind: "conflict", field: c.field, heading: `${fieldLabel(c.field)}: the hub's value won`, ghValue: c.ghValue, detectedAt: c.detectedAt, commentId: c.commentId })),
    ...issue.sync.errors.map((e) => ({ kind: "error", field: e.field, heading: `${fieldLabel(e.field)} didn't reach GitHub`, reason: e.message, retry: errorRetry(e) })),
    ...(ctx.stale ? [{ kind: "stale", ...ctx.stale }] : []),
  ];
  const order = ["title", "meta", "notices", "fields", "description", "subIssues", "links", "prs", "comments", "composer"].filter((s) => !(layout === "sidebar" && s === "fields"));
  return {
    layout, fields, moreFields: showAll ? 0 : more.length, notices, order,
    sidebarSync: layout === "sidebar", fieldsCollapsed: h < 420 && layout !== "sidebar",
    composer: bp === "narrow" ? "line" : h < 420 ? "row" : "full",
    editable: ctx.connection !== "unreachable",
  };
}

/** What the pane body shows. The settings view works signed out; a kept snapshot shows through unreachable. */
export function screenFor({ connection, hasSnapshot, view }) {
  if (view.kind === "settings") return "settings";
  if (connection === "signedOut") return "signedOut";
  if (connection === "refused") return "refused";
  if (!hasSnapshot) return connection === "unreachable" ? "unreachable" : "loading";
  return view.kind === "issue" ? "issue" : "board";
}

/** A board column: Done shows its newest 5 (by statusChangedAt) until expanded. */
export function columnView(section, { expanded = false } = {}) {
  const done = section.status === "Done";
  let issues = section.issues;
  if (done) issues = [...issues].sort((a, b) => Date.parse(b.statusChangedAt ?? b.updatedAt) - Date.parse(a.statusChangedAt ?? a.updatedAt));
  const cut = done && !expanded && issues.length > 5;
  return {
    key: section.status ?? "__none", label: section.status ?? "No Status", status: section.status, color: section.color, count: section.count,
    issues: cut ? issues.slice(0, 5) : issues, more: cut ? `Show ${issues.length - 5} more` : null,
    empty: section.count === 0 ? "No issues" : null, newLabel: `+ New in ${section.status ?? "No Status"}`,
  };
}

// ------------------------------------------------------------------ filters (GET /issues?assignee=&label=&worker=&q=)

const FILTER_KEYS = ["assignee", "label", "worker"];
export const activeFilters = (f) => FILTER_KEYS.filter((k) => f?.[k]).length;

const chipText = (k, v) => (k === "assignee" ? (v === "none" ? "Unassigned" : `@${v}`) : k === "worker" && v === "any" ? "Any agent" : v);
export function filterChips(f) {
  return FILTER_KEYS.filter((k) => f?.[k]).map((k) => ({ key: k, text: chipText(k, f[k]) }));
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

/** One value per group: picking the set value (or null) clears it. */
export function setFilter(f, key, value) {
  const next = { ...f };
  if (value == null || next[key] === value) delete next[key];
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

// ------------------------------------------------------------------ settings view (§8)

const mask = (t) => (t ? `${t.slice(0, 4)}…${t.slice(-4)}` : "—");
const CONN = { live: "Live", connecting: "Connecting", reconnecting: "Reconnecting", unreachable: "Can't reach the hub", refused: "Token refused", signedOut: "Not signed in" };

export function settingsView({ cfg, meta, sync, connection, since, lastEventAt, filters, size, zoom, configPath, now }) {
  const conn = CONN[connection] ?? connection;
  const hub = { title: "Hub", rows: [["URL", cfg?.hubUrl ?? "—"], ["Connection", since && connection === "live" ? `${conn} since ${ago(since, now)}` : conn]] };
  if (!cfg) return [hub, { title: "This pane", rows: [["Config", configPath ?? "~/.config/herdr-gh-sync/config.json"]] }];
  hub.rows.push(["Last event", lastEventAt ? ago(lastEventAt, now) : "none yet"], ["Project", meta ? `${meta.project?.title ?? ""} · ${meta.repo}` : "—"]);
  const token = { title: "Token", rows: [["Signed in as", meta?.me ? `${meta.me.name} (${meta.me.role})` : "—"], ["Token", mask(cfg.token)]] };
  const y = sync;
  const syncS = { title: "Sync", note: "An admin can run a cycle early with hgs sync run", rows: y ? [
    ["Last cycle", y.lastCycle ? `${clock(y.lastCycle.finishedAt)} · ${Math.round(y.lastCycle.durationMs / 100) / 10} s · ${y.lastCycle.points} points` : "none yet"],
    ["Next", y.nextCycleAt ? clock(y.nextCycleAt) : "—"], ["Waiting", String(y.queueLength)], ["Errors", String(y.errors?.length ?? 0)],
    ["GitHub budget", y.budget ? `${y.budget.remaining} / ${y.budget.limit}` : "—"],
  ] : [["Status", "—"]] };
  const pane = { title: "This pane", rows: [["Saved filters", filterChips(filters).map((c) => c.text).join(", ") || "none"], ["Config", configPath ?? "~/.config/herdr-gh-sync/config.json"],
    ...(size ? [["Size", `${Math.round(size.width)} × ${Math.round(size.height)} at zoom ${zoom ?? 1}`]] : [])] };
  return [hub, token, syncS, pane];
}
