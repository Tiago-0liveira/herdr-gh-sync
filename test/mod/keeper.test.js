import { expect, test } from "bun:test";
import { startBackoff, failedStart, startDue, holdStarts, oldHub, resnapshotNeeded, leaseOk, hubsValue, chooseReposDue, fixArgv, shownHub, requestOf, notRepoFolders } from "../../mod/lib/keeper.js";
import { parseRegistry } from "../../mod/lib/registry.js";

const NOW = 1_000_000_000;

test("failed starts back off 30 s, 1 min, 2 min, then 5 min at most (final review I1)", () => {
  expect([1, 2, 3, 4, 9].map(startBackoff)).toEqual([30_000, 60_000, 120_000, 300_000, 300_000]);
  const a = failedStart(null, "port 7423 is already in use", NOW);
  expect(a).toEqual({ message: "port 7423 is already in use", at: NOW, count: 1, nextAt: NOW + 30_000 });
  const b = failedStart(a, "again", NOW + 30_000);
  expect(b.count).toBe(2);
  expect(b.nextAt).toBe(NOW + 30_000 + 60_000);
});

test("a failed start isn't planned again until it is due", () => {
  const err = { "a/b": failedStart(null, "x", NOW) };
  expect(startDue(err["a/b"], NOW + 29_000)).toBe(false);
  expect(startDue(err["a/b"], NOW + 30_000)).toBe(true);
  expect(startDue(undefined, NOW)).toBe(true);
  expect(holdStarts(["a/b", "c/d"], err, NOW + 1000)).toEqual(["c/d"]);
  expect(holdStarts(["A/B"], err, NOW + 1000)).toEqual([]);
});

test("a hub whose /sync has no state runs pre-v4 code (final review I6)", () => {
  expect(oldHub({ lastCycle: null, budget: null })).toBe(true);
  expect(oldHub({ state: "live" })).toBe(false);
  expect(oldHub(null)).toBe(false);
});

test("snapshot again when the first import or a Project switch is done (final review C1, I8)", () => {
  const ev = (type, data) => ({ type, data });
  expect(resnapshotNeeded({ state: "starting" }, ev("hub.state", { state: "live" }))).toBe(true);
  expect(resnapshotNeeded({ state: "waking" }, ev("hub.state", { state: "live" }))).toBe(true);
  expect(resnapshotNeeded({ state: "error" }, ev("hub.state", { state: "live" }))).toBe(true);
  expect(resnapshotNeeded({ state: "live" }, ev("hub.state", { state: "asleep" }))).toBe(false);
  expect(resnapshotNeeded({ state: "asleep" }, ev("hub.state", { state: "waking" }))).toBe(false);
  expect(resnapshotNeeded({ state: "live", project: { id: "P1" } }, ev("cycle", { state: "live", project: { id: "P2" } }))).toBe(true);
  expect(resnapshotNeeded({ state: "live", project: null }, ev("cycle", { state: "live", project: { id: "P2" } }))).toBe(true);
  expect(resnapshotNeeded({ state: "live", project: { id: "P1" } }, ev("cycle", { state: "live", project: { id: "P1" } }))).toBe(false);
  expect(resnapshotNeeded(null, ev("meta", {}))).toBe(true); // the hub's own "meta changed" event
  expect(resnapshotNeeded({ state: "live" }, ev("issue.updated", {}))).toBe(false);
});

test("one copy runs lifecycle work: the lease is mine, free, or stale after 30 s", () => {
  expect(leaseOk(null, "me", NOW)).toBe(true);
  expect(leaseOk({ owner: "me", at: NOW - 60_000 }, "me", NOW)).toBe(true);
  expect(leaseOk({ owner: "other", at: NOW - 5000 }, "me", NOW)).toBe(false);
  expect(leaseOk({ owner: "other", at: NOW - 31_000 }, "me", NOW)).toBe(true);
});

test("HUBS_KEY carries state, error and stateSince only (no strip text that changes every minute)", () => {
  const v = hubsValue({
    shown: { repo: "a/b", kind: "repo", space: "app", machine: null, state: "asleep", error: null, stateSince: "T", strip: { parts: [] } },
    elsewhere: [], busy: new Set(["a/b"]), errors: { "c/d": { message: "m", at: 1, count: 1, nextAt: 2 } }, login: "tiago", legacy: false,
  });
  expect(v).toEqual({ legacy: false, login: "tiago", shown: { repo: "a/b", kind: "repo", space: "app", machine: null, state: "asleep", error: null, stateSince: "T" },
    elsewhere: [], busy: ["a/b"], errors: { "c/d": { message: "m", nextAt: 2 } } });
});

test("shownHub: the shown Space's repo state from the hub's /sync", () => {
  const reg = parseRegistry(JSON.stringify({ repos: { "a/b": { answer: "on", port: 7420, token: "t" } } }));
  const row = { spaceId: "s", name: "app", kind: "repo", repo: "a/b", folder: "/w", machine: null, active: true };
  expect(shownHub(row, reg, { state: "asleep", stateSince: "T", error: null }, { busy: new Set(), errors: {} })).toMatchObject({ repo: "a/b", state: "asleep", stateSince: "T" });
  expect(shownHub(row, reg, null, { busy: new Set(["a/b"]), errors: {} }).state).toBe("starting");
  expect(shownHub(row, reg, null, { busy: new Set(), errors: { "a/b": { message: "m" } } })).toMatchObject({ state: "error", error: { cause: "start_failed", message: "m" } });
  expect(shownHub({ ...row, repo: "x/y" }, reg, null, { busy: new Set(), errors: {} }).state).toBe("new");
  expect(shownHub({ ...row, kind: "notRepo", repo: undefined }, reg, null, { busy: new Set(), errors: {} }).state).toBe("notRepo");
});

test("Choose repos shows once: until the registry says so, with a GitHub Space open (final review I5)", () => {
  const rows = [{ kind: "repo", repo: "a/b" }];
  const migrated = parseRegistry(JSON.stringify({ repos: { "a/b": { answer: "on", port: 7417, token: "t" } } }));
  expect(chooseReposDue({ reg: migrated, rows, opened: false })).toBe(true);
  expect(chooseReposDue({ reg: parseRegistry(null), rows, opened: false })).toBe(true);
  expect(chooseReposDue({ reg: parseRegistry(JSON.stringify({ chooseReposShown: true, repos: {} })), rows, opened: false })).toBe(false);
  expect(chooseReposDue({ reg: migrated, rows, opened: true })).toBe(false);
  expect(chooseReposDue({ reg: migrated, rows: [{ kind: "notRepo" }], opened: false })).toBe(false);
});

test("the gh auth fixes restart the repo's hub when the terminal's command ends (final review I7)", () => {
  expect(fixArgv(["gh", "auth", "refresh", "-s", "project"], "a/b")).toEqual(["sh", "-c", 'gh auth refresh -s project && hgs hub restart "$1"', "sh", "a/b"]);
  expect(fixArgv(["gh", "auth", "login"], "a/b")).toEqual(["sh", "-c", 'gh auth login && hgs hub restart "$1"', "sh", "a/b"]);
  expect(fixArgv(["gh", "auth", "status"], "a/b")).toEqual(["gh", "auth", "status"]);
  expect(fixArgv(["gh", "auth", "login"], null)).toEqual(["gh", "auth", "login"]);
  expect(fixArgv(["gh", "auth", "login"], "bad name; rm")).toEqual(["gh", "auth", "login"]);
});

test("requestOf: a pane's start/restart request, once per nonce and only fresh", () => {
  const r = { kind: "restart", repo: "a/b", at: NOW - 1000, nonce: "n1" };
  expect(requestOf(r, null, NOW)).toEqual({ kind: "restart", repo: "a/b" });
  expect(requestOf(r, "n1", NOW)).toBeNull();
  expect(requestOf({ ...r, at: NOW - 60_000 }, null, NOW)).toBeNull();
  expect(requestOf({ ...r, kind: "rm" }, null, NOW)).toBeNull();
});

test("notRepoFolders: this Mac's non-repo folders are read again on the minute tick (final review M11)", () => {
  const rows = [{ kind: "notRepo", folder: "/w/n" }, { kind: "repo", folder: "/w/r" }, { kind: "otherMachine", folder: "/srv" }];
  expect(notRepoFolders(rows)).toEqual(["/w/n"]);
});
