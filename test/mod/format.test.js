import { expect, test } from "bun:test";
import * as format from "../../mod/lib/format.js";
import { ago, clock, cycleStrip, fieldLabel, issueId, pausedBanner, short } from "../../mod/lib/format.js";

// Local times, so HH:MM reads the same in any time zone.
const at = (h, m, s = 0) => new Date(2026, 10, 19, h, m, s).toISOString();
const NOW = Date.parse(at(12, 43));

test("ago", () => {
  expect(ago(at(12, 42, 30), NOW)).toBe("just now");
  expect(ago(at(12, 39), NOW)).toBe("4 min ago");
  expect(ago(at(10, 40), NOW)).toBe("2 h ago");
  expect(ago(new Date(2026, 10, 16, 12, 0).toISOString(), NOW)).toBe("3 d ago");
  expect(ago(null, NOW)).toBe("never");
});

test("short", () => {
  expect(short(at(12, 42, 30), NOW)).toBe("<1m");
  expect(short(at(12, 39), NOW)).toBe("4m");
  expect(short(at(10, 40), NOW)).toBe("2h");
  expect(short(new Date(2026, 10, 16, 12, 0).toISOString(), NOW)).toBe("3d");
});

test("clock is local HH:MM", () => expect(clock(at(9, 5))).toBe("09:05"));

test("issueId: GitHub number, else the hub-born id", () => {
  expect(issueId({ id: "108", number: 108 })).toBe("#108");
  expect(issueId({ id: "L-3", number: null })).toBe("L-3");
  expect(issueId({ id: "L-3", number: 125 })).toBe("#125");
});

const sync = (o = {}) => ({
  repo: "o/r", project: "hgs-sandbox", running: false, budget: null, paused: null,
  lastCycle: { startedAt: at(12, 40, 50), finishedAt: at(12, 41), durationMs: 10000, points: 3, pulled: 1 },
  nextCycleAt: at(12, 46), ...o,
});

test("cycleStrip per breakpoint: when it was fetched and the next fetch, nothing about waiting changes or errors", () => {
  expect(cycleStrip(sync(), "narrow", NOW)).toBe("next 3m");
  expect(cycleStrip(sync(), "default", NOW)).toBe("Fetched 12:41 · next 3m");
  expect(cycleStrip(sync(), "wide", NOW)).toBe("Fetched 12:41 · next 3m");
  expect(cycleStrip(sync(), "board", NOW)).toBe("Fetched 12:41 · next 12:46 (in 3m)");
  // A hub still sending the old fields never brings them back.
  for (const bp of ["narrow", "default", "wide", "board"]) {
    const t = cycleStrip(sync({ queueLength: 3, errors: [{}, {}] }), bp, NOW);
    expect(t).not.toContain("waiting");
    expect(t).not.toContain("error");
  }
});

test("cycleStrip before the first cycle and while one runs", () => {
  expect(cycleStrip(sync({ lastCycle: null, nextCycleAt: null }), "default", NOW)).toBe("No fetch yet");
  expect(cycleStrip(sync({ running: true }), "default", NOW)).toBe("Fetching… · last 12:41");
  expect(cycleStrip(sync({ running: true, lastCycle: null }), "default", NOW)).toBe("Fetching…");
});

test("pausedBanner is the exact copy", () => {
  expect(pausedBanner({ paused: { since: "2026-11-19T12:31:00" } })).toBe("GitHub fetch paused since 12:31");
});

test("the sync-state copy is gone", () => {
  for (const name of ["syncBadge", "syncTooltip", "syncMeta", "errorRetry"]) expect(format[name]).toBeUndefined();
});

test("fieldLabel names fields the way the board does", () => {
  expect(fieldLabel("assignees")).toBe("Assignees");
  expect(fieldLabel("labels")).toBe("Labels");
  expect(fieldLabel("body")).toBe("Description");
  expect(fieldLabel("Status")).toBe("Status");
  expect(fieldLabel("Start date")).toBe("Start date");
});

test("only https://github.com/ links are opened from the issue and PR buttons", async () => {
  const { githubLink } = await import("../../mod/lib/format.js");
  expect(githubLink("https://github.com/o/r/pull/33")).toBe("https://github.com/o/r/pull/33");
  for (const bad of ["", null, "http://github.com/o/r", "https://github.com.evil.example/x", "file:///etc/passwd", "-a Calculator", "https://gist.github.com/x", "https://github.com"]) expect(githubLink(bad)).toBeNull();
});

test("webLink lets only http(s) URLs with a host reach `open`: no apps, files, shares, options or relative paths", async () => {
  const { webLink } = await import("../../mod/lib/format.js");
  for (const ok of ["https://example.com", "http://example.com/a?b=c#d", "HTTPS://Example.com/x", "https://github.com/o/r/issues/1"]) expect(webLink(ok)).toBe(ok);
  for (const bad of ["", null, undefined, 42, "/System/Applications/Terminal.app", "file:///Users/me/run.command", "smb://host/share", "-R", "-a Calculator", "mailto:a@b.c",
    "javascript:alert(1)", "./x", "x/y", "https://", "http:///etc/passwd", "https:// example.com", "https://example.com/a b", "ftp://host/x", " https://example.com"]) expect(webLink(bad)).toBeNull();
});
