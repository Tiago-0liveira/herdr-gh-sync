// View models: plain data that mod/ui draws one to one (pane-design.md §5, §6, §8).
// Nothing here knows the theme; colors are picked in mod/ui from tokens.js.
import { BOARD_SORT } from "./sort.js";
import { fitRow } from "./layout.js";
import { settingsModel } from "./settings.js";
import { agentStack, stackTooltip } from "./issue-agents.js";
import { ago, clock, dayMonth, issueId, pausedBanner, short } from "./format.js";
import { NEEDS_YOU, ARCHIVE, DONE } from "./placement.js";
import { ARCHIVE_PAGE } from "./nav.js";
import { estimate, chooseTotals, EST_LOW, EST_HIGH } from "./usage.js";
import { errorInfo } from "./hubstate.js";

/** Rough text width at a size: wide (CJK, emoji) characters count double. */
export function textW(s, px = 11) {
  let n = 0;
  for (const ch of String(s ?? "")) n += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1;
  return Math.ceil(n * px * 0.6);
}

const initials = (login) => (login ? login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() : null);
const workerOf = (i) => i.claim?.worker ?? null; // the claim names the agent; the hub reads no Worker field
const ageOf = (i, now) => short(i.statusChangedAt ?? i.updatedAt, now);
const finished = (i) => i.statusChangedAt ?? i.closedAt ?? i.updatedAt;
/** Done and Archive cards and rows carry the closed glyph and show when they finished instead of an age. */
const isFinishedCol = (column) => column === DONE || column === ARCHIVE;
const finishedText = (i, column) => (column === DONE ? clock(finished(i)) : dayMonth(finished(i)));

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
  const closedGlyph = isFinishedCol(ctx.column);
  const ask = ctx.ask ?? null; // asks.js askCard: the compact Needs you content (no controls)
  const base = { id: issue.id, idText: id, title: f.title ?? "", closed: f.state === "CLOSED", closedGlyph, ask, fresh: !!ctx.fresh, selected: !!ctx.selected, showStart: showStart(ctx) };
  const agents = ctx.agents ?? [];
  const claimed = !!workerOf(issue) || agents.length > 0;
  const workerTone = agents.length ? agents[0].status : null;
  const pulse = (bits) => ({ ...bits, needsYou: ask ? ask.live : bits.needsYou });
  if (bp === "narrow") {
    return { ...base, lines: 1, line1: ["id", ...(claimed ? ["workerDot"] : []), "title"], line2: [], ...pulse(runBits(ctx)), workerDot: claimed, workerTone, avatar: null, dropped: [], age: null };
  }
  if (ask) {
    // Three lines (70 px): title + kind pill; id · Worker chip · step · Status; the question's first line + "N options".
    const wp = workerPart(issue, agent, agents), step = stepText(ctx);
    const line2 = [{ key: "id", text: id }, ...(wp ? [(({ w, ...p }) => p)(wp)] : []), ...(step ? [{ key: "step", text: step }] : [])];
    return { ...base, ...pulse(runBits(ctx)), lines: 3, line1: ["title", "pill"], line2, status: { text: f.Status ?? "No Status", color: ctx.statusColor ?? "GRAY" },
      workerDot: false, workerTone, avatar: null, dropped: [], age: null };
  }
  const parts = [];
  if (!wide) parts.push({ key: "id", text: id, w: textW(id) });
  const wp = workerPart(issue, agent, agents);
  if (wp) parts.push(wp);
  const step = stepText(ctx);
  if (step) parts.push({ key: "step", text: step, w: textW(step) + 8 });
  const chips = ctx.reviews ?? [];
  if (chips.length) parts.push({ key: "review", chips, w: chips.reduce((n, c) => n + textW(c.text) + 14, 0) });
  if (ctx.progress?.total) parts.push({ key: "progress", text: `${ctx.progress.done}/${ctx.progress.total}`, ...ctx.progress, w: 26 + textW("0/0") });
  if (wide && f.labels?.length) {
    const items = f.labels.slice(0, 2), more = f.labels.length - items.length;
    parts.push({ key: "labels", items, more, w: items.reduce((n, l) => n + textW(l) + 14, 0) + (more ? textW(`+${more}`) : 0) });
  }
  if (wide && ctx.parent) { const text = `↳ ${ctx.parent.id} ${ctx.parent.title}`; parts.push({ key: "parent", text, w: Math.min(textW(text), 140) }); }
  const available = width - 58; // list px8×2, row px8×2, avatar 16, gap 10
  const fit = fitRow(bp, parts, available);
  const line2 = fit.shown.filter((k) => k !== "workerDot").map((k) => { const { w, ...p } = parts.find((x) => x.key === k); return p; });
  const as = f.assignees ?? [];
  return {
    ...base, ...runBits(ctx), lines: 2, line1: wide ? ["id", "title", "age"] : ["title"], line2,
    workerDot: fit.shown.includes("workerDot"), workerTone, avatar: { initials: initials(as[0]) }, dropped: fit.dropped,
    age: wide ? (closedGlyph ? finishedText(issue, ctx.column) : ageOf(issue, now)) : null,
  };
}

/** A boxed card in board-columns mode. */
export function cardView(issue, ctx) {
  const f = issue.fields;
  const meta = [{ key: "id", text: issueId(issue) }];
  const sk = (ctx.sort ?? BOARD_SORT).key;
  const at = sk === "updated" ? issue.updatedAt : sk === "created" ? issue.createdAt : null;
  const ask = ctx.ask ?? null, closedGlyph = isFinishedCol(ctx.column);
  if (ask) meta.push({ key: "status", text: f.Status ?? "No Status", color: ctx.statusColor ?? "GRAY" }); // the Status it has on GitHub
  else if (closedGlyph) meta.push({ key: "age", text: finishedText(issue, ctx.column) });
  else if (at == null || !Number.isFinite(Date.parse(at))) meta.push({ key: "age", text: `⟶ ${ageOf(issue, ctx.now)}` });
  else if (sk === "updated") meta.push({ key: "age", text: `updated ${short(issue.updatedAt, ctx.now)}`, sorted: true });
  else if (sk === "created") meta.push({ key: "age", text: `created ${short(issue.createdAt, ctx.now)}`, sorted: true });
  else meta.push({ key: "age", text: `⟶ ${ageOf(issue, ctx.now)}` });
  const bottom = [{ key: "avatar", initials: initials((f.assignees ?? [])[0]) }];
  const wp = workerPart(issue, ctx.agent, ctx.agents);
  if (wp) { const { w, ...p } = wp; bottom.push(p); }
  if (ctx.progress?.total) bottom.push({ key: "progress", text: `${ctx.progress.done}/${ctx.progress.total}`, ...ctx.progress });
  if (f.labels?.length && !ask) bottom.push({ key: "label", text: f.labels[0] });
  const r = runOf(ctx);
  return { id: issue.id, idText: issueId(issue), title: f.title ?? "", closed: f.state === "CLOSED", closedGlyph, ask, meta, bottom, progress: r ? { segs: r.segs, text: r.text } : null, reviews: ctx.reviews ?? [], needsYou: ask ? ask.live : !!r?.blocked, fresh: !!ctx.fresh, selected: !!ctx.selected, showStart: showStart(ctx) };
}

const markOf = (key) => (key === NEEDS_YOU ? "needsYou" : key === ARCHIVE ? "archive" : "status");

/**
 * A stacked section's header (pane-design v3 "Panel"). Needs you never folds; at 0 it is one quiet line (a hollow
 * dot, "nothing waiting"). Done says "today". Archive has its icon and folds. A Status section notes how many of its
 * issues sit in Needs you (inNeeds). `tag`: the local tag shows.
 */
export function sectionView(section, { folded = false, inNeeds = 0 } = {}) {
  const key = section.key ?? section.status ?? "__none", mark = markOf(key), needs = mark === "needsYou";
  const isFolded = needs ? false : !!folded, none = section.count === 0;
  const note = needs ? (none ? "nothing waiting" : null) : key === DONE ? "today" : mark === "status" && inNeeds > 0 ? `+${inNeeds} in Needs you` : null;
  return {
    key, label: section.label ?? section.status ?? "No Status", status: section.status ?? null, color: section.color ?? null, count: section.count,
    mark, local: !!section.local, tag: needs || (mark === "archive" && !isFolded), foldable: !needs, folded: isFolded, hollow: needs && none, note,
    empty: needs || isFolded || !none ? null : key === DONE ? "Nothing finished today" : "No issues",
  };
}

/** Which header pieces show. */
export function headerView({ view, bp, h, filtersActive = 0, sync, connection, split = false, boardButton = false }) {
  let icons;
  const tab = boardButton ? ["boardTab"] : [];
  if (view.kind === "issue") icons = split ? ["github", "more"] : ["back", "github", "openBeside", "more"];
  else if (view.kind === "settings") icons = ["back"];
  else if (bp === "board") icons = ["agents", ...tab, "settings"];
  else if (bp === "wide") icons = [...tab, "settings"];
  else icons = [...(bp === "narrow" || h < 260 ? ["search"] : []), "filter", ...tab, "settings"];
  return { icons, filterCount: filtersActive, connection, cycle: !sync ? "none" : h < 420 ? "dot" : "strip" };
}

/** pane-design v3 "Fetch: strip, banners, Settings": the board keeps what it last read. */
const PAUSED_WHY = {
  unreachable: (at) => `GitHub isn't answering. The board shows what it had at ${at}. Needs you and local notes still work.`,
  budget: (at) => `GitHub budget is low; the board shows what it had at ${at}. Needs you and local notes still work.`,
};

/**
 * Banners in order; hub unreachable hides the paused one (the pane can't know). v4 (o.hub: hubstate.js paneState):
 * the paused banner has numbers and a "GitHub usage" link; an error over a stored board is a blocked banner with one button.
 */
export function bannerView(sync, connection, h, { copyAt = null, retryIn = null, hub = null, login = null, repo = null, hasStored = true } = {}) {
  const oneLine = h < 420;
  if (hub && connection !== "unreachable") return hubBanners(sync, hub, { oneLine, login, repo, hasStored });
  if (connection === "unreachable") {
    return [{ kind: "unreachable", oneLine, line1: "Can't reach the hub", line2: `${copyAt ? `Showing the copy from ${clock(copyAt)}. ` : ""}Replies, Done and notes are off until it answers. Go to terminal still works.`, retry: retryIn != null ? `Reconnecting · next try in ${retryIn} s` : "Reconnecting" }];
  }
  if (sync?.paused) return [{ kind: "paused", oneLine, line1: pausedBanner(sync), line2: (PAUSED_WHY[sync.paused.reason] ?? PAUSED_WHY.unreachable)(clock(sync.paused.since)) }];
  return [];
}

function hubBanners(sync, hub, { oneLine, login, repo, hasStored }) {
  const shown = sync?.lastCycle?.finishedAt ?? null;
  if (hub.state === "paused") {
    const until = sync?.pausedUntil ?? sync?.account?.resetAt ?? null, a = sync?.account;
    const left = a ? `${login ? `@${login}` : "Your login"} has ${a.remaining.toLocaleString("en-US")} of ${(a.limit ?? 5000).toLocaleString("en-US")} left this hour. ` : "";
    return [{ kind: "paused", oneLine, line1: `GitHub points are low: hubs paused${until ? ` until ${clock(until)}` : ""}`,
      line2: `${left}${shown ? `The board shows what it had at ${clock(shown)}. ` : ""}Needs you and local notes still work.`, link: { text: "GitHub usage", tab: "usage" } }];
  }
  if (hub.state === "error" && hasStored && hub.error?.cause !== "unreachable_hub") {
    const e = errorInfo(hub.error?.cause, { repo, login, message: hub.error?.message ?? null, copyAt: shown });
    return [{ kind: "error", oneLine, icon: e.icon, line1: e.heading, line2: e.text, button: e.buttons[0] ?? null }];
  }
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

export { ARCHIVE_PAGE }; // one value, from nav.js shownRows

/**
 * A board column (pane-design v3 "Board tab"). The issues arrive sorted (model.sections). Needs you folds itself at
 * 0 and never by hand; Archive folds by the saved choice (`folded`) and shows `shown` (10 at a time) when open; Done
 * shows all of today's with "· today" and the way to Archive (archiveCount). inNeeds: this Status's issues in Needs you.
 */
export function columnView(section, { folded = false, shown = ARCHIVE_PAGE, inNeeds = 0, archiveCount = 0, sort = BOARD_SORT } = {}) {
  const key = section.key ?? section.status ?? "__none", mark = markOf(key), needs = mark === "needsYou", archive = mark === "archive", done = key === DONE;
  const none = section.count === 0;
  const isFolded = needs ? none : archive ? !!folded : false;
  const cut = archive && !isFolded && section.issues.length > shown;
  return {
    key, label: section.label ?? section.status ?? "No Status", status: section.status ?? null, color: section.color ?? null, count: section.count,
    mark, local: !!section.local, tag: needs || (archive && !isFolded), foldable: archive, folded: isFolded, hollow: needs && none,
    foldedText: isFolded ? (needs ? "Nothing waiting" : "Show") : null,
    today: done, keep: done && sort.key !== "board" ? "newest finished" : null,
    needsLine: mark === "status" && inNeeds > 0 ? `${inNeeds} in Needs you` : null,
    earlier: done && archiveCount > 0 ? `${archiveCount} earlier in Archive ›` : null,
    issues: isFolded ? [] : cut ? section.issues.slice(0, shown) : section.issues,
    more: cut ? `Show ${section.issues.length - shown} more` : null,
    empty: isFolded || !none ? null : done ? "Nothing finished today" : "No issues",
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

/** The panel filter bar: search 42 + the buttons row 30 (two rows under 420 px). */
export const filterBarHeight = (w) => 42 + (w < 420 ? 60 : 30);
/** Row height in a filter menu: 44 for labels and agents (a second line), else 32. */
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
  const workers = [...new Set(issues.map((i) => i.claim?.worker).filter(Boolean))].sort();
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

export function issueMeta(issue, { bp, now, parent }) {
  return {
    status: issue.fields.Status ?? null,
    opened: `@${issue.author} opened ${ago(issue.createdAt, now)}`,
    crumb: (bp === "wide" || bp === "board") && parent ? `sub-issue of ${parent.id} ${parent.title}` : null,
  };
}

/**
 * A timeline row: who, when, and the local tag on a hub-only note (nothing in the pane edits or deletes one).
 * A local question is drawn as a question (pane-design v3 "Timeline"): open while the flag waits on it ("Waiting for
 * you"), else "Answered", with its options as chips; a local answer is drawn as an answer. ctx.open: open question ids.
 */
export function commentView(c, { now, open = new Set() }) {
  const local = !!c.local, question = local && c.kind === "question", answer = local && c.kind === "answer";
  const isOpen = question && open.has(c.id);
  return {
    id: c.id, author: c.author, initials: initials(c.author), tags: local ? ["local"] : [], ...(local ? { tag: "local" } : {}), local, kind: c.kind ?? null,
    question, answer, ...(question ? { options: c.options ?? [], open: isOpen, pill: isOpen ? "Waiting for you" : "Answered" } : {}),
    deleted: !!c.deleted, time: ago(c.createdAt, now), body: c.deleted ? "Deleted on GitHub" : c.body,
  };
}

// ------------------------------------------------------------------ settings view (§8, v2 in ./settings.js)

/** The Settings v2 view model; ctx as settingsModel's, with the saved filters as `filters`. */
export function settingsView(ctx) {
  return settingsModel({ ...ctx, chips: filterChips(ctx.filters) });
}

// ------------------------------------------------------------------ v4: per-repo hubs (pane-design v4; spec §5, §6)

const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
const projectValue = (p) => ({ id: p.id, number: p.number ?? null, title: p.title ?? null });

/** "owner/name" → { owner: "owner/", name, full }: the owner and the slash in sec, the name in the row's weight. */
export function repoTitle(repo) {
  const s = String(repo ?? ""), i = s.indexOf("/");
  return i < 0 ? { owner: "", name: s, full: s } : { owner: s.slice(0, i + 1), name: s.slice(i + 1), full: s };
}

const NOT_SYNCED = { new: "· not synced", off: "· off", never: "· off" };
/** The panel header (design "Hub states"): the repo as the title, "· 14 open", or why it isn't synced; "Issues" with no repo. */
export function panelTitle({ state, repo = null, openCount = null, hasStored = false } = {}) {
  if (!repo || state === "notRepo" || state === "otherMachine") return { title: "Issues", subtitle: null, boardButton: false };
  const title = repoTitle(repo);
  if (NOT_SYNCED[state]) return { title, subtitle: NOT_SYNCED[state], boardButton: false };
  if (state === "error" && !hasStored) return { title, subtitle: "· error", boardButton: false };
  return { title, subtitle: openCount != null ? `· ${openCount} open` : null, boardButton: true };
}

/** The Board tab's row 1: the repo, "<Project> · 14 open" (or "No Project", "no Project yet" while the picker waits), its GitHub button. */
export function boardTitleView({ repo, project, openCount = 0, picking = false, state = "live" } = {}) {
  const title = repoTitle(repo);
  if (NOT_SYNCED[state]) return { title, count: "off", github: null };
  const named = project && typeof project === "object" && project.title;
  const lead = named ? project.title : picking ? "no Project yet" : "No Project";
  return { title, count: `${lead} · ${openCount} open`, github: named ? "Project on GitHub" : "Issues on GitHub" };
}

/** The points note's text parts: "GitHub points" strong, the Settings link last. */
function pointsNote(lead, mid, link) {
  return [{ text: lead }, { text: "GitHub points", strong: true }, { text: mid }, { text: link, link: "usage" }];
}

// ---- the Choose repos dialog

const projectLine = (r, picks, login, failed) => {
  if (r.readable == null) return failed ? { kind: "failed", text: "Couldn't ask GitHub about this repo." } : { kind: "asking", text: "Asking GitHub about this repo…" };
  if (r.readable === false) return { kind: "denied", text: `${login ? `@${login}` : "Your login"} can't read this repo on GitHub. Ask its owner for access.` };
  const ps = r.projects ?? [];
  if (ps.length === 1) return { kind: "one", pre: "Status columns from ", name: ps[0].title, number: `#${ps[0].number}` };
  if (ps.length >= 2 && ps.length <= 4) {
    return { kind: "pick", pre: `${ps.length} Projects:`, post: "or pick later in the pane",
      buttons: ps.map((p, i) => ({ key: String(i + 1), id: p.id, title: p.title, number: `#${p.number}`, picked: picks[r.repo] === p.id })) };
  }
  if (ps.length >= 5) return { kind: "many", text: `${ps.length} Projects: pick in the pane` };
  return { kind: "none", text: "No Project: the board shows Open, Done and Archive" };
};

/**
 * The first-run dialog (design "First run: Choose repos"). scan: `hgs repos scan --json` (rows with no `readable` yet are
 * still being asked); picks: { repo: projectId }; switches: { repo: true }; cursor: the row index; spaces: spaces.js
 * spaceRepos (chips and the Spaces that can't sync; alias `rows`); local: spaces.js reposOf (the rows before a scan);
 * error: the scan's failure (rows say so, the hint shows it, `retry` offers a rescan); busy: turning on; sleepAfterMin for the note.
 */
export function reposDialogView({ scan, picks = {}, switches = {}, cursor = 0, spaces, rows: spaceRows = [], local = [], error = null, busy = false, sleepAfterMin = 30 } = {}) {
  spaces = spaces ?? spaceRows;
  // Before the scan answers: the repos found from the git remotes (spaces.js reposOf), every row still asking.
  const list = scan?.repos ?? local.map((g) => ({ repo: g.repo, spaces: (g.spaces ?? []).map((x) => (typeof x === "string" ? x : x.name)) }));
  const login = scan?.login ?? null;
  const failed = !!error && !scan;
  const spaceNames = (r) => r.spaces ?? spaces.filter((x) => x.kind === "repo" && x.repo === r.repo).map((x) => x.name);
  const rows = list.map((r, i) => {
    const asking = r.readable == null, denied = r.readable === false, disabled = asking || denied;
    const on = !disabled && !!switches[r.repo];
    const est = estimate(null, { measuredPerHour: r.measuredPerHour ?? null, on });
    return {
      repo: r.repo, ...(({ owner, name }) => ({ owner, name }))(repoTitle(r.repo)), chips: spaceNames(r), on, disabled, asking, denied, cursor: i === cursor,
      project: projectLine(r, picks, login, failed),
      estimate: asking ? { ...est, text: "…" } : denied ? { text: "–", sub: "", muted: true, low: 0, high: 0 } : est,
    };
  });
  const spaceCount = rows.reduce((n, r) => n + r.chips.length, 0);
  const cant = spaces.filter((x) => x.kind === "notRepo" || x.kind === "otherMachine").map((x) => (x.kind === "notRepo"
    ? { chip: x.name, text: `isn't a GitHub repo: ${x.folder} has no GitHub remote` }
    : { chip: x.name, text: `runs on another machine (${x.machine}), so this Mac can't read its folder` }));
  if (!spaces.length) for (const f of scan?.notRepos ?? []) cant.push({ chip: f.split("/").filter(Boolean).pop() ?? f, text: `isn't a GitHub repo: ${f} has no GitHub remote` });
  const total = chooseTotals(rows.map((r) => ({ on: r.on, low: r.estimate.low, high: r.estimate.high })));
  const pending = !failed && (!!scan?.pending || rows.some((r) => r.asking));
  const buttons = total.count
    ? [{ id: "rd-not-now", text: "Not now", kind: "plain", act: "skip", enter: false, escape: true },
      { id: "rd-turn-on", text: busy ? "Turning on…" : `Turn on ${plural(total.count, "repo", "repos")}`, kind: "primary", act: "turnOn", enter: true, escape: false, ...(busy ? { disabled: true } : {}) }]
    : [{ id: "rd-skip", text: "Skip for now", kind: "secondary", act: "skip", enter: true, escape: true }];
  return {
    title: "Choose repos to sync", subtitle: "from your open Spaces",
    lead: `hgs sync shows the GitHub issues assigned to you, here in Herdr. It found ${plural(rows.length, "repo", "repos")} in ${plural(spaceCount, "Space", "Spaces")}: switch on the ones you want. Spaces in the same repo share one board.`,
    scopeBanner: scan?.hasProjectScope === false ? {
      line1: "Your GitHub login is missing the project scope",
      line2: "hgs sync needs it to read each issue's Status. Repos you turn on wait in Error until it is added.",
      button: { text: "Add the scope", icon: "square-terminal", argv: ["gh", "auth", "refresh", "-s", "project"] },
    } : null,
    rows, listScrolls: rows.length > 5,
    cantSync: cant.length ? { kicker: "Spaces that can't sync", lines: cant } : null,
    note: pointsNote("Each repo that is on reads your assigned issues from GitHub every 5 minutes. That spends ",
      `: about ${EST_LOW}–${EST_HIGH} an hour per repo, out of the 5,000 an hour your account gets. A repo nobody uses for ${sleepAfterMin || 30} minutes goes to sleep and spends nothing. `,
      "See what is used in Settings › GitHub usage"),
    total,
    hint: ["Change this any time in Settings.", error ? String(error) : pending ? "Asking GitHub about each repo…" : scan?.points != null ? `The lookup used ${plural(scan.points, "point", "points")}.` : ""],
    retry: !!error, buttons,
  };
}

/** The dialog's height for openOverlay: header 48, body (padding 16, gap 12), footer 56; the list scrolls after 5 rows; at most 720. */
export function reposDialogHeight(vm) {
  let body = 32 + 36; // padding + the lead (two lines)
  const add = (h) => { body += 12 + h; };
  if (vm.scopeBanner) add(52);
  add(Math.min(5, vm.rows.length) * 61 + 2);
  if (vm.cantSync) add(18 + vm.cantSync.lines.length * 22);
  add(62); // the points note (three lines)
  add(36); // the total and its bar
  return Math.min(720, 48 + body + 56);
}

/** A key in the dialog → { cursor } or { call: name of an `on` callback, args }, or null. */
export function reposDialogKey(vm, key) {
  const rows = vm.rows ?? [], i = Math.max(0, rows.findIndex((r) => r.cursor)), row = rows[i];
  if (key === "down") return { cursor: Math.min(rows.length - 1, i + 1) };
  if (key === "up") return { cursor: Math.max(0, i - 1) };
  if (key === "space") return row && !row.disabled ? { call: "toggle", args: [row.repo] } : null;
  if (/^[1-4]$/.test(key)) {
    const b = row?.project?.kind === "pick" ? row.project.buttons.find((x) => x.key === key) : null;
    return b ? { call: "pickProject", args: [row.repo, b.id] } : null;
  }
  if (key === "enter") { const b = vm.buttons.find((x) => x.enter); return b ? { call: b.act, args: [] } : null; }
  if (key === "escape") return { call: "skip", args: [] };
  return null;
}

// ---- the pane body for states that aren't a board

const projectFact = (project) => {
  if (project === undefined || project?.pending) return { label: "Project", asking: true, text: "asking GitHub…" };
  if (project?.failed) return { label: "Project", text: project.failed };
  if (Array.isArray(project)) {
    return { label: "Project", text: project.length === 1 ? project[0].title : project.length ? `${project.length} linked, you pick after the first fetch` : "none: Open, Done and Archive" };
  }
  if (project === "none" || project === null) return { label: "Project", text: "none: Open, Done and Archive" };
  return { label: "Project", text: project.title ?? `#${project.number}` };
};

/**
 * The centered body for a Space whose repo shows no board (design "New repo in a Space", "Hub states").
 * args: { state (hubstate.js paneState), repo, spaces: [Space names], project (the lookup's linked Projects, a saved one, or
 * undefined while asking), error, machine, folder, login, hasStored, sync }. kind null: draw the board.
 */
export function hubStateView({ state, repo = null, spaces = [], project, error = null, machine = null, folder = null, login = null, hasStored = false, sync = null, ...more } = {}) {
  // F1's prompt lookup (`hgs repos scan` of the Space's folder): null while asking; it wins over a saved project.
  if ("lookup" in more && more.lookup !== undefined) {
    const l = more.lookup;
    project = l == null ? undefined : l.readable === false ? { failed: "this login can't read it" } : l.error && !l.projects ? { failed: "couldn't ask GitHub" } : l.projects ?? [];
  }
  const busy = !!more.busy;
  switch (state) {
    case "new": return {
      kind: "prompt", icon: "issues", heading: `Turn on hgs sync for ${repo}?`,
      text: "This Space is in a repo that isn't synced yet. Turn it on to see the issues assigned to you, here and in a Board tab.",
      facts: [{ label: "Spaces", chips: spaces }, projectFact(project)],
      note: pointsNote("Syncing reads GitHub every 5 minutes and spends ", `: about ${EST_LOW}–${EST_HIGH} an hour, of the 5,000 an hour your account gets. `, "See usage in Settings"),
      buttons: [busy ? { id: "hs-on", text: "Turning on…", kind: "primary", act: "turnOn", disabled: true } : { id: "hs-on", text: "Turn on", kind: "primary", act: "turnOn", hint: "↵" }, { id: "hs-not-now", text: "Not now", kind: "secondary", act: "notNow" }],
      under: { id: "hs-never", text: "Never for this repo", kind: "plain", act: "never" },
    };
    case "off": return {
      kind: "off", icon: "power", heading: "hgs sync is off for this repo",
      text: `Turn it on to see the issues assigned to you. It reads GitHub every 5 minutes: about ${EST_LOW}–${EST_HIGH} points an hour, of your 5,000.`,
      buttons: [{ id: "hs-on", text: "Turn on", kind: "secondary", act: "turnOn" }],
    };
    case "never": return {
      kind: "never", icon: "power", heading: "hgs sync is off for this repo",
      text: `You chose never to be asked about ${repo}. It can be turned on in Settings › GitHub usage.`,
      buttons: [{ id: "hs-settings", text: "Open Settings", kind: "plain", act: "openSettings", tab: "usage" }],
    };
    case "notRepo": return { kind: "notRepo", icon: "circle-slash", heading: "This Space isn't a GitHub repo",
      text: `hgs sync follows the Space's folder, and ${folder ?? "its folder"} has no GitHub remote. There are no issues to show here.`, buttons: [] };
    case "otherMachine": return { kind: "otherMachine", icon: "server", heading: `This Space runs on ${machine}`,
      text: "hgs sync reads Spaces on this Mac only. Open the repo in a Space here to see its issues.", buttons: [] };
    case "error": {
      if (hasStored) return { kind: null };
      const e = errorInfo(error?.cause, { repo, login, message: error?.message ?? null, copyAt: null });
      return { kind: "error", icon: e.icon, iconTone: "blocked", heading: e.heading, text: e.text, buttons: e.buttons };
    }
    case "starting": return hasStored ? { kind: null } : { kind: "starting" };
    default: return { kind: null };
  }
}

/** ↵ / Esc while the pane has focus: the prompt's Turn on / Not now; ↵ on Off turns on. */
export function promptKey(state, key) {
  if (state === "new") return key === "enter" ? "turnOn" : key === "escape" ? "notNow" : null;
  if (state === "off") return key === "enter" ? "turnOn" : null;
  return null;
}

// ---- the Project picker

const heldText = (held, total) => (total != null ? `${held ?? 0} of your ${total} issues` : `${held ?? 0} of your issues`);

/**
 * The picker card in the panel (and the Board tab strip): Projects with most of your issues first. cursor: a Project's
 * index, projects.length for "Use no Project", -1 for none; saving: the id being saved; gone: the saved one was unlinked.
 */
export function projectPickerView({ repo, projects = [], total = null, cursor = -1, saving = null, gone = false } = {}) {
  const ps = [...projects].sort((a, b) => (b.held ?? 0) - (a.held ?? 0));
  if (saving === true) saving = ps[cursor]?.id ?? null; // "a pick is being saved": the one under the cursor
  return {
    head: gone ? "The Project this board used is gone" : `${repo} has ${plural(ps.length, "Project", "Projects")}`,
    text: "Pick the one whose Status gives this board its columns. You are asked once; change it later in Settings › This repo.",
    buttons: ps.map((p, i) => ({
      key: i < 9 ? String(i + 1) : null, id: p.id, title: p.title, number: `#${p.number}`, count: heldText(p.held, total),
      options: p.statusOptions ?? [], selected: i === cursor, saving: saving === p.id, value: projectValue(p),
    })),
    none: { text: "Use no Project: Open, Done and Archive", selected: cursor === ps.length },
    scroll: ps.length > 4,
  };
}

/** A key on the picker (pane focused): { pick: project | "none" } or { cursor }, or null. */
export function pickerKey(vm, key) {
  const n = vm.buttons.length, i = vm.none.selected ? n : vm.buttons.findIndex((b) => b.selected);
  if (/^[1-9]$/.test(key)) { const b = vm.buttons.find((x) => x.key === key); return b ? { pick: b.value } : null; }
  if (key === "down") return { cursor: Math.min(n, i + 1) };
  if (key === "up") return { cursor: Math.max(0, i - 1) };
  if (key === "enter") return i < 0 ? null : i === n ? { pick: "none" } : { pick: vm.buttons[i].value };
  return null;
}

/** Settings › This repo › Project › "Change": the 300-wide popup (header 30, rows 44, a separator, No Project). */
export function projectChangeView({ repo, projects = [], current = null, total = null } = {}) {
  const curId = current && typeof current === "object" ? current.id : null;
  const rows = [...projects].sort((a, b) => (b.held ?? 0) - (a.held ?? 0))
    .map((p) => ({ id: p.id, title: p.title, sub: `#${p.number} · ${heldText(p.held, total)}`, on: p.id === curId, value: projectValue(p) }));
  return {
    title: `Project for ${repo}`, rows, none: { title: "No Project", sub: "Open, Done and Archive", on: current === "none", value: "none" },
    width: 300, height: 10 + 30 + rows.length * 44 + 9 + 44,
  };
}
