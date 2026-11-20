import { expect, test } from "bun:test";
import { RUNS_KEY, PREFS_KEY, rowBar } from "../../mod-agents/lib/progress.js";
import { RUNS_KEY as PANE_RUNS } from "../../mod/lib/runs.js";
import { PREFS_KEY as PANE_PREFS } from "../../mod/lib/settings.js";
const runs = { t11: { issue: "#24", title: "Add slugify(text)", label: "Implement", index: 6, total: 11, round: 1, blocked: false } };
test("the keys match the pane's", () => { expect(RUNS_KEY).toBe(PANE_RUNS); expect(PREFS_KEY).toBe(PANE_PREFS); });
test("rowBar gives 11 segments, 6 on, and the tooltip", () => {
  const b = rowBar("t11", runs, {});
  expect(b.segs.length).toBe(11);
  expect(b.segs.filter((s) => s === "on").length).toBe(6);
  expect(b.tooltip).toBe("#24 Add slugify(text) · 6/11 Implement");
});
test("rowBar is blocked red when the run needs you", () => { expect(rowBar("t11", { t11: { ...runs.t11, blocked: true } }, {}).segs[0]).toBe("blk"); });
test("rowBar is null for an agent with no run, and when the toggle is off", () => {
  expect(rowBar("t5", runs, {})).toBeNull();
  expect(rowBar("t11", runs, { sidebarProgress: false })).toBeNull();
  expect(rowBar("t11", undefined, undefined)).toBeNull();
});
test("rowBar adds the round from 2", () => { expect(rowBar("t11", { t11: { ...runs.t11, round: 2 } }, {}).tooltip.endsWith(" · round 2")).toBe(true); });
