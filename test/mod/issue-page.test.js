import { expect, test } from "bun:test";
import { issueView } from "../../mod/lib/view.js";
import { issueUrl } from "../../mod/lib/issue-page.js";
import { eventText, timelineItems } from "../../mod/lib/timeline.js";
import { hubIssue, META } from "./fixtures.js";

const NOW = Date.parse("2026-11-19T12:43:00Z");
const at = (min) => new Date(Date.parse("2026-11-19T12:00:00Z") + min * 60_000).toISOString();
const ev = (min, field, from, to, by = "tiago", source = by ? "hub" : "github") => ({ at: at(min), by, source, field, from, to });

// ------------------------------------------------------------------ properties (read-only, pane-design v3 "Issue view, read-only")

const ALLOWED = ["github", "local", "agents"];
const CLAIM = { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T09:43:00Z", host: "mac", terminal: "t1" };

test("two boxes: From GitHub (Status, Assignees, Labels, links) and Local (only what has a value); nothing else", () => {
  const bare = issueView(hubIssue(1), { bp: "default", h: 900, meta: META, now: NOW });
  expect(bare.sections.map((s) => s.key)).toEqual(["github"]); // Local is left out when it would be empty
  const gh = bare.sections[0];
  expect(gh).toMatchObject({ title: "From GitHub", relationships: false });
  expect(gh.rows.map((r) => r.key)).toEqual(["Status", "Assignees", "Labels"]);
  expect(gh.rows[1]).toMatchObject({ label: "Assignees", items: [], empty: "None" });
  expect(gh.rows[2]).toMatchObject({ label: "Labels", items: [], empty: "None" });
  // Fields the hub no longer reads (left over in an old copy) never come back.
  const full = hubIssue(1, {
    fields: { assignees: ["alex"], labels: ["bug"], milestone: "v0.1", issueType: "Bug", Priority: "P1", Size: "M" },
    links: [{ kind: "blocked_by", from: "I_1", to: "I_7", fromNumber: 1, toNumber: 7 }], prs: [{ number: 31, title: "Fix", state: "OPEN", url: "u" }],
  });
  const v = issueView(full, { bp: "default", h: 900, meta: META, now: NOW, local: { kind: "dirty", branch: "1-x", files: 3 } });
  for (const k of v.sections.map((s) => s.key)) expect(ALLOWED).toContain(k);
  expect(v.sections.map((s) => s.key)).toEqual(["github", "local"]);
  expect(v.sections[0].rows[1].items).toEqual([{ login: "alex", initials: "AL" }]);
  expect(v.sections[0].relationships).toBe(true);
  expect(issueView(hubIssue(3), { bp: "default", h: 900, meta: META, parent: { id: "#1", title: "Epic" } }).sections[0].relationships).toBe(true);
});

test("From GitHub: the Status with when it was set, and when the board was fetched", () => {
  const since = new Date(2026, 10, 17, 14, 20).toISOString(); // a Tuesday
  const i = hubIssue(1, { fields: { Status: "Ready", Priority: "P1" }, statusChangedAt: since });
  const gh = issueView(i, { bp: "default", h: 900, meta: META, now: NOW, fetchedAt: new Date(2026, 10, 19, 15, 12).toISOString() }).sections[0];
  expect(gh.note).toBe("fetched 15:12");
  expect(gh.rows[0]).toMatchObject({ key: "Status", label: "Status", value: "Ready", since: "since Tue 14:20" });
  expect(issueView(hubIssue(1), { bp: "default", h: 900, meta: META }).sections[0].rows[0]).toMatchObject({ value: "Backlog", since: null });
  expect(issueView(hubIssue(1), { bp: "default", h: 900, meta: META }).sections[0].note).toBeNull();
});

test("Local: the claim shows even with no live agent, with the run, reviews and the branch", () => {
  const i = hubIssue(1, { claim: CLAIM });
  const local = issueView(i, { bp: "default", h: 900, meta: META, now: NOW }).sections.find((s) => s.key === "local");
  expect(local).toMatchObject({ title: "Local", note: "never sent to GitHub", agent: { text: "mbp/claude-1", state: "claim", since: "claimed 3h ago" }, run: false, local: null });
  const live = issueView(i, { bp: "default", h: 900, meta: META, now: NOW, agentState: "working", run: true, local: { kind: "clean", branch: "1-x" } }).sections.find((s) => s.key === "local");
  expect(live).toMatchObject({ agent: { state: "working" }, run: true, local: { branch: "1-x" } });
  expect(issueView(hubIssue(2), { bp: "default", h: 900, meta: META, run: true }).sections.map((s) => s.key)).toContain("local");
});

test("the relationships section has no add or remove actions", () => {
  const i = hubIssue(1, { links: [{ kind: "parent", from: "I_1", to: "I_2", fromNumber: 1, toNumber: 2 }] });
  const rel = issueView(i, { bp: "default", h: 900, meta: META }).sections.find((s) => s.key === "github");
  expect(rel.relationships).toBe(true);
  for (const k of ["add", "remove", "actions", "onAdd", "onRemove"]) expect(Object.keys(rel)).not.toContain(k);
});

test("the issue view is read-only and opens on GitHub", () => {
  const i = hubIssue(12);
  const v = issueView(i, { bp: "default", h: 900, meta: { ...META, repo: "o/r" }, connection: "live" });
  expect(v.editable).toBe(false);
  expect(v.openOnGitHub).toBe("https://github.com/o/r/issues/12");
  expect(issueView(i, { bp: "default", h: 900, meta: null }).openOnGitHub).toBeNull();
  expect(issueUrl("o/r", i)).toBe(v.openOnGitHub);
  expect(issueUrl("o/r", hubIssue("L-3"))).toBeNull();
});

test("no conflict or error notices", () => {
  const i = { ...hubIssue(1), sync: { state: "error", matchedAt: null, pendingFields: [], conflicts: [{ field: "labels", ghValue: [], detectedAt: "x", commentId: null }], errors: [{ field: "assignees", message: "m" }] } };
  const kinds = issueView(i, { bp: "default", h: 900, meta: META }).notices.map((n) => n.kind);
  expect(kinds).not.toContain("conflict");
  expect(kinds).not.toContain("error");
});

// ------------------------------------------------------------------ layout (design §8 v2.1; v3: no Sync block, no comment composer)

test("narrow to wide: head is title + meta, the properties scroll above the body, the Local note box pinned", () => {
  const v = issueView(hubIssue(1), { bp: "default", h: 900, meta: META });
  expect(v.layout).toBe("single");
  expect(v.order).toEqual({ head: ["title", "meta"], scroll: ["notices", "properties", "description", "subIssues", "timeline"], side: [], pinned: ["note"] });
});

test("board width: the properties move to the 280 px sidebar; the Sync block is gone", () => {
  const v = issueView(hubIssue(1), { bp: "board", h: 900, meta: META });
  expect(v.layout).toBe("sidebar");
  expect(v.order).toEqual({ head: ["title", "meta"], scroll: ["notices", "description", "subIssues", "timeline"], side: ["properties"], pinned: ["note"] });
  expect(Object.keys(v)).not.toContain("sidebarSync");
});

test("under 420 the properties collapse, except in the sidebar", () => {
  expect(issueView(hubIssue(1), { bp: "default", h: 380, meta: META }).fieldsCollapsed).toBe(true);
  expect(issueView(hubIssue(1), { bp: "board", h: 380, meta: META }).fieldsCollapsed).toBe(false);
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

test("the v2.6 Agents box sits under the two boxes", () => {
  const agents = [{ key: "lead:t1", name: "lead-10", role: "lead", status: "blocked" }];
  const s = issueView(hubIssue(10, { prs: [{ number: 33 }] }), { bp: "default", h: 900, meta: META, agents, local: { kind: "dirty", branch: "10-x", files: 3 } }).sections;
  expect(s.map((x) => x.key)).toEqual(["github", "local", "agents"]);
  expect(s.find((x) => x.key === "agents").rows).toBe(agents);
  expect(issueView(hubIssue(11), { bp: "default", h: 900, meta: META, agents: [] }).sections.map((x) => x.key)).toEqual(["github"]);
});
