// Editing decisions: which picker a field opens, the PATCH it makes, and how a 409 is resolved.
import { expect, test } from "bun:test";
import { pickerSpec, pickPatch, resolveStale, staleNote, rowMenuSpec, linkKinds, issueSearchSpec } from "../../mod/lib/nav.js";
import { META, hubIssue } from "./fixtures.js";

const meta = { ...META, fields: [...META.fields, { name: "Iteration", dataType: "ITERATION", options: [{ name: "Sprint 1", color: "GRAY" }, { name: "Sprint 2", color: "GRAY" }] }] };

test("Status opens a single-select with dots, the current value checked and 1–5 hints", () => {
  const spec = pickerSpec("Status", hubIssue(1, { fields: { Status: "Ready" } }), meta);
  expect(spec.kind).toBe("select");
  expect(spec.digits).toBe(true);
  expect(spec.groups[0].options[1]).toEqual({ value: "Ready", text: "Ready", dot: "BLUE", hint: "2", on: true });
  expect(spec.groups[0].options[0].on).toBeUndefined();
});

test("Priority, Size and Iteration are single-selects with a Clear row; Milestone uses the repo's milestones", () => {
  const p = pickerSpec("Priority", hubIssue(1, { fields: { Priority: "P1" } }), meta);
  expect(p.groups[0].options.map((o) => o.value)).toEqual(["P0", "P1", "P2", null]);
  expect(p.groups[0].options.at(-1).text).toBe("Clear");
  expect(pickerSpec("Iteration", hubIssue(1), meta).groups[0].options.map((o) => o.value)).toEqual(["Sprint 1", "Sprint 2", null]);
  expect(pickerSpec("milestone", hubIssue(1), meta).groups[0].options.map((o) => o.value)).toEqual(["v0.1", null]);
});

test("Assignees and Labels are multi-selects with search; assignees say who can be assigned", () => {
  const a = pickerSpec("assignees", hubIssue(1, { fields: { assignees: ["alex"] } }), meta);
  expect(a).toMatchObject({ kind: "select", multi: true, search: true, footnote: "Only people with access to o/hgs-sandbox" });
  expect(a.groups[0].options.find((o) => o.value === "alex")).toMatchObject({ on: true, avatar: "AL" });
  expect(pickerSpec("labels", hubIssue(1), meta)).toMatchObject({ multi: true, search: true });
});

test("Worker, Estimate and dates are text popups; Created by is read-only", () => {
  expect(pickerSpec("Worker", hubIssue(1, { fields: { Worker: "mbp/claude-1" } }), meta)).toMatchObject({ kind: "text", value: "mbp/claude-1", clear: "Clear claim", placeholder: "machine/agent" });
  expect(pickerSpec("Estimate", hubIssue(1, { fields: { Estimate: 3 } }), meta)).toMatchObject({ kind: "text", value: "3", number: true });
  expect(pickerSpec("Start date", hubIssue(1), meta)).toMatchObject({ kind: "text", placeholder: "YYYY-MM-DD", clear: "Clear" });
  expect(pickerSpec("Created by", hubIssue(1), meta)).toBeNull();
  expect(pickerSpec("parent", hubIssue(1), meta)).toMatchObject({ kind: "issue" });
});

test("pickPatch turns a popup result into PATCH fields", () => {
  expect(pickPatch("Status", "Ready")).toEqual({ Status: "Ready" });
  expect(pickPatch("Priority", null)).toEqual({ Priority: null });
  expect(pickPatch("labels", ["bug"])).toEqual({ labels: ["bug"] });
  expect(pickPatch("Estimate", "2.5")).toEqual({ Estimate: 2.5 });
  expect(pickPatch("Estimate", "")).toEqual({ Estimate: null });
  expect(pickPatch("Estimate", "abc")).toBeNull();
  expect(pickPatch("Start date", "2026-11-20")).toEqual({ "Start date": "2026-11-20" });
  expect(pickPatch("Start date", "20 Nov")).toBeNull();
  expect(pickPatch("Worker", "  ")).toEqual({ Worker: null });
});

test("a picker 409 re-applies only if that field didn't change; otherwise a toast", () => {
  const before = hubIssue(115, { version: 4, fields: { Status: "Ready", title: "A" } });
  const titleChanged = hubIssue(115, { version: 5, fields: { Status: "Ready", title: "B" } });
  expect(resolveStale("Status", before, titleChanged)).toEqual({ action: "reapply", version: 5 });
  const statusChanged = hubIssue(115, { version: 5, fields: { Status: "In review" } });
  expect(resolveStale("Status", before, statusChanged)).toEqual({ action: "toast", title: "#115 Status changed on the hub", body: "Your change wasn't saved." });
  expect(resolveStale("labels", hubIssue(1, { fields: { labels: ["a", "b"] } }), hubIssue(1, { version: 2, fields: { labels: ["b", "a"] } })).action).toBe("reapply");
});

test("an editor 409 keeps the draft and names what changed", () => {
  const before = hubIssue(115, { version: 4, fields: { title: "Old", labels: [] } });
  const now = hubIssue(115, { version: 5, fields: { title: "Theirs", labels: ["bug"] }, updatedAt: "2026-11-19T12:47:00Z" });
  const n = staleNote("title", before, now);
  expect(n.heading).toBe("This issue changed while you were editing");
  expect(n.text).toMatch(/^Title and Labels changed at \d\d:\d\d\. Your text is kept here; nothing was saved\.$/);
  expect(n.theirs).toBe("Theirs");
  expect(n.version).toBe(5);
});

test("the row menu lists the design's actions; Open issue on github.com only for issues on GitHub", () => {
  expect(rowMenuSpec(hubIssue(12), "o/r").groups[0].options.map((o) => o.value)).toEqual(["open", "openBeside", "pick:Status", "pick:assignees", "pick:labels", "pick:Priority", "copyLink", "github", "close"]);
  expect(rowMenuSpec(hubIssue("L-3", { number: null }), "o/r").groups[0].options.map((o) => o.value)).not.toContain("github");
});

test("link kinds and the issue search popup", () => {
  expect(linkKinds().groups[0].options.map((o) => o.value)).toEqual(["blocked_by", "relates_to", "parent", "sub"]);
  const spec = issueSearchSpec([hubIssue(1), hubIssue(2), hubIssue("L-3", { number: null })], "1", "Parent");
  expect(spec).toMatchObject({ search: true, title: "Parent" });
  expect(spec.groups[0].options.map((o) => o.value)).toEqual(["2", "L-3"]);
  expect(spec.groups[0].options[0].text).toBe("#2 Issue 2");
});

import { workerAction } from "../../mod/lib/nav.js";

test("clearing the Worker of a claimed issue stops the claim; otherwise it's a PATCH", () => {
  const claimed = hubIssue(1, { fields: { Worker: "mbp/a" }, claim: { worker: "mbp/a", owner: "tiago", since: "x", host: null, terminal: null } });
  expect(workerAction(claimed, "")).toBe("stop");
  expect(workerAction(claimed, "mbp/b")).toBe("patch");
  expect(workerAction(hubIssue(2, { fields: { Worker: "x/y" } }), "")).toBe("patch");
});

import { pushErrorToast } from "../../mod/lib/nav.js";

test("a push error toasts only for my own write and only when the issue isn't on screen", () => {
  const err = { field: "assignees", message: "no access", attempts: 1, firstFailedAt: "x", nextTryAt: null, permanent: false };
  const before = hubIssue(12), after = hubIssue(12, { sync: { state: "error", errors: [err] } });
  expect(pushErrorToast(before, after, { mine: true, onScreen: false })).toEqual({ title: "#12 Assignees didn't reach GitHub", body: "no access", level: "error" });
  expect(pushErrorToast(before, after, { mine: false, onScreen: false })).toBeNull();
  expect(pushErrorToast(before, after, { mine: true, onScreen: true })).toBeNull();
  expect(pushErrorToast(after, after, { mine: true, onScreen: false })).toBeNull(); // already known
  expect(pushErrorToast(null, after, { mine: true, onScreen: false })).not.toBeNull();
});

test("rowMenuSpec puts Start with agent first for a startable issue", () => {
  const readyIssue = hubIssue(7, { fields: { Status: "Ready" } }), inProgressIssue = hubIssue(8, { fields: { Status: "In progress" } });
  const s = rowMenuSpec(readyIssue, "o/r", { subtitle: "claude · lead-7 · new tab, this Space" });
  expect(s.groups[0].options[0]).toMatchObject({ value: "start", text: "Start with agent", icon: "play", key: "s", sub: "claude · lead-7 · new tab, this Space" });
  expect(s.groups[1].options[0].value).toBe("open");
  expect(JSON.stringify(rowMenuSpec(readyIssue, "o/r", { subtitle: "claude · lead-7 · new tab, this Space" }))).not.toContain("setupStart"); // Start never detours to Settings
  expect(rowMenuSpec(inProgressIssue, "o/r", { subtitle: "x" }).groups[0].options[0].value).toBe("open");
  expect(rowMenuSpec(readyIssue, "o/r").groups[0].options[0].value).toBe("open");
});
