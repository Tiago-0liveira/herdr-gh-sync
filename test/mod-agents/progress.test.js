import { expect, test } from "bun:test";
import { RUNS_KEY, PREFS_KEY, rowBar, freshRuns } from "../../mod-agents/lib/progress.js";
import { RUNS_KEY as PANE_RUNS, freshRuns as paneFresh } from "../../mod/lib/runs.js";
import { PREFS_KEY as PANE_PREFS } from "../../mod/lib/settings.js";
const runs = { t11: { issue: "#24", title: "Add slugify(text)", label: "Implement", index: 6, total: 11, round: 1, blocked: false } };
const AT = "2026-11-20T10:00:00.000Z", NOW = Date.parse(AT) + 1000;
const val = { at: AT, runs };
test("the keys match the pane's", () => { expect(RUNS_KEY).toBe(PANE_RUNS); expect(PREFS_KEY).toBe(PANE_PREFS); });
test("rowBar gives 11 segments, 6 on, and the tooltip", () => {
  const b = rowBar("t11", val, {}, NOW);
  expect(b.segs.length).toBe(11);
  expect(b.segs.filter((s) => s === "on").length).toBe(6);
  expect(b.tooltip).toBe("#24 Add slugify(text) · 6/11 Implement");
});
test("rowBar is blocked red when the run needs you", () => { expect(rowBar("t11", { at: AT, runs: { t11: { ...runs.t11, blocked: true } } }, {}, NOW).segs[0]).toBe("blk"); });
test("rowBar is null for an agent with no run, and when the toggle is off", () => {
  expect(rowBar("t5", val, {}, NOW)).toBeNull();
  expect(rowBar("t11", val, { sidebarProgress: false }, NOW)).toBeNull();
  expect(rowBar("t11", undefined, undefined, NOW)).toBeNull();
});
test("rowBar adds the round from 2", () => { expect(rowBar("t11", { at: AT, runs: { t11: { ...runs.t11, round: 2 } } }, {}, NOW).tooltip.endsWith(" · round 2")).toBe(true); });
test("rowBar draws nothing when the shared value is stale (no pane running) or has no time", () => {
  expect(rowBar("t11", val, {}, Date.parse(AT) + 91_000)).toBeNull();
  expect(rowBar("t11", { runs }, {}, NOW)).toBeNull();
});
test("freshRuns here and in the pane apply the same 90 s rule", () => {
  const t = Date.parse(AT);
  for (const d of [0, 89_999, 90_000, 90_001, 200_000]) expect(freshRuns(val, t + d)).toEqual(paneFresh(val, t + d));
  expect(freshRuns({ runs }, t)).toEqual(paneFresh({ runs }, t));
});
