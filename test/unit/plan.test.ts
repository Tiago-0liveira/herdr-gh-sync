import { test, expect } from "bun:test";
import { assignedQuery, closedSince, detailsWanted, leavers, expired, statusSince, optionsStale, type HeldRef } from "../../src/sync/plan.ts";
import type { ListedIssue } from "../../src/shared/types.ts";

const now = new Date("2026-11-27T10:00:00Z");
const nowIso = "2026-11-27T10:00:00.000Z";

function listed(nodeId: string, updatedAt: string): ListedIssue {
  return { nodeId, number: 1, updatedAt, closedAt: null, state: "OPEN", status: null, onProject: true, repo: "o/r" };
}
function held(id: string, over: Partial<HeldRef> = {}): HeldRef {
  return { id, nodeId: `N${id}`, state: "OPEN", closedAt: null, ghUpdatedAt: "2026-11-01T00:00:00Z", claimed: false, gone: false, ...over };
}

test("assignedQuery open", () => {
  expect(assignedQuery("o/r", "me", { state: "open" })).toBe("repo:o/r is:issue is:open assignee:me");
});
test("assignedQuery closed", () => {
  expect(assignedQuery("o/r", "me", { state: "closed", since: "2026-11-27T09:50:00Z" }))
    .toBe("repo:o/r is:issue is:closed assignee:me closed:>=2026-11-27T09:50:00Z");
});
test("closedSince after a cycle overlaps it by 10 minutes", () => {
  expect(closedSince("2026-11-27T10:00:00.000Z", now)).toBe("2026-11-27T09:50:00Z");
});
test("closedSince the first time goes back 30 days", () => {
  expect(closedSince(null, now)).toBe("2026-10-28T10:00:00Z");
});
test("detailsWanted: new, moved or never-detailed issues, in list order, once each", () => {
  const t = "2026-11-20T00:00:00Z";
  const h = new Map<string, HeldRef>([
    ["B", { ...held("2"), nodeId: "B", ghUpdatedAt: t }],
    ["C", { ...held("3"), nodeId: "C", ghUpdatedAt: t }],
    ["D", { ...held("4"), nodeId: "D", ghUpdatedAt: null }],
  ]);
  const list = [listed("A", t), listed("B", t), listed("C", "2026-11-21T00:00:00Z"), listed("D", t), listed("A", t)];
  expect(detailsWanted(list, h)).toEqual(["A", "C", "D"]);
});
test("leavers: open, unclaimed, present issues missing from both searches", () => {
  const hs = [
    held("1"), held("2"), held("3"), held("4", { claimed: true }),
    held("5", { state: "CLOSED", closedAt: "2026-11-20T00:00:00Z" }), held("6", { gone: true }),
  ];
  expect(leavers(hs, new Set(["N1"]), new Set(["N2"]))).toEqual(["3"]);
});
test("expired: closed more than 30 days ago, unclaimed", () => {
  const hs = [
    held("in", { state: "CLOSED", closedAt: "2026-10-28T09:59:59Z" }),
    held("edge", { state: "CLOSED", closedAt: "2026-10-28T10:00:00Z" }),
    held("claimed", { state: "CLOSED", closedAt: "2026-01-01T00:00:00Z", claimed: true }),
    held("noclose", { state: "CLOSED", closedAt: null }),
    held("open", { closedAt: "2026-01-01T00:00:00Z" }),
  ];
  expect(expired(hs, now)).toEqual(["in"]);
});
test("statusSince for a new issue", () => {
  const base = { isNew: true, before: null, createdAt: "2026-11-01T00:00:00Z", now: nowIso };
  expect(statusSince({ ...base, after: "Done", closedAt: "2026-11-02T00:00:00Z" })).toBe("2026-11-02T00:00:00Z");
  expect(statusSince({ ...base, after: "Done", closedAt: null })).toBe(nowIso);
  expect(statusSince({ ...base, after: "Ready", closedAt: null })).toBe("2026-11-01T00:00:00Z");
});
test("statusSince for a held issue: now when Status changed, else null", () => {
  const base = { isNew: false, createdAt: "2026-11-01T00:00:00Z", closedAt: null, now: nowIso };
  expect(statusSince({ ...base, before: "Ready", after: "Ready" })).toBeNull();
  expect(statusSince({ ...base, before: "Ready", after: "Done" })).toBe(nowIso);
  expect(statusSince({ ...base, before: null, after: "Backlog" })).toBe(nowIso);
  expect(statusSince({ ...base, before: "Backlog", after: null })).toBe(nowIso);
});
test("optionsStale when a Status is not among the known options", () => {
  expect(optionsStale(["Ready", null], ["Backlog", "Ready"])).toBe(false);
  expect(optionsStale(["Shipped"], ["Backlog"])).toBe(true);
  expect(optionsStale([], [])).toBe(false);
});
