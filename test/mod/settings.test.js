import { test, expect } from "bun:test";
import { settingsModel, countdown, cycleElapsed, budgetMeter, spark, heroState, parsePrefs, setPref, timed, PREFS_KEY } from "../../mod/lib/settings.js";
import { settingsView, filterChips } from "../../mod/lib/view.js";

const NOW = Date.parse("2026-11-19T12:43:00Z");
const iso = (msFromNow) => new Date(NOW + msFromNow).toISOString();
const recent = (points) => points.map((p, i) => ({ at: iso(-(i + 1) * 300_000), durationMs: 900, points: p, pushed: 0, pulled: 0 })); // newest first

const SYNC = {
  repo: "o/r", project: "hgs-sandbox", lastCycle: { startedAt: iso(-62_000), finishedAt: iso(-58_000), durationMs: 4000, points: 3, pulled: 0, pushed: 0 },
  nextCycleAt: iso(250_000), running: false, cycleIntervalS: 300,
  recent: recent([3, 3, 8, 3]), budget: { remaining: 4812, limit: 5000, resetAt: "2026-11-19T13:00:00Z" }, paused: null,
};
const CTX = {
  cfg: { hubUrl: "http://127.0.0.1:4545", token: "hgs_abcdefghijk3f9a" }, meta: { me: { name: "tiago", role: "write" }, repo: "tiago/hgs-sandbox", project: { title: "hgs-sandbox" } },
  sync: SYNC, connection: "live", since: NOW - (2 * 3600 + 14 * 60) * 1000, lastEventAt: NOW - 12_000, latencyMs: 38,
  filters: { assignee: "tiago", label: "bug" }, chips: filterChips({ assignee: "tiago", label: "bug" }), prefs: parsePrefs(null), configPath: "~/.config/herdr-gh-sync/config.json", version: "0.1.0", now: NOW,
};

test("countdown: m:ss to the next cycle, never negative", () => {
  expect(countdown(iso(250_000), NOW)).toBe("4:10");
  expect(countdown(iso(9_000), NOW)).toBe("0:09");
  expect(countdown(iso(-5_000), NOW)).toBe("0:00");
  expect(countdown(null, NOW)).toBe(null);
});

test("cycle bar: the elapsed part of the cycle, 0..1", () => {
  expect(cycleElapsed(iso(225_000), 300, NOW)).toBeCloseTo(0.25);
  expect(cycleElapsed(iso(-1_000), 300, NOW)).toBe(1);
  expect(cycleElapsed(iso(900_000), 300, NOW)).toBe(0);
  expect(cycleElapsed(null, 300, NOW)).toBe(0);
});

test("budget meter: used / limit, the fraction, the 90 % pause tick", () => {
  const b = budgetMeter({ remaining: 4812, limit: 5000, resetAt: "2026-11-19T13:00:00Z" });
  expect(b.used).toBe(188);
  expect(b.fraction).toBeCloseTo(0.0376);
  expect(b.text).toBe("188");
  expect(b.limitText).toBe("/ 5,000");
  expect(b.left).toMatch(/^4,812 left · resets \d\d:\d\d$/);
  expect(b.tick).toBe(0.9);
  expect(b.pauseNote).toBe("pauses at 90 %");
  expect(budgetMeter({ remaining: -3, limit: 5000 }).fraction).toBe(1);
  expect(budgetMeter(null)).toBe(null);
});

test("spark: oldest to newest, heights normalized to the max points, the latest marked", () => {
  const s = spark(recent([3, 3, 8, 3]));
  expect(s.bars.map((b) => b.h)).toEqual([10, 26, 10, 10]);
  expect(s.bars.map((b) => b.now)).toEqual([false, false, false, true]);
  expect(s.caption).toBe("last 4 cycles");
  expect(s.detail).toMatch(/^3 points each, 8 at \d\d:\d\d$/);
  expect(spark(recent([0, 0])).bars.map((b) => b.h)).toEqual([2, 2]);
  expect(spark(recent([2, 2])).detail).toBe("2 points each");
  expect(spark(recent(Array(15).fill(1))).bars.length).toBe(12);
  expect(spark([])).toBe(null);
});

test("hero: live, reconnecting, refused and unreachable states", () => {
  expect(heroState("live")).toEqual({ tone: "ok", pill: "Live" });
  expect(heroState("reconnecting")).toEqual({ tone: "working", pill: "Reconnecting" });
  expect(heroState("connecting")).toEqual({ tone: "working", pill: "Connecting" });
  expect(heroState("refused")).toEqual({ tone: "blocked", pill: "Token refused" });
  expect(heroState("unreachable")).toEqual({ tone: "blocked", pill: "Offline" });
  expect(heroState("signedOut")).toEqual({ tone: "none", pill: "Not signed in" });
});

test("settings model: hero card with URL, latency, connected and last event", () => {
  const m = settingsModel(CTX);
  expect(m.hero).toMatchObject({ tone: "ok", pill: "Live", title: "hgs-sandbox", url: "http://127.0.0.1:4545", footer: "tiago/hgs-sandbox · hgs-sandbox" });
  expect(m.hero.stats).toEqual([{ k: "Latency", v: "38 ms" }, { k: "Connected", v: "2h 14m" }, { k: "Last event", v: "12 s" }]);
  const off = settingsModel({ ...CTX, connection: "unreachable", latencyMs: null });
  expect(off.hero.tone).toBe("blocked");
  expect(off.hero.stats[0].v).toBe("—");
  expect(off.hero.stats[1].v).toBe("—");
});

test("settings model: sync health pill, countdown, bar and stats", () => {
  const m = settingsModel(CTX);
  expect(m.sync.pill).toEqual({ text: "Healthy", tone: "ok" });
  expect(m.sync.countdown).toBe("4:10");
  expect(m.sync.until).toMatch(/^until the next cycle · \d\d:\d\d$/);
  expect(m.sync.bar).toBeCloseTo(50 / 300);
  expect(m.sync.stats).toEqual([{ k: "Last fetch", v: expect.stringMatching(/^\d\d:\d\d · 4 s$/) }]);
  // No Waiting or Errors rows, and no error pill, even from a hub that still sends the old fields.
  const old = settingsModel({ ...CTX, sync: { ...SYNC, queueLength: 2, errors: [{}] } }).sync;
  expect(old.pill).toEqual({ text: "Healthy", tone: "ok" });
  expect(old.stats.map((x) => x.k)).toEqual(["Last fetch"]);
  const paused = settingsModel({ ...CTX, sync: { ...SYNC, paused: { since: iso(-60_000), reason: "budget" } } }).sync;
  expect(paused.pill.tone).toBe("working");
  expect(paused.pill.text).toMatch(/^Paused since \d\d:\d\d$/);
  expect(paused.until).toBe("waiting for GitHub");
  expect(settingsModel({ ...CTX, sync: { ...SYNC, running: true } }).sync.until).toBe("a cycle is running");
});

test("settings model: token card, pane options and footer", () => {
  const m = settingsModel(CTX);
  expect(m.token).toEqual({ initials: "TI", login: "tiago", role: "write", line: "Token ••••3f9a · from hgs login" });
  expect(m.pane.switches).toEqual([{ key: "foldArchive", text: "Fold Archive by default", on: true }, { key: "highlight", text: "Highlight live changes", on: true }, { key: "sidebarProgress", text: "Show issue progress in Herdr's Agents sidebar", on: true }, { key: "fetchBase", text: "Fetch the base branch every 5 minutes", on: true }]);
  expect(m.pane.badge).toEqual({ text: "Issues button shows", options: [{ value: "needsYou", text: "Needs you", on: true }, { value: "myOpen", text: "My open", on: false }, { value: "nothing", text: "Nothing", on: false }] });
  expect(m.pane.filters).toBe("@tiago · bug");
  expect(m.footer).toEqual({ config: "~/.config/herdr-gh-sync/config.json", versions: "pane 0.1.0" });
});

test("settings model signed out: hero and pane only", () => {
  const m = settingsModel({ ...CTX, cfg: null, meta: null, sync: null, connection: "signedOut", chips: [] });
  expect(m.hero).toMatchObject({ tone: "none", pill: "Not signed in", url: "—" });
  expect(m.sync).toBe(null);
  expect(m.budget).toBe(null);
  expect(m.token).toBe(null);
  expect(m.pane.filters).toBe("none");
});

test("prefs: defaults, unknown values ignored, set one", () => {
  expect(PREFS_KEY).toBe("herdr-gh-sync.prefs");
  expect(parsePrefs(null)).toEqual({ foldArchive: true, highlight: true, badge: "needsYou", sidebarProgress: true, fetchBase: true });
  expect(parsePrefs({ foldArchive: false, badge: "bogus", x: 1 })).toEqual({ foldArchive: false, highlight: true, badge: "needsYou", sidebarProgress: true, fetchBase: true });
  expect(setPref(parsePrefs(null), "badge", "myOpen").badge).toBe("myOpen");
  expect(setPref(parsePrefs(null), "foldArchive", false).foldArchive).toBe(false);
});

test("timed: resolves the value and the round trip in ms", async () => {
  let t = 1000;
  const r = await timed(async () => { t += 38; return "ok"; }, () => t);
  expect(r).toEqual({ value: "ok", ms: 38 });
});

test("settingsView delegates to the settings model", () => {
  const { chips, ...ctx } = CTX;
  expect(settingsView(ctx)).toEqual(settingsModel(CTX));
});

import { DEFAULT_START_PROMPT, DEFAULT_REVIEW_PROMPT, parseLaunch } from "../../mod/lib/runs.js";
test("prefs default sidebarProgress on", () => { expect(parsePrefs({})).toMatchObject({ sidebarProgress: true }); });
test("the needsFirst pref is gone (Needs you is always first)", () => { expect(Object.keys(parsePrefs({ needsFirst: false }))).not.toContain("needsFirst"); });
test("settingsModel lists the sidebar switch and the start block", () => {
  const launch = parseLaunch({ launch: { argv: ["claude"], program: "claude" } });
  const m = settingsModel({ ...CTX, launch, knownAgents: ["claude", "codex"] });
  expect(m.pane.switches.find((s) => s.key === "sidebarProgress")).toEqual({ key: "sidebarProgress", text: "Show issue progress in Herdr's Agents sidebar", on: true });
  expect(m.start.agents).toEqual([{ key: "claude", name: "claude", on: true }, { key: "codex", name: "codex", on: false }]);
  expect(m.start).toMatchObject({ name: "lead-{n}", prompt: DEFAULT_START_PROMPT, reviewPrompt: DEFAULT_REVIEW_PROMPT, promptIsDefault: true, reviewIsDefault: true });
  const custom = settingsModel({ ...CTX, launch: parseLaunch({ launch: { argv: ["codex"], prompt: "go" }, reviewPrompt: "look" }), knownAgents: ["claude", "codex"] });
  expect(custom.start).toMatchObject({ promptIsDefault: false, reviewIsDefault: false });
  expect(custom.start.agents[1].on).toBe(true);
});

test("the fetch switch is on by default and listed under This pane", () => {
  expect(parsePrefs({}).fetchBase).toBe(true);
  expect(parsePrefs({ fetchBase: false }).fetchBase).toBe(false);
  expect(parsePrefs({ fetchBase: "no" }).fetchBase).toBe(true);
});
