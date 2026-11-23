import { expect, test } from "bun:test";
import { ago, clock, cycleStrip, errorRetry, fieldLabel, issueId, pausedBanner, short, syncBadge, syncMeta, syncTooltip } from "../../mod/lib/format.js";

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
  lastCycle: { startedAt: at(12, 40, 50), finishedAt: at(12, 41), durationMs: 10000, points: 3, pulled: 1, pushed: 0 },
  nextCycleAt: at(12, 46), queueLength: 3, errors: [{ issue: "12", field: "assignees", message: "x" }], ...o,
});

test("cycleStrip per breakpoint", () => {
  expect(cycleStrip(sync(), "narrow", NOW)).toBe("next 3m · 3 waiting · 1 error");
  expect(cycleStrip(sync(), "default", NOW)).toBe("Cycle 12:41 · next 3m · 3 waiting · 1 error");
  expect(cycleStrip(sync(), "wide", NOW)).toBe("Last cycle 12:41 · next 12:46 (in 3m) · 3 changes waiting · 1 error");
  expect(cycleStrip(sync(), "board", NOW)).toBe("Last cycle 12:41 · next 12:46 (in 3m) · 3 changes waiting · 1 error");
});

test("cycleStrip shows waiting and errors only when non-zero, and pluralises errors", () => {
  expect(cycleStrip(sync({ queueLength: 0, errors: [] }), "default", NOW)).toBe("Cycle 12:41 · next 3m");
  expect(cycleStrip(sync({ errors: [{}, {}] }), "narrow", NOW)).toBe("next 3m · 3 waiting · 2 errors");
});

test("cycleStrip before the first cycle and while one runs", () => {
  expect(cycleStrip(sync({ lastCycle: null, nextCycleAt: null, queueLength: 0, errors: [] }), "default", NOW)).toBe("No cycle yet");
  expect(cycleStrip(sync({ running: true, queueLength: 0, errors: [] }), "default", NOW)).toBe("Cycle 12:41 · cycle running");
});

test("pausedBanner is the exact copy", () => {
  expect(pausedBanner(sync({ paused: { since: at(12, 20), reason: "unreachable", banner: "" } }))).toBe("GitHub sync paused since 12:20, 3 changes waiting");
});

const issue = (o = {}) => ({ id: "108", number: 108, sync: { state: "synced", matchedAt: at(12, 39), pendingFields: [], conflicts: [], errors: [] }, ...o });

test("syncMeta", () => {
  expect(syncMeta(issue(), NOW)).toBe("synced 4 min ago");
  expect(syncMeta(issue({ sync: { ...issue().sync, state: "conflict" } }), NOW)).toBe("synced 4 min ago");
  expect(syncMeta(issue({ sync: { ...issue().sync, state: "pending", matchedAt: at(12, 21) } }), NOW)).toBe("last matched GitHub 22 min ago");
  expect(syncMeta(issue({ id: "L-3", number: null, sync: { ...issue().sync, state: "pending", matchedAt: null } }), NOW)).toBe("not on GitHub yet");
});

test("syncTooltip uses the §3 copy", () => {
  expect(syncTooltip(issue(), NOW)).toBe("Synced 4 min ago");
  expect(syncTooltip(issue({ sync: { ...issue().sync, state: "pending", matchedAt: at(12, 34), pendingFields: ["title", "labels"] } }), NOW)).toBe("Pending: 2 hub changes not on GitHub yet · synced 9 min ago");
  expect(syncTooltip(issue({ sync: { ...issue().sync, state: "pending", pendingFields: ["title"] } }), NOW)).toBe("Pending: 1 hub change not on GitHub yet · synced 4 min ago");
  expect(syncTooltip(issue({ sync: { ...issue().sync, state: "conflict" } }), NOW)).toBe("Conflict: hub value kept; GitHub's is in a comment");
  const err = { field: "assignees", message: "m", attempts: 3, firstFailedAt: at(12, 20), nextTryAt: at(12, 46), permanent: false };
  expect(syncTooltip(issue({ sync: { ...issue().sync, state: "error", errors: [err] } }), NOW)).toBe("Push failed: Assignees · next try 12:46");
  expect(syncTooltip(issue({ id: "L-3", number: null, sync: { ...issue().sync, state: "pending", matchedAt: null } }), NOW, at(12, 46))).toBe("Created in the hub · gets a number at 12:46");
});

test("syncBadge", () => {
  expect(syncBadge(issue())).toBe("Synced");
  expect(syncBadge(issue({ sync: { ...issue().sync, state: "pending", pendingFields: ["a", "b"] } }))).toBe("Pending · 2 changes");
  expect(syncBadge(issue({ sync: { ...issue().sync, state: "pending", pendingFields: ["a"] } }))).toBe("Pending · 1 change");
  expect(syncBadge(issue({ sync: { ...issue().sync, state: "conflict" } }))).toBe("Conflict");
  expect(syncBadge(issue({ sync: { ...issue().sync, state: "error" } }))).toBe("! Error");
});

test("errorRetry", () => {
  const err = { field: "assignees", message: "m", attempts: 3, firstFailedAt: at(12, 20), nextTryAt: at(12, 46), permanent: false };
  expect(errorRetry(err, NOW)).toBe("The hub retries every cycle: failed 3 times since 12:20, next try 12:46.");
  expect(errorRetry({ ...err, attempts: 1 }, NOW)).toBe("The hub retries every cycle: failed once since 12:20, next try 12:46.");
  expect(errorRetry({ ...err, nextTryAt: null }, NOW)).toBe("The hub retries every cycle: failed 3 times since 12:20, next try at the next cycle.");
  expect(errorRetry({ ...err, permanent: true }, NOW)).toBe("GitHub refused it. Change the field to try again.");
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
