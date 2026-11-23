import { test, expect } from "bun:test";
import { prView, prCell, prLines, prTooltip } from "../../mod/lib/pr.js";

const pr = (o = {}) => ({ id: "PR_33", number: 33, url: "https://github.com/o/r/pull/33", title: "CLI: parse arguments (#10)", state: "OPEN", draft: false,
  review: "CHANGES_REQUESTED", reviewsOnHead: 1, reviewers: ["jma"], headOid: "879ea7d0000", headAt: "2026-11-23T09:46:00Z",
  checks: { passed: 3, failed: 2, running: 0, total: 5 }, failedChecks: ["lint", "test (bun)"], branch: "10-cli-parse-arguments", ...o });
const cell = (o, mode) => prCell(prView(pr(o)), mode);

test("linked pr cell", () => {
  // Open, changes requested on the newest commit, 2 of 5 checks failed.
  expect(cell({}, "full")).toEqual({ icon: "git-pull-request", tone: "ansi2", number: "#33", word: "Open",
    review: { icon: "user-x", tone: "blocked", count: "1", word: null }, checks: { icon: "circle-x", tone: "blocked", text: "2", of: "/5" } });
  expect(cell({}, "words")).toEqual({ icon: "git-pull-request", tone: "ansi2", number: "#33", word: "Open",
    review: { icon: "user-x", tone: "blocked", count: "1", word: "Changes requested" }, checks: { icon: "circle-x", tone: "blocked", text: "2 of 5 failed", of: null } });
  expect(cell({}, "compact")).toEqual({ icon: "git-pull-request", tone: "ansi2", number: "#33", word: null,
    review: { icon: "user-x", tone: "blocked", count: "1", word: null }, checks: { icon: "circle-x", tone: "blocked", text: "2", of: null } });
  // Draft, no review yet, checks running.
  const draft = { draft: true, review: "REVIEW_REQUIRED", reviewsOnHead: 0, reviewers: [], checks: { passed: 2, failed: 0, running: 2, total: 4 }, failedChecks: [] };
  expect(cell(draft, "full")).toEqual({ icon: "git-pull-request-draft", tone: "muted", number: "#33", word: "Draft",
    review: { icon: "user", tone: "dim", count: "0", word: null }, checks: { icon: "clock", tone: "working", text: "2", of: "/4" } });
  expect(cell(draft, "words").review.word).toBe("No review yet");
  expect(cell(draft, "words").checks).toEqual({ icon: "clock", tone: "working", text: "2 of 4 done", of: null });
  expect(cell(draft, "compact").checks).toEqual({ icon: "clock", tone: "working", text: "2", of: null });
  // Approved on the newest commit, all checks passed.
  const ok = { review: "APPROVED", reviewsOnHead: 2, reviewers: ["jma", "ana"], checks: { passed: 5, failed: 0, running: 0, total: 5 }, failedChecks: [] };
  expect(cell(ok, "full")).toMatchObject({ review: { icon: "user-check", tone: "ansi2", count: "2", word: null }, checks: { icon: "circle-check", tone: "muted", text: "5", of: null } });
  expect(cell(ok, "words")).toMatchObject({ review: { word: "Approved" }, checks: { text: "5 passed", of: null } });
  // An approval from before the last commit: nobody reviewed the newest one, so dim and 0.
  expect(cell({ ...ok, reviewsOnHead: 0 }, "full").review).toEqual({ icon: "user-check", tone: "dim", count: "0", word: null });
  expect(cell({ reviewsOnHead: 0 }, "full").review).toEqual({ icon: "user-x", tone: "dim", count: "0", word: null });
  // No checks at all.
  expect(cell({ checks: null }, "full").checks).toBeNull();
  expect(cell({ checks: { passed: 0, failed: 0, running: 0, total: 0 } }, "full").checks).toBeNull();
  // Merged and closed: the icon, number and state word only.
  expect(cell({ state: "MERGED" }, "full")).toEqual({ icon: "git-merge", tone: "ansi5", number: "#33", word: "Merged", review: null, checks: null });
  expect(cell({ state: "CLOSED" }, "full")).toEqual({ icon: "git-pull-request-closed", tone: "ansi1", number: "#33", word: "Closed", review: null, checks: null });
  expect(cell({ state: "MERGED", draft: true }, "full").word).toBe("Merged");
  expect(cell({ state: "MERGED" }, "compact").word).toBeNull();
});

test("old pr rows", () => {
  const v = prView({ number: 57, url: "", title: "t", state: "OPEN" });
  expect(v).toMatchObject({ number: 57, state: "open", review: null, checks: null });
  expect(() => prCell(v, "full")).not.toThrow();
  expect(prCell(v, "full")).toEqual({ icon: "git-pull-request", tone: "ansi2", number: "#57", word: "Open", review: null, checks: null });
  expect(prLines({ number: 57, url: "", title: "t", state: "OPEN" })).toEqual({ review: null, checks: null });
  expect(prTooltip({ number: 57, url: "", title: "t", state: "OPEN" }, 0)).toBe("#57 t · Open");
  expect(prView(null)).toBeNull();
  expect(prCell(null, "full")).toBeNull();
  expect(prView({ number: 1, url: "", title: "t", state: "weird" }).state).toBe("open");
});

test("development lines and tooltip", () => {
  expect(prLines(pr())).toEqual({ review: "Changes requested by @jma · 1 review since the last commit", checks: "2 of 5 checks failed · lint, test (bun)" });
  expect(prLines(pr({ review: "APPROVED", reviewsOnHead: 2, reviewers: ["jma"] })).review).toBe("Approved by @jma · 2 reviews since the last commit");
  expect(prLines(pr({ review: null, reviewsOnHead: 0, reviewers: [] })).review).toBe("No review since the last commit");
  expect(prLines(pr({ review: "APPROVED", reviewsOnHead: 0, reviewers: [] })).review).toBe("Approved · no review since the last commit");
  expect(prLines(pr({ checks: { passed: 2, failed: 0, running: 2, total: 4 } })).checks).toBe("2 of 4 checks done");
  expect(prLines(pr({ checks: { passed: 5, failed: 0, running: 0, total: 5 } })).checks).toBe("All 5 checks passed");
  expect(prLines(pr({ checks: null })).checks).toBeNull();
  expect(prLines(pr({ state: "MERGED" }))).toEqual({ review: null, checks: null });
  const now = Date.parse("2026-11-23T10:00:00Z");
  expect(prTooltip(pr(), now)).toBe("#33 CLI: parse arguments (#10) · Open · Changes requested by @jma · 1 review since the last commit (879ea7d, 14 min ago) · 2 of 5 checks failed: lint, test (bun)");
});
