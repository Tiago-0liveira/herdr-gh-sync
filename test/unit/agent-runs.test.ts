import { test, expect } from "bun:test";
import { repoFromRemote, DEFAULT_STEPS, nextProgress, slugify, fill, claimName, reviewTerminalName, branchName, DEFAULT_START_PROMPT } from "../../src/shared/agent-runs.ts";
import { ValidationError } from "../../src/shared/errors.ts";
const at = "2026-11-20T10:00:00.000Z", by = "tiago/lead-24";

test("DEFAULT_STEPS are the 11 factory-lead steps in order", () => {
  expect(DEFAULT_STEPS.map((s) => s.id)).toEqual(["intake", "design", "plan", "tree", "assign", "implement", "pr", "verify", "review", "merge", "close"]);
  expect(DEFAULT_STEPS.map((s) => s.label)).toEqual(["Intake", "Design", "Plan", "Issue tree", "Assign", "Implement", "PR", "Verify", "Review", "Merge queue", "Close"]);
});
test("nextProgress gives index, total, label and round 1 for a new step", () => {
  expect(nextProgress(DEFAULT_STEPS, null, "verify", { at, by })).toEqual({ step: "verify", label: "Verify", index: 8, total: 11, round: 1, at, by });
});
test("repeating the current step adds a round; a new step resets it", () => {
  const v1 = nextProgress(DEFAULT_STEPS, null, "verify", { at, by });
  const v2 = nextProgress(DEFAULT_STEPS, v1, "verify", { at, by });
  expect(v2.round).toBe(2);
  expect(nextProgress(DEFAULT_STEPS, v2, "review", { at, by }).round).toBe(1);
  expect(nextProgress(DEFAULT_STEPS, v2, "verify", { round: 5, at, by }).round).toBe(5);
});
test("an unknown step throws ValidationError listing the valid ids", () => {
  try { nextProgress(DEFAULT_STEPS, null, "deploy", { at, by }); throw new Error("no throw"); }
  catch (e) { expect(e).toBeInstanceOf(ValidationError); expect((e as ValidationError).details.allowed).toEqual(DEFAULT_STEPS.map((s) => s.id)); }
});
test("a round below 1 or not an integer throws ValidationError", () => {
  expect(() => nextProgress(DEFAULT_STEPS, null, "verify", { round: 0, at, by })).toThrow(ValidationError);
  expect(() => nextProgress(DEFAULT_STEPS, null, "verify", { round: 1.5, at, by })).toThrow(ValidationError);
});
test("slugify keeps a-z 0-9 and dashes", () => {
  expect(slugify("Add slugify(text)")).toBe("add-slugify-text");
  expect(slugify("Café — naïve 🚀 title")).toBe("cafe-naive-title");
  expect(slugify("wordCount counts a CRLF line break as an extra word")).toBe("wordcount-counts-a-crlf-line");
  expect(slugify("!!!")).toBe("issue");
});
test("fill replaces known placeholders and leaves unknown ones", () => {
  expect(fill("#{n} {title} {nope}", { n: "24", title: "T" })).toBe("#24 T {nope}");
});
test("claimName lowercases L-3 and refuses names outside the agent pattern", () => {
  expect(claimName("lead-{n}", "24")).toBe("lead-24");
  expect(claimName("lead-{n}", "L-3")).toBe("lead-l-3");
  expect(() => claimName("Lead {n}!", "24")).toThrow(ValidationError);
});
test("reviewTerminalName adds -r<round> from round 2", () => {
  expect(reviewTerminalName("Claude", "31", 1)).toBe("review-claude-31");
  expect(reviewTerminalName("Claude", "31", 2)).toBe("review-claude-31-r2");
  expect(reviewTerminalName("Claude", "L-3", 1)).toBe("review-claude-l-3");
});
test("branchName is <number>-<slug>, or the lowercased local id", () => {
  expect(branchName({ id: "24", number: 24, fields: { title: "Add slugify(text)" } })).toBe("24-add-slugify-text");
  expect(branchName({ id: "L-3", number: null, fields: { title: "New thing" } })).toBe("l-3-new-thing");
});
test("the default start prompt names hgs start, step, review and stop --clean", () => {
  for (const s of ["hgs start {n} --agent {name}", "hgs step {n}", "hgs review {n} --pr", "hgs stop {n} --clean", "factory-lead"]) expect(DEFAULT_START_PROMPT).toContain(s);
});

test("the default start prompt asks and notes through hgs, and drops the GitHub-write steps", () => {
  for (const s of ["Use hgs, not gh", "hgs edit", "hgs comment", "moves the issue"]) expect(DEFAULT_START_PROMPT).not.toContain(s);
  for (const s of ["hgs ask {n}", "hgs note {n}", '--option "<choice>"']) expect(DEFAULT_START_PROMPT).toContain(s);
  expect(fill(DEFAULT_START_PROMPT, { n: "24", title: "T", url: "https://x/24", name: "lead-24" })).not.toMatch(/\{\w+\}/);
});

test("repoFromRemote reads owner/name from https and ssh GitHub remotes", () => {
  expect(repoFromRemote("https://github.com/Tiago-0liveira/herdr-gh-sync-sandbox.git")).toBe("Tiago-0liveira/herdr-gh-sync-sandbox");
  expect(repoFromRemote("git@github.com:o/sandbox.git")).toBe("o/sandbox");
  expect(repoFromRemote("https://github.com/o/sandbox")).toBe("o/sandbox");
  expect(repoFromRemote("ssh://git@github.com/o/sandbox.git")).toBe("o/sandbox");
  expect(repoFromRemote("/some/local/path")).toBeNull();
});
