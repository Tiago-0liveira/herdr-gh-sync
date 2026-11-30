// Settings v2 view model (pane-design.md §8 "Settings view (v2)"): hub hero, sync health,
// GitHub budget, token, this pane's options. Plain data; mod/ui/settings.js draws it.
import { clock } from "./format.js";
import { DEFAULT_REVIEW_PROMPT, DEFAULT_START_PROMPT, parseLaunch } from "./runs.js";
import { usageView } from "./usage.js";

export const PREFS_KEY = "herdr-gh-sync.prefs";
const BADGE = [["needsYou", "Needs you"], ["myOpen", "My open"], ["nothing", "Nothing"]];
const DEFAULTS = { foldArchive: true, highlight: true, badge: "needsYou", sidebarProgress: true, fetchBase: true };
/** The hub pauses GitHub sync below 10 % remaining (src/sync/cycle.ts BUDGET_FLOOR). */
const PAUSE_AT = 0.9;
const SPARK_MAX = 26, SPARK_N = 12;

const ms = (t) => (t == null ? null : typeof t === "number" ? t : Date.parse(t));
const n = (x) => x.toLocaleString("en-US");
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

/** Pane options, kept in shared state so every copy (panel, button, Board tab) reads them. */
export function parsePrefs(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    foldArchive: typeof r.foldArchive === "boolean" ? r.foldArchive : DEFAULTS.foldArchive,
    highlight: typeof r.highlight === "boolean" ? r.highlight : DEFAULTS.highlight,
    badge: BADGE.some(([v]) => v === r.badge) ? r.badge : DEFAULTS.badge,
    sidebarProgress: typeof r.sidebarProgress === "boolean" ? r.sidebarProgress : DEFAULTS.sidebarProgress,
    fetchBase: typeof r.fetchBase === "boolean" ? r.fetchBase : DEFAULTS.fetchBase,
  };
}
export const setPref = (prefs, key, value) => parsePrefs({ ...prefs, [key]: value });

/** Runs fn and measures its round trip (latency of GET /sync). */
export async function timed(fn, now = Date.now) {
  const t0 = now();
  const value = await fn();
  return { value, ms: now() - t0 };
}

/** "4:10" until `at`; never negative. */
export function countdown(at, now) {
  const t = ms(at);
  if (t == null) return null;
  const s = Math.max(0, Math.ceil((t - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The elapsed part of the current cycle, 0..1. */
export function cycleElapsed(next, intervalS, now) {
  const t = ms(next);
  if (t == null || !intervalS) return 0;
  return Math.min(1, Math.max(0, 1 - (t - now) / (intervalS * 1000)));
}

export function budgetMeter(b) {
  if (!b?.limit) return null;
  const used = Math.max(0, b.limit - b.remaining);
  return {
    used, text: n(used), limitText: `/ ${n(b.limit)}`, fraction: Math.min(1, used / b.limit), tick: PAUSE_AT, pauseNote: `pauses at ${Math.round(PAUSE_AT * 100)} %`,
    left: `${n(Math.max(0, b.remaining))} left${b.resetAt ? ` · resets ${clock(b.resetAt)}` : ""}`,
  };
}

/** The last 12 cycles' points (recent is newest first), oldest → newest. */
export function spark(recent) {
  if (!recent?.length) return null;
  const cycles = recent.slice(0, SPARK_N).reverse();
  const max = Math.max(...cycles.map((c) => c.points));
  const bars = cycles.map((c, i) => ({ h: max > 0 ? Math.max(2, Math.round((c.points / max) * SPARK_MAX)) : 2, now: i === cycles.length - 1 }));
  const counts = new Map();
  for (const c of cycles) counts.set(c.points, (counts.get(c.points) ?? 0) + 1);
  const typical = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  const peak = cycles.reduce((a, c) => (c.points > a.points ? c : a));
  return {
    bars, caption: `last ${cycles.length} cycles`,
    detail: `${plural(typical, "point", "points")} each${peak.points > typical ? `, ${peak.points} at ${clock(peak.at)}` : ""}`,
  };
}

const HERO = {
  live: ["ok", "Live"], connecting: ["working", "Connecting"], reconnecting: ["working", "Reconnecting"],
  refused: ["blocked", "Token refused"], unreachable: ["blocked", "Offline"], signedOut: ["none", "Not signed in"],
};
export function heroState(connection) {
  const [tone, pill] = HERO[connection] ?? ["none", String(connection)];
  return { tone, pill };
}

/** "12 s", "14m", "2h 14m". */
function span(d) {
  if (d == null || d < 0) return "—";
  const s = Math.floor(d / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function syncHealth(y, now) {
  const pill = y.paused ? { text: `Paused since ${clock(y.paused.since)}`, tone: "working" } : { text: "Healthy", tone: "ok" };
  const until = y.paused ? "waiting for GitHub" : y.running ? "a cycle is running" : y.nextCycleAt ? `until the next cycle · ${clock(y.nextCycleAt)}` : "no cycle scheduled";
  const lc = y.lastCycle;
  return {
    pill, countdown: y.paused || y.running ? null : countdown(y.nextCycleAt, now) ?? "—", until,
    bar: y.running ? 1 : cycleElapsed(y.nextCycleAt, y.cycleIntervalS, now),
    stats: [
      { k: "Last fetch", v: lc ? `${clock(lc.finishedAt)} · ${Math.round(lc.durationMs / 1000)} s` : "none yet" },
    ],
  };
}

const initials = (login) => login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();

// ------------------------------------------------------------------ v4 tabs (pane-design v4 "Settings: tabs, and GitHub usage")

export const SETTINGS_TABS = [{ key: "usage", text: "GitHub usage" }, { key: "repo", text: "This repo" }, { key: "pane", text: "This pane" }];
/** Shared key holding the tab used last (Settings opens on it; GitHub usage the first time). */
export const SETTINGS_TAB_KEY = "herdr-gh-sync.settingsTab";
export const parseTab = (raw) => (SETTINGS_TABS.some((t) => t.key === raw) ? raw : "usage");

/** ← → on the tab row: the previous or next tab, or null at the ends and for other keys. */
export function settingsTabKey(tab, key) {
  if (key !== "left" && key !== "right") return null;
  const j = SETTINGS_TABS.findIndex((t) => t.key === parseTab(tab)) + (key === "left" ? -1 : 1);
  return SETTINGS_TABS[j]?.key ?? null;
}

const REPO_HERO = {
  live: ["ok", "Live", "server"], asleep: ["none", "Asleep", "moon"], paused: ["working", "Paused", "server"], error: ["blocked", "Error", "server"],
  starting: ["working", "Starting", "server"], waking: ["working", "Waking", "server"],
};

/** Settings › This repo: v2's Hub card for the shown Space's repo, its Spaces, Project and Issues, the Fetch card, the GitHub login. */
function thisRepoModel(r, ctx) {
  if (!r) return null;
  if (r.state === "notRepo" || r.state === "otherMachine" || !r.repo) return { hero: null, note: r.state === "otherMachine" ? `This Space runs on ${r.machine ?? "another machine"}.` : "This Space isn't a GitHub repo." };
  if (!REPO_HERO[r.state]) return { hero: null, note: `hgs sync is off for ${r.repo}. Turn it on in GitHub usage.` };
  const [tone, pill, icon] = REPO_HERO[r.state], now = ctx.now;
  const up = ctx.connection === "live";
  const hero = {
    tone, pill, icon, title: r.repo, url: r.port ? `127.0.0.1:${r.port}` : "—",
    stats: [
      { k: "Latency", v: up && ctx.latencyMs != null ? `${Math.round(ctx.latencyMs)} ms` : "—" },
      { k: "Connected", v: up && ctx.since ? span(now - ms(ctx.since)) : "—" },
      { k: "Last event", v: ctx.lastEventAt ? span(now - ms(ctx.lastEventAt)) : "—" },
    ],
  };
  const p = r.project;
  const project = p && typeof p === "object" ? { name: p.title ?? `#${p.number}`, number: p.number != null ? `#${p.number}` : null } : { name: "No Project", number: null };
  const rows = [{ label: "Spaces", chips: r.spaces ?? [] }, { label: "Project", project, change: true }, ...(r.login ? [{ label: "Issues", text: `assigned to @${r.login}` }] : [])];
  const y = r.sync;
  let fetch = y ? syncHealth(y, now) : null;
  if (fetch && r.state === "waking") fetch = { ...fetch, countdown: "–:––", countdownMuted: true, until: "waking now · fetching…", bar: 1 };
  const login = r.login ? { initials: initials(r.login), login: r.login, line: `from gh${r.scopes?.length ? ` · scopes ${r.scopes.join(", ")}` : ""}` } : null;
  return { hero, rows, fetch, login };
}

/** ctx: { cfg, meta, sync, connection, since, lastEventAt, latencyMs, chips (filterChips of the saved filters), prefs, configPath, version, now,
 *  v4: tab, usage ({ account, repos, sleepAfterMin, login, history, notListed }), thisRepo ({ repo, port, state, sync, spaces, project, login, scopes }) } */
export function settingsModel(ctx) {
  const { cfg, meta, sync, connection, now } = ctx;
  const live = connection === "live";
  const hero = {
    ...heroState(connection), title: meta?.project?.title || sync?.project || "herdr-gh-sync", url: cfg?.hubUrl ?? "—",
    stats: [
      { k: "Latency", v: live && ctx.latencyMs != null ? `${Math.round(ctx.latencyMs)} ms` : "—" },
      { k: "Connected", v: live && ctx.since ? span(now - ms(ctx.since)) : "—" },
      { k: "Last event", v: ctx.lastEventAt ? span(now - ms(ctx.lastEventAt)) : "—" },
    ],
    footer: meta ? [meta.repo, meta.project?.title].filter(Boolean).join(" · ") : null,
  };
  const prefs = parsePrefs(ctx.prefs);
  const pane = {
    switches: [{ key: "foldArchive", text: "Fold Archive by default", on: prefs.foldArchive }, { key: "highlight", text: "Highlight live changes", on: prefs.highlight }, { key: "sidebarProgress", text: "Show issue progress in Herdr's Agents sidebar", on: prefs.sidebarProgress }, { key: "fetchBase", text: "Fetch the base branch every 5 minutes", on: prefs.fetchBase }],
    badge: { text: "Issues button shows", options: BADGE.map(([value, text]) => ({ value, text, on: prefs.badge === value })) },
    filters: (ctx.chips ?? []).map((c) => c.text).join(" · ") || "none",
  };
  const launch = ctx.launch ?? parseLaunch(null);
  const start = {
    agents: (ctx.knownAgents ?? []).map((name) => ({ key: name, name, on: launch.program === name })),
    name: launch.name, prompt: launch.prompt, reviewPrompt: launch.reviewPrompt,
    promptIsDefault: launch.prompt === DEFAULT_START_PROMPT, reviewIsDefault: launch.reviewPrompt === DEFAULT_REVIEW_PROMPT,
  };
  const footer = { config: ctx.configPath ?? "~/.config/herdr-gh-sync/config.json", versions: `pane ${ctx.version ?? "?"}` };
  const signedIn = !!cfg;
  const me = meta?.me;
  const tab = parseTab(ctx.tab);
  return {
    tab, tabs: SETTINGS_TABS.map((t) => ({ ...t, on: t.key === tab })),
    usage: ctx.usage ? usageView({ ...ctx.usage, now }) : null,
    repo: thisRepoModel(ctx.thisRepo ?? null, ctx),
    hero,
    sync: signedIn && sync ? syncHealth(sync, now) : null,
    budget: signedIn && sync?.budget ? { ...budgetMeter(sync.budget), spark: spark(sync.recent) } : null,
    token: signedIn && me ? { initials: initials(me.name), login: me.name, role: me.role, line: `Token ••••${(cfg.token ?? "").slice(-4)} · from hgs login` } : null,
    pane, start, footer,
  };
}
