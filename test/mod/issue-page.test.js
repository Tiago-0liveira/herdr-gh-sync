import { expect, test } from "bun:test";
import { issueView } from "../../mod/lib/view.js";
import { eventText, timelineItems } from "../../mod/lib/timeline.js";
import { hubIssue, META } from "./fixtures.js";

const NOW = Date.parse("2026-11-19T12:43:00Z");
const at = (min) => new Date(Date.parse("2026-11-19T12:00:00Z") + min * 60_000).toISOString();
const ev = (min, field, from, to, by = "tiago", source = by ? "hub" : "github") => ({ at: at(min), by, source, field, from, to });

// ------------------------------------------------------------------ properties (design §8, GitHub's sidebar)

test("an issue with only Status and Priority set lists exactly those two project rows", () => {
  const i = hubIssue(1, { fields: { Status: "Ready", Priority: "P1" } });
  const p = issueView(i, { bp: "default", h: 900, meta: META }).sections.find((s) => s.key === "project");
  expect(p.rows.map((r) => [r.key, r.value])).toEqual([["Status", "Ready"], ["Priority", "P1"]]);
  expect(p.title).toBe("hgs-sandbox");
  expect(p.more).toBe(true);
});

test("showAllFields adds the empty project fields from meta as Add… rows, never Worker", () => {
  const i = hubIssue(1, { fields: { Status: "Ready", Priority: "P1" } });
  const p = issueView(i, { bp: "default", h: 900, meta: META, showAllFields: true }).sections.find((s) => s.key === "project");
  expect(p.rows.map((r) => [r.key, r.empty])).toEqual([["Status", false], ["Priority", false], ["Size", true], ["Estimate", true]]);
  expect(p.more).toBe(false);
});

test("Worker shows only when set, with the claim's age", () => {
  const i = hubIssue(1, { fields: { Worker: "mbp/claude-1" }, claim: { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T12:25:00Z" } });
  const p = issueView(i, { bp: "default", h: 900, meta: META, now: NOW }).sections.find((s) => s.key === "project");
  expect(p.rows.find((r) => r.key === "Worker")).toMatchObject({ value: "mbp/claude-1", age: "18m" });
  expect(issueView(hubIssue(2), { bp: "default", h: 900, meta: META }).sections.find((s) => s.key === "project").rows.map((r) => r.key)).toEqual(["Status"]);
});

test("sections follow GitHub's order; Milestone, Relationships and Development only when set", () => {
  const bare = issueView(hubIssue(1), { bp: "default", h: 900, meta: META });
  expect(bare.sections.map((s) => s.key)).toEqual(["assignees", "labels", "project"]);
  expect(bare.sections[0]).toMatchObject({ items: [], empty: "No one assigned" });
  expect(bare.sections[1]).toMatchObject({ items: [], empty: "None yet" });
  const full = hubIssue(1, {
    fields: { assignees: ["alex"], labels: ["bug"], milestone: "v0.1", issueType: "Bug" },
    links: [{ kind: "blocked_by", other: "7" }], prs: [{ number: 31, title: "Fix", state: "OPEN", url: "u" }],
  });
  const v = issueView(full, { bp: "default", h: 900, meta: META });
  expect(v.sections.map((s) => s.key)).toEqual(["assignees", "labels", "type", "project", "milestone", "relationships", "development"]);
  expect(v.sections[0].items).toEqual([{ login: "alex", initials: "AL" }]);
  expect(v.sections.find((s) => s.key === "milestone").value).toBe("v0.1");
  expect(v.sections.find((s) => s.key === "development").prs).toHaveLength(1);
  expect(issueView(hubIssue(3), { bp: "default", h: 900, meta: META, parent: { id: "#1", title: "Epic" } }).sections.map((s) => s.key)).toContain("relationships");
});

test("field marks: pending clock, conflict compare, failed '!' on project rows and sections", () => {
  const i = hubIssue(1, { fields: { Priority: "P1", labels: ["bug"], assignees: ["alex"] } });
  i.sync = { state: "error", matchedAt: null, pendingFields: ["Priority"], conflicts: [{ field: "labels", ghValue: [], detectedAt: "x", commentId: null }], errors: [{ field: "assignees", message: "m", attempts: 1, firstFailedAt: "x", nextTryAt: null, permanent: false }] };
  const v = issueView(i, { bp: "default", h: 900, meta: META });
  const by = Object.fromEntries(v.sections.map((s) => [s.key, s]));
  expect(by.project.rows.find((r) => r.key === "Priority").mark).toBe("pending");
  expect(by.project.rows.find((r) => r.key === "Status").mark).toBeNull();
  expect(by.labels.mark).toBe("conflict");
  expect(by.assignees.mark).toBe("error");
});

// ------------------------------------------------------------------ layout (design §8 v2.1)

test("narrow to wide: head is title + meta, the properties scroll above the body, the composer is pinned outside the scroll", () => {
  const v = issueView(hubIssue(1), { bp: "default", h: 900, meta: META });
  expect(v.layout).toBe("single");
  expect(v.order).toEqual({ head: ["title", "meta"], scroll: ["notices", "properties", "description", "subIssues", "timeline"], side: [], pinned: ["composer"] });
  expect(v.order.scroll).not.toContain("composer");
});

test("board width: the properties and the Sync block move to the 280 px sidebar", () => {
  const v = issueView(hubIssue(1), { bp: "board", h: 900, meta: META });
  expect(v.layout).toBe("sidebar");
  expect(v.order).toEqual({ head: ["title", "meta"], scroll: ["notices", "description", "subIssues", "timeline"], side: ["properties", "sync"], pinned: ["composer"] });
});

test("under 420 the properties collapse and the composer shrinks; unreachable turns editing off", () => {
  expect(issueView(hubIssue(1), { bp: "default", h: 380, meta: META })).toMatchObject({ fieldsCollapsed: true, composer: "row" });
  expect(issueView(hubIssue(1), { bp: "narrow", h: 900, meta: META }).composer).toBe("line");
  expect(issueView(hubIssue(1), { bp: "board", h: 380, meta: META }).fieldsCollapsed).toBe(false);
  expect(issueView(hubIssue(1), { bp: "default", h: 900, connection: "unreachable" }).editable).toBe(false);
});

// ------------------------------------------------------------------ timeline events

test("event text reads like GitHub's", () => {
  expect(eventText(ev(0, "Status", "Ready", "In progress"))).toMatchObject({ actor: "@tiago", text: "changed Status from Ready to In progress" });
  expect(eventText(ev(0, "labels", [], ["bug"]))).toMatchObject({ text: "added bug" });
  expect(eventText(ev(0, "labels", ["bug", "ui"], ["docs"])).text).toBe("added docs and removed bug, ui");
  expect(eventText(ev(0, "assignees", [], ["alex"])).text).toBe("assigned @alex");
  expect(eventText(ev(0, "assignees", ["alex"], [])).text).toBe("unassigned @alex");
  expect(eventText(ev(0, "state", "OPEN", "CLOSED", null), { reason: "COMPLETED" })).toMatchObject({ actor: "on GitHub", text: "closed this as completed", glyph: "circle-check" });
  expect(eventText(ev(0, "state", "CLOSED", "OPEN")).text).toBe("reopened this");
  expect(eventText(ev(0, "title", "a", "b")).text).toBe("changed the title from a to b");
  expect(eventText(ev(0, "Priority", null, "P0")).text).toBe("set Priority to P0");
  expect(eventText(ev(0, "Priority", "P0", null)).text).toBe("cleared Priority");
  expect(eventText(ev(0, "milestone", null, "v0.1")).text).toBe("added this to the v0.1 milestone");
  expect(eventText(ev(0, "body", "a", "b"))).toBeNull();
});

test("comments and events interleave by time; a closing state takes its reason from the same moment", () => {
  const comments = [{ id: 1, createdAt: at(5) }, { id: 2, createdAt: at(30) }];
  const events = [ev(1, "Status", "Ready", "Done"), ev(20, "state", "OPEN", "CLOSED", null), ev(20, "stateReason", null, "NOT_PLANNED", null), ev(40, "labels", [], ["bug"])];
  const items = timelineItems(comments, events, { now: NOW });
  expect(items.map((x) => (x.kind === "comment" ? `c${x.id}` : x.text))).toEqual(["changed Status from Ready to Done", "c1", "closed this as not planned", "c2", "added bug"]);
  expect(items[0]).toMatchObject({ kind: "event", actor: "@tiago", time: "42 min ago" });
});

test("4 consecutive events by one person within 10 minutes fold into one line that expands", () => {
  const events = [ev(0, "Status", "Ready", "In progress"), ev(2, "labels", [], ["bug"]), ev(5, "labels", ["bug"], []), ev(9, "Priority", null, "P1"), ev(30, "Priority", "P1", "P0")];
  const items = timelineItems([], events, { now: NOW });
  expect(items).toHaveLength(2);
  expect(items[0]).toMatchObject({ kind: "fold", actor: "@tiago", text: "made 4 changes", count: 4 });
  expect(items[0].events).toHaveLength(4);
  expect(items[1]).toMatchObject({ kind: "event", text: "changed Priority from P1 to P0" });
  const open = timelineItems([], events, { now: NOW, expanded: new Set([items[0].key]) });
  expect(open.map((x) => x.kind)).toEqual(["fold", "event", "event", "event", "event", "event"]);
  expect(open[0].open).toBe(true);
});

test("two events, another actor, a comment or a gap over 10 minutes break a run", () => {
  expect(timelineItems([], [ev(0, "Status", "a", "b"), ev(1, "Priority", null, "P1")], { now: NOW }).map((x) => x.kind)).toEqual(["event", "event"]);
  const mixed = [ev(0, "Status", "a", "b"), ev(1, "Priority", null, "P1"), ev(2, "Size", null, "S", "alex"), ev(3, "Estimate", null, 3)];
  expect(timelineItems([], mixed, { now: NOW }).every((x) => x.kind === "event")).toBe(true);
  const split = [ev(0, "Status", "a", "b"), ev(1, "Priority", null, "P1"), ev(2, "Size", null, "S")];
  expect(timelineItems([{ id: 9, createdAt: at(1.5) }], split, { now: NOW }).map((x) => x.kind)).toEqual(["event", "event", "comment", "event"]);
  const slow = [ev(0, "Status", "a", "b"), ev(6, "Priority", null, "P1"), ev(12, "Size", null, "S")];
  expect(timelineItems([], slow, { now: NOW }).map((x) => x.kind)).toEqual(["event", "event", "event"]);
});

// ------------------------------------------------------------------ agents and development (v2.6)

test("an Agents section sits right before Development; Development carries the PR view, its lines and the local branch", () => {
  const pr = { id: "PR_1", number: 33, url: "u", title: "t", state: "OPEN", draft: false, review: "CHANGES_REQUESTED", reviewsOnHead: 1, deciders: ["alex"], decidedOnHead: true, checks: { passed: 3, failed: 2, running: 0, total: 5 }, failedChecks: ["lint"] };
  const i = hubIssue(10, { prs: [pr] });
  const agents = [{ key: "lead:t1", name: "lead-10", role: "lead", status: "blocked" }];
  const local = { kind: "dirty", branch: "10-x", files: 3 };
  const s = issueView(i, { bp: "default", h: 900, meta: META, agents, local }).sections;
  const keys = s.map((x) => x.key);
  expect(keys.slice(-2)).toEqual(["agents", "development"]);
  expect(s.find((x) => x.key === "agents").rows).toBe(agents);
  const dev = s.find((x) => x.key === "development");
  expect(dev.local).toBe(local);
  expect(dev.prs[0]).toMatchObject({ number: 33, view: { state: "open", review: { kind: "changes", count: 1 } }, lines: { review: "Changes requested by @alex · 1 review since the last commit", checks: "2 of 5 checks failed · lint" } });
  const bare = issueView(hubIssue(11), { bp: "default", h: 900, meta: META, local }).sections;
  expect(bare.map((x) => x.key)).toContain("development");
  expect(bare.find((x) => x.key === "development")).toMatchObject({ prs: [], local });
  expect(bare.map((x) => x.key)).not.toContain("agents");
  const none = issueView(hubIssue(11), { bp: "default", h: 900, meta: META, agents: [] }).sections.map((x) => x.key);
  expect(none).not.toContain("development");
  expect(none).not.toContain("agents");
});
