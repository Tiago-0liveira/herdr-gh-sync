import { expect, test } from "bun:test";
import { paneState, issuesButtonMark, errorInfo, PANE_STATES } from "../../mod/lib/hubstate.js";

const at = (h, m = 0) => new Date(2026, 10, 30, h, m).getTime();
const iso = (t) => new Date(t).toISOString();
const NOW = at(15, 36);
const repoSpace = { spaceId: "s1", name: "api", kind: "repo", repo: "tiago/api", folder: "/x/api" };
const on = { answer: "on", port: 7420, token: "t", project: null };
const sync = (o = {}) => ({ state: "live", stateSince: iso(at(15)), lastCycle: { finishedAt: iso(at(15, 32)) }, nextCycleAt: iso(at(15, 37)), running: false, cycleIntervalS: 300, ...o });

test("the states", () => {
  expect(PANE_STATES).toEqual(["new", "off", "never", "notRepo", "otherMachine", "starting", "live", "asleep", "waking", "paused", "error"]);
});

test("paneState: Spaces that can't sync, and the answers", () => {
  expect(paneState({ space: null }).state).toBe("notRepo");
  expect(paneState({ space: { kind: "notRepo", folder: "/n" } }).state).toBe("notRepo");
  expect(paneState({ space: { kind: "otherMachine", machine: "vps" } }).state).toBe("otherMachine");
  expect(paneState({ space: repoSpace, registryEntry: null }).state).toBe("new");
  expect(paneState({ space: repoSpace, registryEntry: { answer: null } }).state).toBe("new");
  expect(paneState({ space: repoSpace, registryEntry: { answer: "off" } }).state).toBe("off");
  expect(paneState({ space: repoSpace, registryEntry: { answer: "never" } }).state).toBe("never");
  for (const s of ["new", "off", "never", "notRepo"]) expect(paneState({ space: repoSpace, registryEntry: s === "new" ? null : { answer: s } }).strip).toBe(null);
});

test("paneState: on, no /sync yet → starting; the hub's state otherwise; an old hub without state → live or paused", () => {
  expect(paneState({ space: repoSpace, registryEntry: on, sync: null, connection: "connecting" }).state).toBe("starting");
  expect(paneState({ space: repoSpace, registryEntry: on, sync: sync({ state: "asleep" }) }).state).toBe("asleep");
  expect(paneState({ space: repoSpace, registryEntry: on, sync: sync({ state: undefined }) }).state).toBe("live");
  expect(paneState({ space: repoSpace, registryEntry: on, sync: sync({ state: undefined, paused: { since: iso(at(15)) } }) }).state).toBe("paused");
});

test("paneState: the hub process died (unreachable, nothing from /sync) is an error", () => {
  const p = paneState({ space: repoSpace, registryEntry: on, sync: null, connection: "unreachable" });
  expect(p.state).toBe("error");
  expect(p.error).toEqual({ cause: "unreachable_hub", message: null });
});

test("strip: starting, with and without a stored board", () => {
  expect(paneState({ space: repoSpace, registryEntry: on, sync: null, now: NOW }).strip).toEqual({ mark: "spinner", tone: "muted", parts: [{ text: "Starting · first fetch from GitHub…", tone: "sec" }], tooltip: null });
  const fri = new Date(2026, 10, 27, 18, 2).getTime();
  const p = paneState({ space: repoSpace, registryEntry: on, sync: sync({ state: "starting", lastCycle: { finishedAt: iso(fri) } }), hasStored: true, now: NOW });
  expect(p.strip.parts[0].text).toBe("Starting · showing Fri 18:02");
});

test("strip: live is v3's dot and fetch line", () => {
  const p = paneState({ space: repoSpace, registryEntry: on, sync: sync(), hasStored: true, now: NOW });
  expect(p.strip).toEqual({ mark: "dot", tone: "ansi2", parts: [{ text: "Fetched 15:32 · next 1m", tone: "sec" }], tooltip: null });
});

test("strip: asleep is quiet; the last fetch goes to the tooltip in the panel, \"showing\" on the Board tab", () => {
  const y = sync({ state: "asleep", stateSince: iso(at(15, 14)), lastCycle: { finishedAt: iso(at(15, 12)) } });
  const p = paneState({ space: repoSpace, registryEntry: on, sync: y, hasStored: true, now: NOW });
  expect(p.strip).toEqual({ mark: "moon", tone: "muted", parts: [{ text: "Asleep since 15:14", tone: "muted" }, { text: "· wakes when you use Herdr", tone: "sec" }], tooltip: "last fetch 15:12" });
  expect(p.summary).toBe("Asleep since 15:14 · showing 15:12 · wakes when you use Herdr");
  expect(paneState({ space: repoSpace, registryEntry: on, sync: y, hasStored: true, now: NOW, wide: false }).summary).toBe("Asleep since 15:14");
});

test("strip: waking, paused, error with a stored board; error with nothing stored has no strip", () => {
  const w = paneState({ space: repoSpace, registryEntry: on, sync: sync({ state: "waking", lastCycle: { finishedAt: iso(at(15, 12)) } }), hasStored: true, now: NOW });
  expect(w.strip).toMatchObject({ mark: "spinner", parts: [{ text: "Waking now · fetching… · last 15:12", tone: "sec" }] });
  const p = paneState({ space: repoSpace, registryEntry: on, sync: sync({ state: "paused", pausedUntil: iso(at(16)), lastCycle: { finishedAt: iso(at(15, 42)) } }), hasStored: true, now: NOW });
  expect(p.strip).toEqual({ mark: "dot", tone: "working", parts: [{ text: "Paused until 16:00", tone: "working" }, { text: "· showing 15:42", tone: "sec" }], tooltip: null });
  const e = sync({ state: "error", stateSince: iso(at(15, 17)), error: { cause: "no_access", message: "x" }, lastCycle: { finishedAt: iso(at(15, 12)) } });
  expect(paneState({ space: repoSpace, registryEntry: on, sync: e, hasStored: true, now: NOW }).strip).toEqual({ mark: "dot", tone: "blocked", parts: [{ text: "Can't fetch since 15:17", tone: "blocked" }, { text: "· showing 15:12", tone: "sec" }], tooltip: null });
  expect(paneState({ space: repoSpace, registryEntry: on, sync: e, hasStored: false, now: NOW }).strip).toBe(null);
});

test("errorInfo: each cause's icon, heading, text and buttons", () => {
  const a = errorInfo("no_access", { repo: "tiago/api", login: "tiago" });
  expect(a).toMatchObject({ icon: "key", heading: "Can't read tiago/api", text: "GitHub says @tiago has no access to this repo. Ask its owner for access, or check which account gh uses.", tip: "can't read tiago/api as @tiago" });
  expect(a.buttons).toEqual([{ id: "err-retry", text: "Try again", kind: "secondary", act: "retry" }, { id: "err-status", text: "gh auth status", kind: "plain", act: "terminal", argv: ["gh", "auth", "status"] }]);
  const s = errorInfo("no_project_scope", { repo: "r", copyAt: iso(at(15, 12)) });
  expect(s.heading).toBe("The GitHub login lacks the project scope");
  expect(s.text).toBe("The hub needs it to read each issue's Status. The board shows the copy from 15:12 until it is added.");
  expect(s.buttons).toEqual([{ id: "err-scope", text: "Add the scope", kind: "primary", act: "terminal", argv: ["gh", "auth", "refresh", "-s", "project"] }]);
  expect(errorInfo("no_project_scope", { repo: "r" }).text).toBe("The hub needs it to read each issue's Status.");
  expect(errorInfo("not_logged_in", {})).toMatchObject({ icon: "key", heading: "Not logged in to GitHub", buttons: [{ act: "terminal", argv: ["gh", "auth", "login"] }] });
  const d = errorInfo("start_failed", { message: "port 7423 is already in use" });
  expect(d).toMatchObject({ icon: "unplug", heading: "The hub for this repo didn't start", text: "port 7423 is already in use. Nothing was erased." });
  expect(d.buttons.map((b) => b.act)).toEqual(["retry", "log"]);
  expect(errorInfo("unreachable_hub", {})).toMatchObject({ icon: "unplug", heading: "Can't reach the hub", buttons: [] });
  expect(errorInfo("weird", { message: "boom" })).toMatchObject({ icon: "unplug", heading: "The hub can't read GitHub", text: "boom" });
});

test("issuesButtonMark: a count wins; marks and tooltips per state", () => {
  const base = { repo: "tiago/api", login: "tiago", now: NOW };
  expect(issuesButtonMark({ ...base, state: "live", count: 2 })).toMatchObject({ mark: null, dim: false, plus: null });
  expect(issuesButtonMark({ ...base, state: "starting" })).toEqual({ mark: "spinner", tone: "muted", dim: false, tooltip: "Issues · starting tiago/api", plus: null });
  expect(issuesButtonMark({ ...base, state: "waking" }).tooltip).toBe("Issues · tiago/api is waking now");
  expect(issuesButtonMark({ ...base, state: "asleep", sync: sync({ state: "asleep", stateSince: iso(at(15, 14)) }) })).toMatchObject({ mark: "moon", tone: "dim", tooltip: "Issues · tiago/api is asleep since 15:14 · wakes when you use Herdr" });
  expect(issuesButtonMark({ ...base, state: "paused", sync: sync({ state: "paused", pausedUntil: iso(at(16)), account: { remaining: 480 } }) })).toMatchObject({ mark: "dot", tone: "working", tooltip: "Issues · hubs paused until 16:00 · 480 points left this hour" });
  expect(issuesButtonMark({ ...base, state: "error", error: { cause: "no_access" } })).toMatchObject({ mark: "dot", tone: "blocked", tooltip: "Issues · can't read tiago/api as @tiago" });
  expect(issuesButtonMark({ ...base, state: "new" })).toMatchObject({ mark: "dot", tone: "accent", tooltip: "Issues · tiago/api isn't synced yet · click to choose" });
  expect(issuesButtonMark({ ...base, state: "off" })).toEqual({ mark: null, tone: null, dim: true, tooltip: "Issues · hgs sync is off for tiago/api", plus: null });
  expect(issuesButtonMark({ ...base, state: "never" }).dim).toBe(true);
  expect(issuesButtonMark({ state: "notRepo" })).toMatchObject({ dim: true, tooltip: "Issues · this Space isn't a GitHub repo" });
  expect(issuesButtonMark({ state: "otherMachine", machine: "vps" })).toMatchObject({ dim: true, tooltip: "Issues · this Space runs on vps" });
  expect(issuesButtonMark({ ...base, state: "live" })).toMatchObject({ mark: null, tooltip: null });
});

test("issuesButtonMark: +1 for a question in another repo, after the count when there is one", () => {
  const elsewhere = [{ repo: "tiago/web", space: "web", count: 1 }];
  expect(issuesButtonMark({ repo: "tiago/api", state: "live", count: 0, elsewhere })).toMatchObject({ plus: "+1", tooltip: "Issues · nothing waiting here · 1 question in tiago/web (Space web)" });
  expect(issuesButtonMark({ repo: "tiago/api", state: "live", count: 2, elsewhere: [...elsewhere, { repo: "o/x", space: "x", count: 2 }] })).toMatchObject({ plus: "+3", tooltip: null });
});

test("paneState: F1's extras: starting (hgs is starting the hub), startError, hasSnapshot", () => {
  expect(paneState({ space: repoSpace, registryEntry: on, sync: null, connection: "signedOut", starting: true }).state).toBe("starting");
  const e = paneState({ space: repoSpace, registryEntry: on, sync: null, connection: "signedOut", startError: "port 7423 is already in use" });
  expect(e).toMatchObject({ state: "error", error: { cause: "start_failed", message: "port 7423 is already in use" } });
  const y = sync({ state: "asleep", stateSince: iso(at(15, 14)) });
  expect(paneState({ space: repoSpace, registryEntry: on, sync: y, hasSnapshot: true, now: NOW }).strip.tooltip).toBe("last fetch 15:32");
  expect(errorInfo("start", { message: "x" }).heading).toBe("The hub for this repo didn't start");
});

test("issuesButtonMark: needsYou is the count", () => {
  expect(issuesButtonMark({ repo: "r", state: "starting", needsYou: 2 }).mark).toBe(null);
});

test("a hub hgs is still starting shows Starting even while its port refuses (review I1)", () => {
  expect(paneState({ space: repoSpace, registryEntry: on, sync: null, connection: "unreachable", starting: true }).state).toBe("starting");
});
