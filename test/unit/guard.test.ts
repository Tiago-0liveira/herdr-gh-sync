import { test, expect } from "bun:test";
import { applyGuard } from "../../src/sync/guard.ts";
import type { Push } from "../../src/sync/coalesce.ts";

const closes = (n: number): Push[] => Array.from({ length: n }, (_, i) => ({ issue: String(i + 1), field: "close", value: { reason: "COMPLETED" }, changeIds: [i + 1] }));
const stateCloses = (n: number): Push[] => Array.from({ length: n }, (_, i) => ({ issue: String(i + 1), field: "state", value: "CLOSED", changeIds: [i + 1] }));
const edit: Push = { issue: "99", field: "title", value: "x", changeIds: [999] };

test("20 closes → all sent", () => {
  const r = applyGuard(closes(20), { force: false });
  expect(r.send).toHaveLength(20); expect(r.held).toHaveLength(0);
});
test("21 closes → all 21 held, non-destructive pushes still sent", () => {
  const r = applyGuard([...closes(21), edit], { force: false });
  expect(r.held).toHaveLength(21); expect(r.send).toEqual([edit]);
});
test("21 closes with force → all sent", () => expect(applyGuard(closes(21), { force: true }).send).toHaveLength(21));
test("state set to CLOSED counts as a close", () => expect(applyGuard(stateCloses(21), { force: false }).held).toHaveLength(21));
test("reopen (state OPEN) is not destructive", () => {
  const opens = stateCloses(25).map((p) => ({ ...p, value: "OPEN" }));
  expect(applyGuard(opens, { force: false }).held).toHaveLength(0);
});
test("custom limit", () => expect(applyGuard(closes(3), { force: false, limit: 2 }).held).toHaveLength(3));
