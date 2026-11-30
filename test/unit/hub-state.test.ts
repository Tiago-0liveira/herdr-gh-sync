import { test, expect, describe } from "bun:test";
import {
  CLOSED_SLEEP_MIN, FETCH_LOG_MS, effectiveProject, pointsSummary, pruneFetchLog, sleepDue, sleepsAt, stateAfterFetch, utcLocal,
} from "../../src/hub/state.ts";

const MIN = 60_000;
const T0 = Date.parse("2026-11-30T10:00:00Z");

describe("sleepDue", () => {
  test("Herdr open: due once sleepAfterMin passed since the last action", () => {
    const base = { lastActionAt: T0, lastCliAt: null, herdrOpen: true, sleepAfterMin: 30 };
    expect(sleepDue({ ...base, now: T0 + 29 * MIN })).toBe(false);
    expect(sleepDue({ ...base, now: T0 + 30 * MIN })).toBe(true);
  });
  test("Herdr open with sleepAfterMin 0 never sleeps", () => {
    expect(sleepDue({ now: T0 + 1000 * MIN, lastActionAt: T0, lastCliAt: null, herdrOpen: true, sleepAfterMin: 0 })).toBe(false);
  });
  test("Herdr closed: 10 minutes after the last hgs command, whatever sleepAfterMin says", () => {
    const base = { lastActionAt: T0 + 9 * MIN, lastCliAt: T0, herdrOpen: false, sleepAfterMin: 0 };
    expect(sleepDue({ ...base, now: T0 + 9 * MIN })).toBe(false);
    expect(sleepDue({ ...base, now: T0 + CLOSED_SLEEP_MIN * MIN })).toBe(true);
  });
  test("Herdr closed without any hgs command falls back to the last action", () => {
    expect(sleepDue({ now: T0 + 10 * MIN, lastActionAt: T0 + 1 * MIN, lastCliAt: null, herdrOpen: false, sleepAfterMin: 30 })).toBe(false);
    expect(sleepDue({ now: T0 + 11 * MIN, lastActionAt: T0 + 1 * MIN, lastCliAt: null, herdrOpen: false, sleepAfterMin: 30 })).toBe(true);
  });
});

describe("sleepsAt", () => {
  test("the time the rule fires if nothing happens", () => {
    expect(sleepsAt({ lastActionAt: T0, lastCliAt: null, herdrOpen: true, sleepAfterMin: 30 })).toBe(T0 + 30 * MIN);
    expect(sleepsAt({ lastActionAt: T0, lastCliAt: T0 - MIN, herdrOpen: false, sleepAfterMin: 30 })).toBe(T0 + 9 * MIN);
    expect(sleepsAt({ lastActionAt: T0, lastCliAt: null, herdrOpen: true, sleepAfterMin: 0 })).toBeNull();
  });
});

describe("stateAfterFetch", () => {
  test("ok → live; budget → paused until the reset; an error → error with its cause", () => {
    expect(stateAfterFetch({ kind: "ok" })).toEqual({ state: "live", error: null, pausedUntil: null });
    expect(stateAfterFetch({ kind: "budget", resetAt: "2026-11-30T11:00:00Z" })).toEqual({ state: "paused", error: null, pausedUntil: "2026-11-30T11:00:00Z" });
    expect(stateAfterFetch({ kind: "error", error: { cause: "unreachable", message: "network" } })).toEqual({ state: "error", error: { cause: "unreachable", message: "network" }, pausedUntil: null });
  });
});

describe("points", () => {
  const account = { limit: 5000, used: 300, remaining: 4700, resetAt: "2026-11-30T10:30:00Z", at: "2026-11-30T10:20:00Z" };
  const log = [
    { at: "2026-11-29T23:50:00Z", points: 4 }, // yesterday (UTC local)
    { at: "2026-11-30T00:10:00Z", points: 5 },
    { at: "2026-11-30T09:20:00Z", points: 6 }, // before the hour began (09:30)
    { at: "2026-11-30T09:40:00Z", points: 7 },
    { at: "2026-11-30T10:10:00Z", points: 8 },
  ];
  test("thisHour counts fetches since resetAt − 60 min; today and byHour use local time", () => {
    const p = pointsSummary({ fetchLog: log, account, now: T0 + 15 * MIN, local: utcLocal });
    expect(p.thisHour).toBe(15);
    expect(p.today).toBe(26);
    expect(p.byHour).toHaveLength(24);
    expect(p.byHour[0]).toBe(5);
    expect(p.byHour[9]).toBe(13);
    expect(p.byHour[10]).toBe(8);
    expect(p.byHour.reduce((a, b) => a + b, 0)).toBe(26);
    expect(p.avgPerFetch).toBe(6);
  });
  test("the reading's window has reset (asleep since) → thisHour 0, today unchanged", () => {
    const later = Date.parse("2026-11-30T13:00:00Z");
    const p = pointsSummary({ fetchLog: log, account, now: later, local: utcLocal });
    expect(p.thisHour).toBe(0);
    expect(p.today).toBe(26);
    expect(pointsSummary({ fetchLog: log, account, now: Date.parse(account.resetAt), local: utcLocal }).thisHour).toBe(0);
  });
  test("no reading → thisHour 0; no fetch → avgPerFetch null", () => {
    expect(pointsSummary({ fetchLog: log, account: null, now: T0, local: utcLocal }).thisHour).toBe(0);
    const empty = pointsSummary({ fetchLog: [], account, now: T0, local: utcLocal });
    expect(empty).toEqual({ thisHour: 0, today: 0, byHour: Array(24).fill(0), avgPerFetch: null });
  });
  test("avgPerFetch is the mean of the last 12 fetches", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ at: new Date(T0 - (20 - i) * MIN).toISOString(), points: i < 8 ? 100 : 6 }));
    expect(pointsSummary({ fetchLog: many, account, now: T0, local: utcLocal }).avgPerFetch).toBe(6);
  });
  test("the log keeps 48 hours", () => {
    const now = T0;
    const kept = pruneFetchLog([{ at: new Date(now - FETCH_LOG_MS - 1).toISOString(), points: 1 }, { at: new Date(now - FETCH_LOG_MS + 1).toISOString(), points: 2 }], now);
    expect(kept.map((e) => e.points)).toEqual([2]);
  });
});

describe("effectiveProject", () => {
  const a = { id: "PVT_a", number: 1, title: "A" }, b = { id: "PVT_b", number: 2, title: "B" };
  test("a chosen Project wins; none means none", () => {
    expect(effectiveProject({ id: "PVT_x", number: null, title: null }, [a])).toEqual({ id: "PVT_x", number: null, title: null });
    expect(effectiveProject("none", [a])).toBeNull();
  });
  test("a chosen Project saved without number or title (the migration) takes them from the linked list", () => {
    expect(effectiveProject({ id: "PVT_b", number: null, title: null }, [a, { ...b, statusOptions: [] } as typeof b])).toEqual(b);
    expect(effectiveProject({ id: "PVT_b", number: 9, title: "Mine" }, [b])).toEqual({ id: "PVT_b", number: 9, title: "Mine" });
  });
  test("not chosen: exactly one linked is used, several or none are not", () => {
    expect(effectiveProject(null, [a])).toEqual(a);
    expect(effectiveProject(null, [a, b])).toBeNull();
    expect(effectiveProject(null, [])).toBeNull();
    expect(effectiveProject(null, null)).toBeNull();
  });
});
