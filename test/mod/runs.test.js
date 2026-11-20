import { test, expect } from "bun:test";
import * as R from "../../mod/lib/runs.js";
const prog = (step, index, round = 1) => ({ step, label: step[0].toUpperCase() + step.slice(1), index, total: 11, round, at: "2026-11-20T10:00:00Z", by: "tiago/lead-24" });
const iss = (o = {}) => ({ id: "24", number: 24, fields: { title: "Add slugify(text)", Status: "In progress" }, claim: { worker: "tiago/lead-24", owner: "tiago", since: "2026-11-20T10:00:00Z", host: "mbp", terminal: "t11" }, progress: prog("implement", 6), ...o });

test("runView for a live agent: 6/11 Implement, amber segments", () => {
  const v = R.runView(iss(), { address: "t11", status: "working" }, "tiago");
  expect(v.text).toBe("6/11 Implement"); expect(v.segs.filter((s) => s === "on").length).toBe(6); expect(v.segs.length).toBe(11);
  expect(v.blocked).toBe(false); expect(v.tooltip).toBe("#24 Add slugify(text) · 6/11 Implement");
});
test("runView: my blocked agent turns the segments blocked; someone else's never does", () => {
  expect(R.runView(iss(), { status: "blocked" }, "tiago").segs[0]).toBe("blk");
  expect(R.runView(iss({ claim: { ...iss().claim, owner: "jma" } }), { status: "blocked" }, "tiago").blocked).toBe(false);
});
test("runView with no live agent is dim and says so", () => {
  const v = R.runView(iss(), null, "tiago"); expect(v.segs[0]).toBe("dim"); expect(v.tooltip.endsWith(" · no live agent here")).toBe(true);
});
test("runView after stop: progress without a claim gives the stopped text", () => {
  expect(R.runView(iss({ claim: null, progress: prog("verify", 8) }), null, "tiago").stopped).toBe("Stopped at 8/11 Verify · no live agent");
});
test("runView is null with neither claim nor progress", () => { expect(R.runView(iss({ claim: null, progress: null }), null, "tiago")).toBeNull(); });
test("runView adds the round from 2", () => { expect(R.runView(iss({ progress: prog("verify", 8, 2) }), null, "tiago").text).toBe("8/11 Verify · round 2"); });
test("segments", () => { expect(R.segments(2, 4, "on")).toEqual(["on", "on", "", ""]); });
test("blockedIds collects my blocked issues via agentFor", () => {
  const a = iss({ id: "1", number: 1 }), b = iss({ id: "2", number: 2 });
  const ids = R.blockedIds([a, b], (i) => (i.id === "1" ? { status: "blocked" } : { status: "working" }), "tiago");
  expect([...ids]).toEqual(["1"]);
});
test("blockedIds ignores another person's blocked agent", () => {
  const mine = iss({ id: "1", number: 1 }), theirs = iss({ id: "2", number: 2, claim: { ...iss().claim, owner: "jma" } });
  expect([...R.blockedIds([mine, theirs], () => ({ status: "blocked" }), "tiago")]).toEqual(["1"]);
});
test("needsYouFirst section mode prepends a Needs you section and removes those issues below", () => {
  const a = { id: "12" }, b = { id: "24" };
  const out = R.needsYouFirst([{ status: "In progress", count: 2, issues: [b, a] }], new Set(["12"]), "section");
  expect(out[0]).toMatchObject({ status: "Needs you", needsYou: true, count: 1 }); expect(out[1].issues).toEqual([b]); expect(out[1].count).toBe(1);
});
test("needsYouFirst top mode keeps sections and moves blocked first", () => {
  const out = R.needsYouFirst([{ status: "In progress", count: 3, issues: [{ id: "1" }, { id: "12" }, { id: "2" }] }], new Set(["12"]), "top");
  expect(out[0].issues.map((i) => i.id)).toEqual(["12", "1", "2"]);
});
test("needsYouFirst with nothing blocked returns the sections unchanged", () => { const s = [{ status: "Ready", count: 0, issues: [] }]; expect(R.needsYouFirst(s, new Set(), "section")).toEqual(s); });
test("reviewChips: live is reviewing, exit 0 done, exit 1 failed, the latest round wins", () => {
  const t = [{ address: "t20", name: "review-claude-31", state: "finished", exitCode: 1 }, { address: "t21", name: "review-claude-31-r2", state: "live" }, { address: "t22", name: "review-claude-310", state: "live" }];
  expect(R.reviewChips({ id: "31", number: 31 }, t)).toEqual([{ reviewer: "Claude", name: "review-claude-31-r2", round: 2, state: "reviewing", text: "● reviewing", address: "t21", live: true }]);
  expect(R.reviewChips({ id: "31" }, [{ address: "t20", name: "review-claude-31", state: "finished", exitCode: 1 }])[0].text).toBe("✕ failed (exit 1)");
  expect(R.reviewChips({ id: "31" }, [{ address: "t20", name: "review-claude-31", state: "finished", exitCode: 0 }])[0].text).toBe("✓ done");
  expect(R.reviewChips({ id: "31" }, [{ address: "t20", name: "review-claude-31", state: "finished" }])[0].text).toBe("finished");
});
test("canStart only on Ready, unclaimed, open issues", () => {
  const ready = { id: "1", fields: { Status: "Ready", state: "OPEN" }, claim: null };
  expect(R.canStart(ready)).toBe(true);
  expect(R.canStart({ ...ready, fields: { Status: "In progress", state: "OPEN" } })).toBe(false);
  expect(R.canStart({ ...ready, claim: iss().claim })).toBe(false);
  expect(R.canStart({ ...ready, fields: { Status: "Ready", state: "CLOSED" } })).toBe(false);
});
test("parseLaunch defaults to Claude, so Start works with nothing configured", () => {
  expect(R.parseLaunch({})).toMatchObject({ program: "claude", argv: ["claude"], name: "lead-{n}" });
  expect(R.parseLaunch({ launch: { program: "codex", argv: ["codex"] } })).toMatchObject({ program: "codex", argv: ["codex"] });
});
test("startSubtitle and launchArgs", () => {
  const L = R.parseLaunch({ launch: { program: "claude", argv: ["claude"] } });
  expect(R.startSubtitle(L, { id: "7", number: 7 })).toBe("claude · lead-7 · new tab, this Space");
  expect(R.launchArgs({ id: "7", number: 7 }, "/r/sandbox")).toEqual(["launch", "7", "--focus", "--cwd", "/r/sandbox"]);
  expect(R.launchArgs({ id: "7", number: 7 }, "/r/sandbox", "s2")).toEqual(["launch", "7", "--focus", "--cwd", "/r/sandbox", "--space", "s2"]);
});
test("runsShared has my matched claims only, keyed by address, in stable order", () => {
  const out = R.runsShared([{ issue: iss({ id: "31", number: 31 }), agent: { address: "t9" } }, { issue: iss(), agent: { address: "t11", status: "blocked" } }, { issue: iss({ claim: { ...iss().claim, owner: "jma" } }), agent: { address: "t5" } }], "tiago");
  expect(Object.keys(out)).toEqual(["t11", "t9"]); expect(out.t11).toEqual({ issue: "#24", title: "Add slugify(text)", label: "Implement", index: 6, total: 11, round: 1, blocked: true });
});
test("reviewsPending", () => {
  expect(R.reviewsPending([iss({ fields: { Status: "In review" } })])).toBe(true);
  expect(R.reviewsPending([iss({ claim: null, fields: { Status: "In review" } }), iss()])).toBe(false);
});
test("startingText lasts two minutes", () => { expect(R.startingText(0, 119_999)).toBe("starting…"); expect(R.startingText(0, 120_000)).toBeNull(); });
test("needsYouCount counts an issue once even when it is both a sync error and a waiting agent", () => { expect(R.needsYouCount(["12", "40"], new Set(["12", "24"]))).toBe(3); });
test("runsShared output is identical for identical input, so several pane copies never fight over the key", () => {
  const a = iss({ id: "24" }), b = iss({ id: "25", number: 25, claim: { ...iss().claim, terminal: "t9" } });
  const e1 = [{ issue: a, agent: { address: "t11", status: "working" } }, { issue: b, agent: { address: "t9", status: "blocked" } }];
  expect(JSON.stringify(R.runsShared(e1, "tiago"))).toBe(JSON.stringify(R.runsShared([...e1].reverse(), "tiago")));
});
test("reviewRows builds reviewer rows from hc ls JSON plus cached exit codes", () => {
  const ls = [{ address: "t1", name: "review-claude-24", state: "live" }, { address: "t2", name: "review-codex-24-r2", state: "finished" }, { address: "t3", name: "shell", state: "live" }];
  expect(R.reviewRows(ls, new Map([["t2", 1]]))).toEqual([{ address: "t1", name: "review-claude-24", state: "live", exitCode: null }, { address: "t2", name: "review-codex-24-r2", state: "finished", exitCode: 1 }]);
  expect(R.reviewRows({ terminals: ls }, new Map()).length).toBe(2);
  expect(R.reviewRows("junk", new Map())).toEqual([]);
});
test("exitCodesToRead lists finished reviewers whose exit code isn't cached yet", () => {
  const rows = [{ address: "t1", name: "review-a-1", state: "live" }, { address: "t2", name: "review-a-2", state: "finished" }, { address: "t3", name: "review-a-3", state: "finished" }];
  expect(R.exitCodesToRead(rows, new Map([["t3", 0]]))).toEqual(["t2"]);
});
test("exitCodeOf reads exit_code from hc get JSON, null when absent", () => {
  expect(R.exitCodeOf('{"exit_code":2}')).toBe(2); expect(R.exitCodeOf('{"exit_code":null}')).toBeNull(); expect(R.exitCodeOf("nope")).toBeNull();
});
test("settingsSaves picks the hgs config commands, reset unsets", () => {
  expect(R.settingsSaves("agent", { key: "claude", run: ["claude", "--x"] })).toEqual([["config", "set", "launch.program", "claude"], ["config", "set", "launch.argv", '["claude","--x"]']]);
  expect(R.settingsSaves("name", "lead-{n}")).toEqual([["config", "set", "launch.name", "lead-{n}"]]);
  expect(R.settingsSaves("prompt", "p")).toEqual([["config", "set", "launch.prompt", "p"]]);
  expect(R.settingsSaves("reviewPrompt", "r")).toEqual([["config", "set", "reviewPrompt", "r"]]);
  expect(R.settingsSaves("prompt", null)).toEqual([["config", "unset", "launch.prompt"]]);
  expect(R.settingsSaves("reviewPrompt", null)).toEqual([["config", "unset", "reviewPrompt"]]);
  expect(R.settingsSaves("bogus", "x")).toEqual([]);
});
test("blockedFromShared gives the issue ids of blocked shared runs, without the #", () => {
  const at = "2026-11-20T10:00:00.000Z", now = Date.parse(at) + 1000;
  const v = { at, runs: { t1: { issue: "#24", blocked: true }, t2: { issue: "L-3", blocked: true }, t3: { issue: "#5", blocked: false } } };
  expect(R.blockedFromShared(v, now).sort()).toEqual(["24", "L-3"]);
  expect(R.blockedFromShared(null, now)).toEqual([]);
});
test("runsValue stamps the map; freshRuns ignores a value older than 90 s or without a time", () => {
  const at = "2026-11-20T10:00:00.000Z", t = Date.parse(at), map = { t1: { issue: "#1", blocked: true } };
  expect(R.runsValue(map, at)).toEqual({ at, runs: map });
  expect(R.freshRuns({ at, runs: map }, t + 89_000)).toEqual(map);
  expect(R.freshRuns({ at, runs: map }, t + 91_000)).toEqual({});
  expect(R.freshRuns({ runs: map }, t)).toEqual({});
  expect(R.freshRuns(map, t)).toEqual({});
  expect(R.freshRuns(null, t)).toEqual({});
  expect(R.blockedFromShared({ at, runs: map }, t + 91_000)).toEqual([]);
});
test("publishNeeded: when runs change, when the map empties, and on the 30 s heartbeat while non-empty", () => {
  const at = "2026-11-20T10:00:00.000Z", t = Date.parse(at), map = { t1: { issue: "#1" } };
  const prev = { at, runs: map };
  expect(R.publishNeeded(prev, map, t + 1000)).toBe(false);
  expect(R.publishNeeded(prev, map, t + 30_000)).toBe(true);
  expect(R.publishNeeded(prev, { t1: { issue: "#2" } }, t + 1000)).toBe(true);
  expect(R.publishNeeded(prev, {}, t + 1000)).toBe(true);
  expect(R.publishNeeded({ at, runs: {} }, {}, t + 60_000)).toBe(false);
  expect(R.publishNeeded(undefined, {}, t)).toBe(false);
  expect(R.publishNeeded(undefined, map, t)).toBe(true);
  expect(R.publishNeeded({ t1: { issue: "#1" } }, map, t)).toBe(true);
});
test("reviewTerms uses the polled hc ls rows only while reviews are pending, else the live terminals", () => {
  const polled = [{ address: "t1", name: "review-a-1", state: "live" }], live = [{ address: "t2", name: "review-a-2", state: "live" }];
  expect(R.reviewTerms(polled, true, live)).toBe(polled);
  expect(R.reviewTerms(polled, false, live)).toBe(live);
  expect(R.reviewTerms(null, true, live)).toBe(live);
});
test("startAllowed refuses a second Start while starting or once claimed", () => {
  const ready = { id: "9", fields: { Status: "Ready" }, claim: null };
  expect(R.startAllowed(ready, undefined, 1000)).toBe(true);
  expect(R.startAllowed(ready, 1000, 1000 + 5000)).toBe(false);
  expect(R.startAllowed(ready, 1000, 1000 + R.STARTING_MS)).toBe(true);
  expect(R.startAllowed({ ...ready, claim: { owner: "x" } }, undefined, 0)).toBe(false);
});
test("startCandidates: the focused Space's folders first, then every other Space's, each folder once", () => {
  const spaces = [{ id: "s1", folder: "/home/a", tabs: [{ id: "t1" }, { id: "t2" }] }, { id: "s2", folder: "/sandbox", tabs: [{ id: "t3" }] }];
  const panes = [{ pane: "p1", terminal: "x", tab: "t3", cwd: "/sandbox/sub", focused: false }, { pane: "p2", terminal: "y", tab: "t2", cwd: "/repo", focused: false }, { pane: "p3", terminal: null, mod: "m", tab: "t1", cwd: null, focused: true }];
  expect(R.startCandidates({ space: "s1", tab: "t1", cwd: "/f" }, panes, spaces)).toEqual([
    { folder: "/f", space: "s1" }, { folder: "/repo", space: "s1" }, { folder: "/home/a", space: "s1" }, { folder: "/sandbox/sub", space: "s2" }, { folder: "/sandbox", space: "s2" }]);
  expect(R.startCandidates({ space: "s2", tab: "t3", cwd: "/sandbox/sub" }, panes, spaces).map((c) => c.folder)).toEqual(["/sandbox/sub", "/sandbox", "/repo", "/home/a"]);
  expect(R.startCandidates(null, panes, spaces).map((c) => c.space)).toEqual(["s1", "s1", "s2", "s2"]);
});
test("isCheckoutOf matches a GitHub remote to the hub's repo, any URL form, any case", () => {
  expect(R.isCheckoutOf("https://github.com/Tiago-0liveira/herdr-gh-sync-sandbox.git\n", "Tiago-0liveira/herdr-gh-sync-sandbox")).toBe(true);
  expect(R.isCheckoutOf("git@github.com:o/Sandbox.git", "O/sandbox")).toBe(true);
  expect(R.isCheckoutOf("https://github.com/o/other.git", "o/sandbox")).toBe(false);
  expect(R.isCheckoutOf("", "o/sandbox")).toBe(false);
});
test("chipAction: a live reviewer is peeked, a finished one is read, a chip without an address does nothing", () => {
  expect(R.chipAction({ live: true, address: "t20", state: "reviewing" })).toEqual({ kind: "peek", address: "t20" });
  expect(R.chipAction({ live: false, address: "t21", state: "done" })).toEqual({ kind: "read", address: "t21" });
  expect(R.chipAction({ live: false, address: "t22", state: "failed" })).toEqual({ kind: "read", address: "t22" });
  expect(R.chipAction({ live: true })).toBeNull();
  expect(R.chipAction(null)).toBeNull();
});
test("chipFor picks the live chip first, else the first, for a click on a whole cell", () => {
  const a = { live: false, address: "t1" }, b = { live: true, address: "t2" };
  expect(R.chipFor([a, b])).toBe(b);
  expect(R.chipFor([a])).toBe(a);
  expect(R.chipFor([])).toBeNull();
});
test("outputTail keeps the last lines of a long review and says so", () => {
  const text = Array.from({ length: 10 }, (_, i) => `l${i}`).join("\n");
  expect(R.outputTail(text, 20)).toBe(text);
  expect(R.outputTail(text, 3)).toBe("… 7 earlier lines not shown\nl7\nl8\nl9");
  expect(R.outputTail("", 3)).toBe("(no output)");
});
