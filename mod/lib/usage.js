// GitHub points (pane-design v4 "Settings: tabs, and GitHub usage", "The numbers", "Hubs today"; spec §5).
// Pure: readings in, words and fractions out. mod/ui/usage.js draws them. There is no daily limit, so no daily meter.
import { clock, dayMonth } from "./format.js";
import { errorInfo } from "./hubstate.js";
import { localMidnight } from "./placement.js";

export const LIMIT = 5000, FLOOR = 500, FETCHES_PER_HOUR = 12, EST_LOW = 60, EST_HIGH = 120;
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, PACE_WINDOW = 15 * MIN;

const ms = (t) => (t == null ? null : typeof t === "number" ? t : Date.parse(t));
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const round100 = (x) => Math.round(x / 100) * 100;
export const fmt = (x) => Math.round(x).toLocaleString("en-US");
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** When something was: "15:32" today, "Fri 18:02" this week, else "12 Nov". */
export function whenText(t, now) {
  const x = ms(t);
  if (x == null || !Number.isFinite(x)) return null;
  const mid = localMidnight(now);
  if (x >= mid) return clock(x);
  if (x >= mid - 6 * DAY) return `${WEEKDAYS[new Date(x).getDay()]} ${clock(x)}`;
  return dayMonth(x);
}

/**
 * A repo's points an hour: "≈ 60–120" (12 fetches at 5–10 points) or, synced before, its own average × 12.
 * o.on false: the figure is muted over "if turned on" (off is a choice, not a disabled row).
 */
export function estimate(avgPerFetch, { measuredPerHour = null, on = true } = {}) {
  const m = measuredPerHour ?? (avgPerFetch != null ? Math.round(avgPerFetch * FETCHES_PER_HOUR) : null);
  if (m != null) return { low: m, high: m, measured: true, text: fmt(m), sub: on ? "measured, an hour" : "if turned on", muted: !on };
  return { low: EST_LOW, high: EST_HIGH, measured: false, text: `≈ ${EST_LOW}–${EST_HIGH}`, sub: on ? "points an hour" : "if turned on", muted: !on };
}

const range = (lo, hi) => (lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`);

/** The Choose repos total: rows [{ on, low, high }] → the line, the % of 5,000 and the bar's two ends. */
export function chooseTotals(rows) {
  const on = (rows ?? []).filter((r) => r.on);
  const low = on.reduce((n, r) => n + r.low, 0), high = on.reduce((n, r) => n + r.high, 0);
  const pl = Math.round((low / LIMIT) * 100), ph = Math.round((high / LIMIT) * 100);
  return {
    count: on.length, low, high,
    label: on.length ? `${plural(on.length, "repo", "repos")} on` : "No repos on",
    figure: on.length ? `≈ ${range(low, high)}` : "0", unit: "points an hour",
    pct: `${pl === ph ? pl : `${pl}–${ph}`} % of your ${fmt(LIMIT)} an hour`,
    lowFrac: clamp(low / LIMIT, 0, 1), highFrac: clamp(high / LIMIT, 0, 1),
  };
}

/** Points an hour now: used's growth over the last 15 minutes; with less than that this hour, used ÷ the hours since it began. */
function paceOf(acc, history, now) {
  const reset = ms(acc.resetAt), start = reset - HOUR, accAt = ms(acc.at) ?? now;
  const inHour = [...(history ?? []), acc].filter((r) => r && ms(r.at) != null && ms(r.at) >= start && ms(r.at) <= accAt && ms(r.resetAt) === reset);
  const base = inHour.filter((r) => ms(r.at) <= accAt - PACE_WINDOW).sort((a, b) => ms(b.at) - ms(a.at))[0];
  if (base && accAt > ms(base.at)) return Math.max(0, Math.round((acc.used - base.used) / ((accAt - ms(base.at)) / HOUR)));
  return Math.max(0, Math.round(acc.used / (Math.max(MIN, now - start) / HOUR)));
}

/**
 * The "GitHub points this hour" card. account: the newest rateLimit reading { limit, used, remaining, resetAt, at };
 * hubsThisHour: every hub's fetch points since the hour began; history: earlier readings (for the pace).
 * o: { now, hubsPace (awake hubs' avgPerFetch × 12), paused, pausedSince, login, lastReading }.
 */
export function hourView(account, hubsThisHour, history = [], o = {}) {
  const now = o.now ?? Date.now();
  const login = o.login ? `@${o.login}` : null;
  const stale = account && ms(account.resetAt) <= now;
  if (stale && o.awake) return { noReading: true, login, lines: ["New hour: waiting for the next fetch to read GitHub's numbers.", "Hubs that are awake read it within 5 minutes."] };
  if (!account || stale) {
    const last = stale ? account : o.lastReading ?? null;
    return {
      noReading: true, login,
      lines: [
        last ? `No fresh reading: every hub is asleep, so nothing has asked GitHub since ${clock(last.at)}. Then it was ${fmt(last.remaining)} left of ${fmt(last.limit ?? LIMIT)}.`
          : "No fresh reading: every hub is asleep, so nothing has asked GitHub yet.",
        "Open a synced repo's pane to wake its hub and read again.",
      ],
    };
  }
  const limit = account.limit || LIMIT, used = Math.max(0, account.used), remaining = Math.max(0, account.remaining), reset = ms(account.resetAt);
  const hubs = Math.max(0, hubsThisHour ?? 0), other = Math.max(0, used - hubs);
  const hoursLeft = Math.max(0, (reset - now) / HOUR);
  const toReset = Math.max(0, Math.ceil((reset - now) / MIN));
  const base = {
    noReading: false, login, figure: fmt(remaining), figureLines: [`left of ${fmt(limit)}`, `resets ${clock(reset)}, in ${toReset} min`],
    bar: { hubs: clamp(hubs / limit, 0, 1), else: clamp(other / limit, 0, 1 - clamp(hubs / limit, 0, 1)), tick: (limit - FLOOR) / limit },
    legend: [{ kind: "hubs", label: "Hubs", value: fmt(hubs) }, { kind: "else", label: "Everything else", value: fmt(other) }, { kind: "left", label: "Left", value: fmt(remaining) }],
  };
  const paused = !!o.paused || remaining < FLOOR;
  if (paused) {
    const since = o.pausedSince ?? account.at;
    return {
      ...base, paused: true, showPace: false, pill: `Hubs paused until ${clock(reset)}`, figureTone: "working",
      sentence: { icon: "pause-circle", iconTone: "working", tone: "foreground", text: `Hubs stopped reading at ${clock(since)} to leave you the last ${fmt(FLOOR)} points. They read again at ${clock(reset)}.` },
      footnote: null,
    };
  }
  const pace = paceOf(account, history, now);
  const hubsPace = Math.max(0, Math.round(o.hubsPace ?? 0)), elsePace = Math.max(0, pace - hubsPace);
  const keep = hoursLeft > 0 ? Math.round(clamp((remaining - FLOOR) / hoursLeft, 0, LIMIT)) : LIMIT;
  const landing = Math.max(0, round100(remaining - pace * hoursLeft));
  const tooFast = pace > keep;
  let sentence, footnote;
  if (tooFast) {
    const pauseAt = now + ((remaining - FLOOR) / pace) * HOUR, outAt = now + (remaining / pace) * HOUR;
    const out = outAt < reset ? ` and your login runs out at ${clock(outAt)}` : "";
    sentence = { icon: "gauge", iconTone: "working", tone: "working", text: `Too fast. At this pace hubs pause at ${clock(pauseAt)}${out}, before the reset at ${clock(reset)}.` };
    footnote = `Hubs are ${fmt(hubsPace)} of the ${fmt(pace)}. The rest is other tools on your login.`;
  } else {
    sentence = { icon: "check", iconTone: "ansi2", tone: "foreground", text: `At this pace you reach ${clock(reset)} with about ${fmt(landing)} points left.` };
    footnote = `Hubs pause at the tick, when ${fmt(FLOOR)} are left, so they never take your last points. Everything else is whatever uses ${login ? `${login}'s` : "your"} GitHub login besides the hubs: agents' gh commands and other tools.`;
  }
  const hp = clamp(hubsPace / limit, 0, 1);
  return {
    ...base, paused: false, showPace: true, pill: null, figureTone: "foreground",
    pace, paceText: fmt(pace), paceTone: tooFast ? "working" : "foreground",
    paceBar: { hubs: hp, else: clamp(elsePace / limit, 0, 1 - hp), tooFast, keepFrac: clamp(keep / limit, 0, 1) },
    keep, keepFrac: clamp(keep / limit, 0, 1), keepAtEnd: keep >= limit, keepText: { pre: "keep under ", num: fmt(keep), post: " an hour" },
    landing, tooFast, sentence, footnote,
  };
}

/** "Hubs today": byHour = the hubs' points per local hour of today (24 numbers). The forecast carries today's average to midnight. */
export function todayView(byHour, now) {
  const hours = Array.from({ length: 24 }, (_, i) => Math.max(0, Number(byHour?.[i]) || 0));
  const total = hours.reduce((a, b) => a + b, 0);
  const since = Math.max(MIN, now - localMidnight(now)) / HOUR, cur = new Date(now).getHours();
  const avg = total / since;
  const forecast = round100(total + avg * Math.max(0, 24 - since));
  const max = Math.max(...hours.slice(0, cur + 1), 0);
  const h = (v) => (max > 0 ? Math.min(44, Math.round((v / max) * 44)) : 0);
  const bars = hours.map((v, i) => (i > cur ? { kind: "future", h: Math.max(total ? 2 : 0, h(avg)) }
    : i === cur ? { kind: "now", h: Math.max(2, h(v)) } : v > 0 ? { kind: "past", h: Math.max(2, h(v)) } : { kind: "empty", h: 2 }));
  const peakAt = hours.indexOf(max);
  const tail = `GitHub has no daily limit: the limit is ${fmt(LIMIT)} every hour.`;
  return {
    total, figure: fmt(total), forecast, avg: Math.round(avg),
    lines: ["points so far", `about ${fmt(forecast)} by midnight`],
    bars, axis: ["00", "06", "12", "18", "24"],
    caption: total ? `By hour. The peak was ${String(peakAt).padStart(2, "0")}:00 with ${fmt(max)} points, ${Math.round((max / LIMIT) * 100)} % of that hour's ${fmt(LIMIT)}. Outlined bars are the forecast at today's average, ${fmt(avg)} an hour. ${tail}`
      : `By hour. Nothing yet today. ${tail}`,
  };
}

// ------------------------------------------------------------------ the Repos card and the whole tab

const SLEEP = [[10, "10 min"], [20, "20 min"], [30, "30 min"], [60, "1 h"], [0, "Never"]];
const AWAKE = new Set(["live", "waking", "starting", "paused"]);

/** A Settings row's state mark: live, asleep, starting, waking, paused, error, stopped, off. */
function rowState(r) {
  if (r.answer !== "on") return "off";
  if (!r.running || !r.sync) return "stopped";
  return r.sync.state ?? (r.sync.paused ? "paused" : "live");
}

function rowWords(r, st, o) {
  const y = r.sync, last = y?.lastCycle?.finishedAt ?? r.lastFetchAt ?? null;
  const lastText = last ? whenText(last, o.now) : null;
  const m = (text) => [{ text, tone: "muted" }];
  switch (st) {
    case "live": {
      const head = last ? `Fetched ${lastText}` : "Live";
      if (r.agentWorking) return m(`${head} · awake: an agent is working`);
      return m(y.sleepsAt ? `${head} · sleeps at ${clock(y.sleepsAt)} if left alone` : head);
    }
    case "asleep": return m(`Asleep since ${clock(y.stateSince)}${r.sleptWhileClosed ? " · slept while Herdr was closed" : lastText ? ` · last fetch ${lastText}` : ""}`);
    case "starting": return m("Starting · first fetch from GitHub…");
    case "waking": return m(`Waking now · fetching…${lastText ? ` · last ${lastText}` : ""}`);
    case "paused": return m(`Paused until ${clock(y.pausedUntil ?? y.account?.resetAt)}${lastText ? ` · last fetch ${lastText}` : ""}`);
    case "error": return [{ text: errorInfo(y.error?.cause, { repo: r.repo, login: o.login }).heading, tone: "blocked" }];
    case "stopped": return m(`Stopped · no Space open${lastText ? ` · last fetch ${lastText}` : ""}`);
    default: {
      const never = r.answer === "never" ? " · never asks" : "";
      if (r.spaces?.length && !never) return m(`Off · Space ${r.spaces[0]} is open`);
      return m(`Off${never}${lastText ? ` · last fetch ${lastText}` : ""}`);
    }
  }
}

const cell = (v) => (v == null ? "–" : fmt(v));

/** usage: { account?, repos: [{ repo, answer, sync, running, shown, spaces?, lastFetchAt?, agentWorking?, sleptWhileClosed? }],
 *  sleepAfterMin, login, history?, notListed?: [{ name, why } | { name, kind, machine }], now } → { hour, repos, sleep, today, notListed } */
export function usageView(usage = {}) {
  const now = usage.now ?? Date.now();
  const repos = usage.repos ?? [];
  const syncs = repos.map((r) => (r.running ? r.sync : null)).filter(Boolean);
  const readings = [usage.account, ...syncs.map((y) => y.account)].filter((a) => a && ms(a.at) != null);
  const account = readings.sort((a, b) => ms(b.at) - ms(a.at))[0] ?? null;
  const hubsThisHour = syncs.reduce((n, y) => n + (y.points?.thisHour ?? 0), 0);
  const awake = repos.filter((r) => r.answer === "on" && r.running && AWAKE.has(r.sync?.state ?? "live") && r.sync);
  const hubsPace = awake.reduce((n, r) => n + (r.sync.points?.avgPerFetch ?? 0) * FETCHES_PER_HOUR, 0);
  const pausedRepo = syncs.find((y) => y.state === "paused");
  // Every hub asleep or stopped: nothing has asked GitHub, so the newest reading is only "the last one known".
  const fresh = awake.length > 0;
  const hour = hourView(fresh ? account : null, hubsThisHour, usage.history ?? [], {
    now, hubsPace, login: usage.login, awake: awake.length > 0, paused: !!pausedRepo, pausedSince: pausedRepo?.stateSince ?? null, lastReading: fresh ? usage.lastReading ?? null : account ?? usage.lastReading ?? null,
  });

  const rows = repos.map((r) => {
    const st = rowState(r), p = r.running ? r.sync?.points : null;
    return {
      repo: r.repo, mark: st, shown: !!r.shown, on: r.answer === "on", answer: r.answer ?? null,
      line2: rowWords(r, st, { now, login: usage.login }), addScope: st === "error" && r.sync?.error?.cause === "no_project_scope",
      thisHour: p?.thisHour ?? 0, cells: [cell(p?.thisHour ?? 0), cell(p?.today ?? 0), p?.avgPerFetch == null ? "–" : cell(p.avgPerFetch)],
    };
  });
  const max = Math.max(0, ...rows.map((r) => r.thisHour));
  for (const r of rows) r.share = max > 0 ? r.thisHour / max : 0;
  const rank = (r) => (r.shown ? 0 : r.on && r.mark !== "stopped" ? 1 : r.mark === "stopped" ? 2 : 3);
  rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? b.thisHour - a.thisHour : 0));
  const onCount = rows.filter((r) => r.on).length, awakeCount = awake.filter((r) => r.sync.state !== "paused").length;

  const byHour = Array(24).fill(0);
  for (const y of syncs) (y.points?.byHour ?? []).forEach((v, i) => { if (i < 24) byHour[i] += Number(v) || 0; });
  const today = todayView(byHour, now);

  const min = usage.sleepAfterMin ?? 30;
  const span = min === 60 ? "an hour" : `${min} minutes`;
  const sleep = {
    label: "Sleep after",
    options: SLEEP.map(([value, text]) => ({ value, text, on: value === min })),
    lines: [
      min > 0 ? `A repo sleeps (stops reading GitHub) after ${span} in which nothing happened in it: you didn't switch to it or use it in Herdr, no agent worked in it and no hgs command ran. A Space just left on screen doesn't count. Using Herdr there wakes it, and it fetches at once.`
        : "While Herdr is open, repos never sleep: each one that is on reads GitHub every 5 minutes.",
      "While Herdr is closed, hubs keep running for your agents and sleep after 10 minutes without an hgs command.",
    ],
  };
  const nl = usage.notListed ?? [];
  return {
    hour,
    repos: {
      kicker: `${onCount} on · ${awakeCount} awake`, columns: ["this hour", "today", "a fetch"], rows,
      totals: [fmt(rows.reduce((n, r) => n + r.thisHour, 0)), fmt(syncs.reduce((n, y) => n + (y.points?.today ?? 0), 0))],
    },
    sleep, today,
    notListed: nl.length ? `Not listed: ${nl.map((x) => `${x.name} (${x.why ?? (x.kind === "otherMachine" ? `on ${x.machine}` : "not a GitHub repo")})`).join(", ")}.` : null,
  };
}
