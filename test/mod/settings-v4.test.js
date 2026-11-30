// Settings v4: three tabs, GitHub usage, This repo (pane-design v4 "Settings: tabs, and GitHub usage").
import { test, expect } from "bun:test";
import { settingsModel, settingsTabKey, parseTab, SETTINGS_TABS, SETTINGS_TAB_KEY, parsePrefs } from "../../mod/lib/settings.js";
import { settingsView } from "../../mod/lib/view.js";

const at = (h, m = 0) => new Date(2026, 10, 30, h, m).getTime();
const iso = (t) => new Date(t).toISOString();
const NOW = at(15, 36);
const SYNC = {
  state: "live", stateSince: iso(at(15)), lastCycle: { startedAt: iso(at(15, 31)), finishedAt: iso(at(15, 32)), durationMs: 4000, points: 8 },
  nextCycleAt: iso(at(15, 37)), running: false, cycleIntervalS: 300, sleepsAt: iso(at(16, 6)),
  account: { limit: 5000, used: 1672, remaining: 3328, resetAt: iso(at(16)), at: iso(at(15, 32)) },
  points: { thisHour: 144, today: 600, byHour: Array(24).fill(0), avgPerFetch: 8 },
};
const BASE = { cfg: null, meta: null, sync: SYNC, connection: "live", since: NOW - 60_000, lastEventAt: NOW - 12_000, latencyMs: 38, prefs: parsePrefs(null), version: "0.2.0", now: NOW };

test("tabs: GitHub usage, This repo, This pane; the first time GitHub usage", () => {
  expect(SETTINGS_TABS.map((t) => [t.key, t.text])).toEqual([["usage", "GitHub usage"], ["repo", "This repo"], ["pane", "This pane"]]);
  expect(SETTINGS_TAB_KEY).toBe("herdr-gh-sync.settingsTab");
  expect(parseTab(null)).toBe("usage");
  expect(parseTab("bogus")).toBe("usage");
  expect(parseTab("pane")).toBe("pane");
  const m = settingsModel({ ...BASE, tab: "repo" });
  expect(m.tab).toBe("repo");
  expect(m.tabs.map((t) => t.on)).toEqual([false, true, false]);
});

test("← → on the tab row: previous or next tab, stopping at the ends", () => {
  expect(settingsTabKey("usage", "right")).toBe("repo");
  expect(settingsTabKey("repo", "right")).toBe("pane");
  expect(settingsTabKey("pane", "right")).toBe(null);
  expect(settingsTabKey("repo", "left")).toBe("usage");
  expect(settingsTabKey("usage", "left")).toBe(null);
  expect(settingsTabKey("usage", "enter")).toBe(null);
});

test("GitHub usage: the usage view from every hub", () => {
  const m = settingsView({ ...BASE, tab: "usage", usage: { repos: [{ repo: "tiago/api", answer: "on", running: true, shown: true, sync: SYNC }], sleepAfterMin: 30, login: "tiago" } });
  expect(m.usage.hour.figure).toBe("3,328");
  expect(m.usage.repos.rows[0]).toMatchObject({ repo: "tiago/api", shown: true });
  expect(m.usage.sleep.options.find((o) => o.on).value).toBe(30);
  expect(settingsModel({ ...BASE }).usage).toBe(null);
});

test("This repo: the hub card by state, its port, Spaces, Project with Change, Issues, the Fetch card and the GitHub login", () => {
  const thisRepo = { repo: "tiago/api", port: 7420, state: "live", sync: SYNC, spaces: ["api", "api-2"], project: { id: "P", number: 4, title: "Roadmap" }, login: "tiago", scopes: ["repo", "project"] };
  const r = settingsModel({ ...BASE, tab: "repo", thisRepo }).repo;
  expect(r.hero).toMatchObject({ tone: "ok", pill: "Live", icon: "server", title: "tiago/api", url: "127.0.0.1:7420" });
  expect(r.hero.stats).toEqual([{ k: "Latency", v: "38 ms" }, { k: "Connected", v: "1m" }, { k: "Last event", v: "12 s" }]);
  expect(r.rows).toEqual([
    { label: "Spaces", chips: ["api", "api-2"] },
    { label: "Project", project: { name: "Roadmap", number: "#4" }, change: true },
    { label: "Issues", text: "assigned to @tiago" },
  ]);
  expect(r.fetch.countdown).toBe("1:00");
  expect(r.login).toEqual({ initials: "TI", login: "tiago", line: "from gh · scopes repo, project" });
  const none = settingsModel({ ...BASE, thisRepo: { ...thisRepo, project: "none" } }).repo;
  expect(none.rows[1].project).toEqual({ name: "No Project", number: null });
});

test("This repo: the card takes the state; waking shows –:–– and \"waking now · fetching…\"", () => {
  const mk = (state, extra = {}) => settingsModel({ ...BASE, thisRepo: { repo: "r/x", port: 7421, state, sync: { ...SYNC, state, ...extra }, spaces: [], project: null, login: "t" } }).repo;
  expect(mk("asleep").hero).toMatchObject({ tone: "none", pill: "Asleep", icon: "moon" });
  expect(mk("paused").hero).toMatchObject({ tone: "working", pill: "Paused" });
  expect(mk("error").hero).toMatchObject({ tone: "blocked", pill: "Error" });
  const w = mk("waking");
  expect(w.hero).toMatchObject({ tone: "working", pill: "Waking" });
  expect(w.fetch).toMatchObject({ countdown: "–:––", countdownMuted: true, until: "waking now · fetching…" });
});

test("This repo when the shown Space's repo isn't synced", () => {
  expect(settingsModel({ ...BASE, thisRepo: { repo: "r/x", state: "off" } }).repo).toEqual({ hero: null, note: "hgs sync is off for r/x. Turn it on in GitHub usage." });
  expect(settingsModel({ ...BASE, thisRepo: { repo: "r/x", state: "new" } }).repo.note).toBe("hgs sync is off for r/x. Turn it on in GitHub usage.");
  expect(settingsModel({ ...BASE, thisRepo: { state: "notRepo" } }).repo.note).toBe("This Space isn't a GitHub repo.");
  expect(settingsModel({ ...BASE }).repo).toBe(null);
});
