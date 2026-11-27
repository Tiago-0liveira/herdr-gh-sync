import { test, expect } from "bun:test";
import { dropSummary } from "../../src/store/drops.ts";

test("summary counts and text", () => {
  const s = dropSummary({
    changes: [{ id: 9, issue: "8", field: "Status" }, { id: 4, issue: "8", field: "Priority" }],
    comments: [{ id: 17, issue: "8" }],
    localIssues: ["L-2"],
    conflicts: [{ issue: "12", field: "Status" }],
  });
  expect(s.counts).toEqual({ changes: 2, comments: 1, localIssues: 1, conflicts: 1 });
  expect(s.ids).toEqual({ changes: [4, 9], comments: [17], localIssues: ["L-2"], conflicts: ["12/Status"] });
  expect(s.text).toBe("dropped 2 changes [4, 9], 1 comment [17], 1 local issue [L-2], 1 conflict [12/Status]");
});

test("nothing to drop", () => {
  const s = dropSummary({ changes: [], comments: [], localIssues: [], conflicts: [] });
  expect(s.counts).toEqual({ changes: 0, comments: 0, localIssues: 0, conflicts: 0 });
  expect(s.text).toBe("nothing unpushed to drop");
});

test("plural and omitted kinds", () => {
  const s = dropSummary({ changes: [], comments: [{ id: 3, issue: "8" }, { id: 1, issue: "8" }], localIssues: [], conflicts: [] });
  expect(s.text).toBe("dropped 2 comments [1, 3]");
});
