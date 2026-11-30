import { expect, test } from "bun:test";
import { estimate, chooseTotals, hourView, todayView, usageView, round100, LIMIT, FLOOR } from "../../mod/lib/usage.js";

// Local times throughout: the design's examples are wall-clock (resets 16:00).
const at = (h, m = 0, s = 0) => new Date(2026, 10, 30, h, m, s).getTime();
const iso = (t) => new Date(t).toISOString();
const reading = (h, m, used, o = {}) => ({ limit: 5000, used, remaining: 5000 - used, resetAt: iso(at(16)), at: iso(at(h, m)), ...o });

test("constants: 5,000 an hour, hubs pause at 500 left", () => {
  expect(LIMIT).toBe(5000);
  expect(FLOOR).toBe(500);
  expect(round100(2649)).toBe(2600);
  expect(round100(2650)).toBe(2700);
});

test("estimate: ≈ 60–120 points an hour with no history", () => {
  expect(estimate(null)).toEqual({ low: 60, high: 120, measured: false, text: "≈ 60–120", sub: "points an hour", muted: false });
});

test("estimate: a repo synced before shows its average × 12, measured", () => {
  expect(estimate(8)).toEqual({ low: 96, high: 96, measured: true, text: "96", sub: "measured, an hour", muted: false });
  expect(estimate(null, { measuredPerHour: 130 })).toMatchObject({ low: 130, high: 130, measured: true, text: "130" });
});

test("estimate: an off row shows the figure in muted over \"if turned on\"", () => {
  expect(estimate(null, { on: false })).toMatchObject({ text: "≈ 60–120", sub: "if turned on", muted: true });
  expect(estimate(8, { on: false })).toMatchObject({ text: "96", sub: "if turned on", muted: true });
});

test("chooseTotals: none on", () => {
  const t = chooseTotals([{ on: false, ...estimate(null) }]);
  expect(t).toMatchObject({ count: 0, low: 0, high: 0, label: "No repos on", figure: "0", unit: "points an hour", pct: "0 % of your 5,000 an hour", lowFrac: 0, highFrac: 0 });
});

test("chooseTotals: two on, one measured at 120: ≈ 180–240 and 4–5 %", () => {
  const t = chooseTotals([{ on: true, ...estimate(10) }, { on: true, ...estimate(null) }, { on: false, ...estimate(null) }]);
  expect(t).toMatchObject({ count: 2, low: 180, high: 240, label: "2 repos on", figure: "≈ 180–240", pct: "4–5 % of your 5,000 an hour" });
  expect(t.lowFrac).toBeCloseTo(180 / 5000);
  expect(t.highFrac).toBeCloseTo(240 / 5000);
});

test("chooseTotals: one measured repo is one number", () => {
  expect(chooseTotals([{ on: true, ...estimate(8) }])).toMatchObject({ label: "1 repo on", figure: "≈ 96", pct: "2 % of your 5,000 an hour" });
});

test("hourView: no reading → the no-reading note with the last one known", () => {
  const v = hourView(null, 0, [], { now: at(15, 30), lastReading: reading(14, 40, 1088) });
  expect(v.noReading).toBe(true);
  expect(v.lines).toEqual([
    "No fresh reading: every hub is asleep, so nothing has asked GitHub since 14:40. Then it was 3,912 left of 5,000.",
    "Open a synced repo's pane to wake its hub and read again.",
  ]);
  expect(hourView(null, 0, [], { now: at(15, 30) }).lines[0]).toBe("No fresh reading: every hub is asleep, so nothing has asked GitHub yet.");
});

test("hourView: a reading from an hour that already reset is no reading", () => {
  const old = reading(14, 40, 1088, { resetAt: iso(at(15)) });
  const v = hourView(old, 0, [], { now: at(15, 30) });
  expect(v.noReading).toBe(true);
  expect(v.lines[0]).toContain("since 14:40");
});

test("hourView: the figure, the hour bar and the legend", () => {
  // used 1,672 = hubs 144 + else 1,528; left 3,328; resets 16:00, now 15:36.
  const acc = reading(15, 35, 1672);
  const v = hourView(acc, 144, [], { now: at(15, 36), login: "tiago" });
  expect(v.noReading).toBe(false);
  expect(v.figure).toBe("3,328");
  expect(v.figureLines).toEqual(["left of 5,000", "resets 16:00, in 24 min"]);
  expect(v.login).toBe("@tiago");
  expect(v.bar.hubs).toBeCloseTo(144 / 5000);
  expect(v.bar.else).toBeCloseTo(1528 / 5000);
  expect(v.bar.tick).toBeCloseTo(0.9);
  expect(v.legend).toEqual([{ kind: "hubs", label: "Hubs", value: "144" }, { kind: "else", label: "Everything else", value: "1,528" }, { kind: "left", label: "Left", value: "3,328" }]);
});

test("hourView: everything else is never under 0", () => {
  const v = hourView(reading(15, 35, 100), 144, [], { now: at(15, 36) });
  expect(v.legend[1].value).toBe("0");
  expect(v.bar.else).toBe(0);
});

test("hourView: pace is the growth of used over the last 15 minutes × 4", () => {
  const acc = reading(15, 36, 1672);
  const history = [reading(15, 10, 1000), reading(15, 21, 1400), reading(15, 30, 1600)];
  const v = hourView(acc, 144, history, { now: at(15, 36), hubsPace: 120 });
  // base = the newest reading at or before 15:21 → (1672 − 1400) over 15 min = 1,088 an hour
  expect(v.pace).toBe(1088);
  expect(v.paceText).toBe("1,088");
  expect(v.paceBar.hubs).toBeCloseTo(120 / 5000);
  expect(v.paceBar.else).toBeCloseTo(968 / 5000);
});

test("hourView: under 15 minutes of readings this hour → used ÷ the hours since it began", () => {
  const acc = reading(15, 10, 500);
  const v = hourView(acc, 0, [reading(15, 5, 400), reading(14, 50, 4000, { resetAt: iso(at(15)) })], { now: at(15, 10) });
  expect(v.pace).toBe(3000); // 500 in 10 minutes
});

test("hourView: keep under = (remaining − 500) ÷ hours to reset, capped at 5,000, ≥ 0", () => {
  const v = hourView(reading(15, 36, 1672), 0, [], { now: at(15, 36) });
  // (3328 − 500) ÷ 0.4 h = 7,070 → capped
  expect(v.keep).toBe(5000);
  expect(v.keepAtEnd).toBe(true);
  expect(v.keepFrac).toBe(1);
  const w = hourView(reading(15, 0, 3500), 0, [], { now: at(15, 0) });
  expect(w.keep).toBe(1000); // (1500 − 500) ÷ 1 h
  expect(w.keepAtEnd).toBe(false);
  expect(w.keepText).toEqual({ pre: "keep under ", num: "1,000", post: " an hour" });
  expect(hourView(reading(15, 0, 4500), 0, [], { now: at(15, 0) }).keep).toBe(0);
});

test("hourView: the quiet sentence lands rounded to 100", () => {
  // 15:36, left 3,328, pace from 15:21 (1,400 → 1,672) = 1,088/h, 0.4 h to go → 3,328 − 435 = 2,893 → 2,900
  const acc = reading(15, 36, 1672);
  const v = hourView(acc, 144, [reading(15, 21, 1400)], { now: at(15, 36), hubsPace: 120, login: "tiago" });
  expect(v.tooFast).toBe(false);
  expect(v.landing).toBe(2900);
  expect(v.sentence).toEqual({ icon: "check", iconTone: "ansi2", tone: "foreground", text: "At this pace you reach 16:00 with about 2,900 points left." });
  expect(v.footnote).toBe("Hubs pause at the tick, when 500 are left, so they never take your last points. Everything else is whatever uses @tiago's GitHub login besides the hubs: agents' gh commands and other tools.");
});

test("hourView: too fast: pause and run-out times, the hubs' share", () => {
  // 15:30, used 3,400 (left 1,600); from 15:15 at 2,675 → 725 in 15 min = 2,900/h. keep = 1,100 ÷ 0.5 = 2,200.
  const acc = reading(15, 30, 3400);
  const v = hourView(acc, 300, [reading(15, 15, 2675)], { now: at(15, 30), hubsPace: 216, login: "tiago" });
  expect(v.pace).toBe(2900);
  expect(v.keep).toBe(2200);
  expect(v.tooFast).toBe(true);
  expect(v.paceTone).toBe("working");
  // hubs pause when 500 left: 1,100 ÷ 2,900 h ≈ 22.8 min → 15:52; runs out: 1,600 ÷ 2,900 h ≈ 33 min → past 16:00
  expect(v.sentence).toEqual({ icon: "gauge", iconTone: "working", tone: "working", text: "Too fast. At this pace hubs pause at 15:52, before the reset at 16:00." });
  expect(v.footnote).toBe("Hubs are 216 of the 2,900. The rest is other tools on your login.");
  const w = hourView(reading(15, 30, 3400), 300, [reading(15, 15, 2200)], { now: at(15, 30), hubsPace: 216 });
  // 1,200 in 15 min = 4,800/h: pause at 15:43:45, out at 15:50
  expect(w.sentence.text).toBe("Too fast. At this pace hubs pause at 15:43 and your login runs out at 15:50, before the reset at 16:00.");
  expect(w.landing).toBe(0);
});

test("hourView: paused: the pill, no pace rows, the pause sentence", () => {
  const v = hourView(reading(15, 46, 4520), 400, [], { now: at(15, 50), paused: true, pausedSince: iso(at(15, 46)) });
  expect(v.paused).toBe(true);
  expect(v.pill).toBe("Hubs paused until 16:00");
  expect(v.figureTone).toBe("working");
  expect(v.showPace).toBe(false);
  expect(v.sentence).toEqual({ icon: "pause-circle", iconTone: "working", tone: "foreground", text: "Hubs stopped reading at 15:46 to leave you the last 500 points. They read again at 16:00." });
  // under 500 left counts as paused even without the flag
  expect(hourView(reading(15, 46, 4600), 0, [], { now: at(15, 50) }).paused).toBe(true);
});

test("todayView: total, forecast to midnight rounded to 100, bars and caption", () => {
  const byHour = Array(24).fill(0);
  byHour[9] = 100; byHour[10] = 120; byHour[13] = 318; byHour[14] = 92; byHour[15] = 50;
  // now 15:30 → 15.5 h since midnight; total 680 → 680 ÷ 15.5 × 8.5 = 372.9 → 1,052.9 → 1,100
  const v = todayView(byHour, at(15, 30));
  expect(v.total).toBe(680);
  expect(v.figure).toBe("680");
  expect(v.forecast).toBe(1100);
  expect(v.lines).toEqual(["points so far", "about 1,100 by midnight"]);
  expect(v.bars).toHaveLength(24);
  expect(v.bars[13]).toEqual({ kind: "past", h: 44 });
  expect(v.bars[9]).toEqual({ kind: "past", h: Math.round(100 / 318 * 44) });
  expect(v.bars[0]).toEqual({ kind: "empty", h: 2 });
  expect(v.bars[15]).toEqual({ kind: "now", h: Math.round(50 / 318 * 44) });
  expect(v.bars[16]).toEqual({ kind: "future", h: Math.round(44 / 318 * 44) }); // 680 ÷ 15.5 ≈ 44 an hour
  expect(v.axis).toEqual(["00", "06", "12", "18", "24"]);
  expect(v.caption).toBe("By hour. The peak was 13:00 with 318 points, 6 % of that hour's 5,000. Outlined bars are the forecast at today's average, 44 an hour. GitHub has no daily limit: the limit is 5,000 every hour.");
});

test("todayView: nothing yet", () => {
  const v = todayView(Array(24).fill(0), at(9));
  expect(v.total).toBe(0);
  expect(v.forecast).toBe(0);
  expect(v.caption).toBe("By hour. Nothing yet today. GitHub has no daily limit: the limit is 5,000 every hour.");
  expect(v.bars.every((b) => b.h <= 2)).toBe(true);
});

const sync = (o = {}) => ({
  state: "live", stateSince: iso(at(15)), lastCycle: { finishedAt: iso(at(15, 32)) }, sleepsAt: iso(at(16, 6)),
  account: reading(15, 32, 1672), points: { thisHour: 100, today: 400, byHour: Array(24).fill(0).map((_, i) => (i === 15 ? 100 : i === 10 ? 300 : 0)), avgPerFetch: 8 }, ...o,
});

test("usageView: the account is the newest reading of any hub; hubs sum; awake hubs' pace", () => {
  const repos = [
    { repo: "o/a", answer: "on", running: true, shown: false, sync: sync() },
    { repo: "o/b", answer: "on", running: true, shown: true, sync: sync({ state: "asleep", stateSince: iso(at(15, 14)), account: reading(15, 10, 1500), points: { thisHour: 44, today: 200, byHour: Array(24).fill(0), avgPerFetch: 6 } }) },
    { repo: "o/c", answer: "off", running: false, shown: false, sync: null, spaces: ["notes2"] },
    { repo: "o/d", answer: "on", running: false, shown: false, sync: null, lastFetchAt: iso(new Date(2026, 10, 27, 18, 2).getTime()) },
  ];
  const v = usageView({ account: null, repos, sleepAfterMin: 30, login: "tiago", now: at(15, 36), notListed: [{ name: "notes", why: "not a GitHub repo" }, { name: "vps-infra", why: "on vps" }] });
  expect(v.hour.figure).toBe("3,328");
  expect(v.hour.legend[0].value).toBe("144");
  expect(v.hour.paceBar.hubs).toBeCloseTo(96 / 5000); // only o/a is awake
  expect(v.repos.kicker).toBe("3 on · 1 awake");
  expect(v.repos.rows.map((r) => r.repo)).toEqual(["o/b", "o/a", "o/d", "o/c"]); // shown, on by points, stopped, off
  const [b, a, d, c] = v.repos.rows;
  expect(b).toMatchObject({ mark: "asleep", shown: true, on: true, line2: [{ text: "Asleep since 15:14 · last fetch 15:32", tone: "muted" }], cells: ["44", "200", "6"] });
  expect(a).toMatchObject({ mark: "live", line2: [{ text: "Fetched 15:32 · sleeps at 16:06 if left alone", tone: "muted" }], share: 1 });
  expect(b.share).toBeCloseTo(0.44);
  expect(d).toMatchObject({ mark: "stopped", on: true, line2: [{ text: "Stopped · no Space open · last fetch Fri 18:02", tone: "muted" }], cells: ["0", "0", "–"] });
  expect(c).toMatchObject({ mark: "off", on: false, line2: [{ text: "Off · Space notes2 is open", tone: "muted" }] });
  expect(v.repos.totals).toEqual(["144", "600"]);
  expect(v.sleep.options.map((o) => [o.text, o.on])).toEqual([["10 min", false], ["20 min", false], ["30 min", true], ["1 h", false], ["Never", false]]);
  expect(v.sleep.lines[0]).toContain("after 30 minutes in which nothing happened");
  expect(v.notListed).toBe("Not listed: notes (not a GitHub repo), vps-infra (on vps).");
  expect(v.today.total).toBe(400); // byHour summed: 300 + 100 + 0
});

test("usageView: row words for waking, paused, error, never, an agent working", () => {
  const rows = usageView({ repos: [
    { repo: "o/w", answer: "on", running: true, sync: sync({ state: "waking" }) },
    { repo: "o/p", answer: "on", running: true, sync: sync({ state: "paused", pausedUntil: iso(at(16)), lastCycle: { finishedAt: iso(at(15, 42)) } }) },
    { repo: "o/e", answer: "on", running: true, sync: sync({ state: "error", error: { cause: "no_project_scope", message: "x" } }) },
    { repo: "o/n", answer: "never", running: false, sync: null, lastFetchAt: iso(new Date(2026, 10, 12, 9).getTime()) },
    { repo: "o/g", answer: "on", running: true, agentWorking: true, sync: sync() },
    { repo: "o/s", answer: "on", running: true, sync: sync({ state: "starting", lastCycle: null }) },
  ], sleepAfterMin: 30, login: "tiago", now: at(15, 50) }).repos.rows;
  const by = Object.fromEntries(rows.map((r) => [r.repo, r]));
  expect(by["o/w"].line2[0].text).toBe("Waking now · fetching… · last 15:32");
  expect(by["o/p"].line2[0].text).toBe("Paused until 16:00 · last fetch 15:42");
  expect(by["o/e"].line2[0]).toEqual({ text: "The GitHub login lacks the project scope", tone: "blocked" });
  expect(by["o/e"].addScope).toBe(true);
  expect(by["o/n"].line2[0].text).toBe("Off · never asks · last fetch 12 Nov");
  expect(by["o/g"].line2[0].text).toBe("Fetched 15:32 · awake: an agent is working");
  expect(by["o/s"].line2[0].text).toBe("Starting · first fetch from GitHub…");
});

test("usageView: F1's notListed rows ({ name, kind, machine })", () => {
  const v = usageView({ repos: [], now: at(15), notListed: [{ name: "notes", kind: "notRepo" }, { name: "vps-infra", kind: "otherMachine", machine: "vps" }] });
  expect(v.notListed).toBe("Not listed: notes (not a GitHub repo), vps-infra (on vps).");
});

test("usageView: every hub asleep or stopped → no fresh reading, with the last one known", () => {
  const v = usageView({ repos: [{ repo: "o/b", answer: "on", running: true, sync: sync({ state: "asleep", account: reading(14, 40, 1088) }) }], login: "tiago", now: at(15, 30) });
  expect(v.hour.noReading).toBe(true);
  expect(v.hour.lines[0]).toBe("No fresh reading: every hub is asleep, so nothing has asked GitHub since 14:40. Then it was 3,912 left of 5,000.");
});

test("hourView: the pace window is 15 minutes before the newest reading, not before now (review M10)", () => {
  // Newest reading 15:30 (12 min old at 15:42): the base is the reading at or before 15:15, not 15:27.
  const acc = reading(15, 30, 1600);
  const v = hourView(acc, 0, [reading(15, 15, 1350), reading(15, 27, 1590)], { now: at(15, 42) });
  expect(v.pace).toBe(1000);
});

test("hourView: after the hourly reset with a hub awake, it waits for the next fetch instead of saying all asleep (final review M12)", () => {
  const acc = reading(15, 50, 1600); // resetAt 16:00
  const v = hourView(acc, 0, [], { now: at(16, 2), awake: true });
  expect(v.noReading).toBe(true);
  expect(v.lines[0]).toBe("New hour: waiting for the next fetch to read GitHub's numbers.");
  expect(hourView(acc, 0, [], { now: at(16, 2) }).lines[0]).toMatch(/every hub is asleep/);
});
