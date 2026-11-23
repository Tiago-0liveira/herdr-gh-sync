import { test, expect } from "bun:test";
import * as A from "../../mod/lib/issue-agents.js";

const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false };
const CODEX = { key: "codex", name: "Codex", icon: "icons/codex.svg", tint: false };
const issue = { id: "10", number: 10, fields: { title: "CLI: parse arguments" } };
const lead = (status = "blocked") => ({ address: "t1", pane: "p1", tab_name: "lead tab", title: "claude", status, program: CLAUDE });
const pane = (o) => ({ pane: "p9", terminal: "t9", tab: "tb", title: "zsh", cwd: "/r", branch: null, status: null, program: CODEX, ...o });
const chip = (o = {}) => ({ reviewer: "Claude", name: "review-claude-10", round: 1, state: "reviewing", text: "● reviewing", address: "t2", live: true, ...o });
const terms = [{ address: "t1", name: "lead-10", program: CLAUDE }, { address: "t2", name: "review-claude-10", program: CLAUDE }, { address: "t3", name: "fix-lint", program: CODEX }];

function three(leadStatus = "blocked", otherStatus = "idle") {
  return A.issueAgents(issue, {
    lead: lead(leadStatus), run: { text: "9/11 Review" },
    panes: [pane({ pane: "p1", terminal: "t1", status: leadStatus, branch: "10-cli-parse-arguments" }),
      pane({ pane: "p3", terminal: "t3", status: otherStatus, branch: "10-cli-parse-arguments" }),
      pane({ pane: "p4", terminal: "t4", status: "working", branch: "12-x" }),
      pane({ pane: "p5", terminal: "t5", status: null, branch: "10-cli-parse-arguments" })],
    terminals: terms, chips: [chip()], roots: ["/r"],
  });
}

test("who counts", () => {
  const rows = three();
  expect(rows.map((r) => r.role)).toEqual(["lead", "reviewer", null]);
  expect(rows.map((r) => r.status)).toEqual(["blocked", "working", "idle"]);
  expect(rows.map((r) => r.name)).toEqual(["lead-10", "review-claude-10", "fix-lint"]);
  expect(rows[0]).toMatchObject({ pane: "p1", terminal: "t1", address: "t1", step: "9/11 Review", program: CLAUDE });
  expect(rows[1]).toMatchObject({ pane: null, terminal: "t2", round: 1, program: CLAUDE });
  expect(rows[2]).toMatchObject({ pane: "p3", terminal: "t3", program: CODEX });
  expect(new Set(rows.map((r) => r.key)).size).toBe(3);
  expect(three("working", "blocked").map((r) => r.role)).toEqual([null, "lead", "reviewer"]);
  expect(three("working", "done")[2].status).toBe("idle");
  expect(A.issueAgents({ id: "L-3", number: null }, { lead: null, run: null, panes: [pane({ status: "idle", branch: "3-x" })], terminals: [], chips: [] })).toEqual([]);
  const finished = A.issueAgents(issue, { lead: null, run: null, panes: [], terminals: [], chips: [chip({ live: false, state: "failed", text: "✕ failed (exit 1)" })] });
  expect(finished[0]).toMatchObject({ status: "finished", role: "reviewer" });
  // Name falls back to the tab name, then the title.
  expect(A.issueAgents(issue, { lead: lead("idle"), run: null, panes: [], terminals: [], chips: [] })[0].name).toBe("lead tab");
  expect(A.issueAgents(issue, { lead: { ...lead("idle"), tab_name: "" }, run: null, panes: [], terminals: [], chips: [] })[0].name).toBe("claude");
  expect(A.issueAgents(issue, {})).toEqual([]);
});

const rowsOf = (statuses) => statuses.map((status, i) => ({ key: `k${i}`, name: `n${i}`, role: i === 1 ? "lead" : null, program: i === 1 ? CLAUDE : CODEX, status, pane: null, terminal: `t${i}`, address: `t${i}`, step: null, round: null }));

test("stack", () => {
  const four = rowsOf(["blocked", "working", "idle", "idle"]);
  expect(A.agentStack(four, "full")).toMatchObject({ more: 1, count: 4, urgent: "blocked" });
  expect(A.agentStack(four, "full").icons).toHaveLength(3);
  expect(A.agentStack(four, "compact").icons).toHaveLength(2);
  expect(A.agentStack(four, "compact").more).toBe(2);
  const one = A.agentStack(four, "one");
  expect(one).toEqual({ icons: [{ program: CLAUDE, status: "blocked" }], more: 0, count: 4, urgent: "blocked" });
  const three3 = rowsOf(["working", "idle", "idle"]);
  expect(A.agentStack(three3, "compact")).toMatchObject({ more: 0 });
  expect(A.agentStack(three3, "compact").icons).toHaveLength(3);
  expect(A.agentStack(three3, "full").more).toBe(0);
  const single = rowsOf(["idle"]);
  expect(A.agentStack(single, "one")).toMatchObject({ count: null, more: 0, urgent: "idle" });
  expect(A.agentStack(single, "full").icons).toEqual([{ program: CODEX, status: "idle" }]);
  expect(A.agentStack([], "full")).toBeNull();
  expect(A.agentStack(null, "one")).toBeNull();
});

const live = { panes: [{ pane: "p1", terminal: "t1" }, { pane: "p3", terminal: "t3" }], terminals: [{ address: "t1" }, { address: "t2" }, { address: "t3" }] };

test("click", () => {
  const rows = three();
  expect(A.agentAction(rows[0], "go", live)).toEqual({ kind: "focus", pane: "p1" });
  expect(A.agentAction(rows[0], "peek", live)).toEqual({ kind: "peek", terminal: "t1" });
  expect(A.agentAction(rows[1], "go", live)).toEqual({ kind: "peek", terminal: "t2" });
  const done = A.issueAgents(issue, { chips: [chip({ live: false, state: "done", text: "✓ done", address: "t7" })] })[0];
  expect(A.agentAction(done, "go", live)).toEqual({ kind: "read", address: "t7" });
  expect(A.agentAction(done, "peek", live)).toEqual({ kind: "read", address: "t7" });
});

test("missing target", () => {
  const rows = three();
  expect(A.agentAction(rows[0], "go", { panes: [], terminals: [] })).toEqual({ kind: "gone" });
  expect(A.agentAction(rows[1], "go", { panes: [], terminals: [] })).toEqual({ kind: "gone" });
  expect(A.agentAction(rows[0], "go", undefined)).toEqual({ kind: "gone" });
  expect(A.agentAction(null, "go", live)).toEqual({ kind: "gone" });
});

test("popup", () => {
  const rows = three();
  const p = A.agentsPopup(issue, rows);
  expect(p.title).toBe("Agents on #10");
  expect(p.count).toBe(3);
  expect(p.rows.map((r) => r.selected)).toEqual([true, false, false]);
  expect(p.rows.map((r) => r.role)).toEqual(["Lead", "Reviewer", null]);
  expect(p.rows.map((r) => r.line)).toEqual(["Needs you · 9/11 Review", "Reviewing · round 1", "Idle"]);
  expect(p.rows[0].agent).toBe(rows[0]);
  expect(A.stackTooltip(rows)).toBe("lead-10 needs you · review-claude-10 working · fix-lint idle");
  expect(A.agentLine({ ...rows[0], status: "working", step: "8/11 Verify" })).toBe("Working · 8/11 Verify");
  const fin = (o) => A.issueAgents(issue, { chips: [chip({ live: false, ...o })] })[0];
  expect(A.agentLine(fin({ state: "done", text: "✓ done" }))).toBe("Finished · round 1");
  expect(A.agentLine(fin({ state: "failed", text: "✕ failed (exit 1)" }))).toBe("Failed (exit 1) · round 1");
  expect(A.agentLine(fin({ state: "finished", text: "finished", round: 2 }))).toBe("Finished · round 2");
  expect(A.stackTooltip([fin({ state: "done" })])).toBe("review-claude-10 finished");
});

test("others count only inside this checkout (its roots)", () => {
  const other = (cwd) => pane({ pane: "p9", terminal: "t9", status: "idle", branch: "10-elsewhere", cwd });
  const run = (o) => A.issueAgents(issue, { panes: [o.pane], terminals: [], chips: [], roots: o.roots });
  expect(run({ pane: other("/elsewhere/repo"), roots: ["/r", "/r/worktrees/10-cli"] })).toEqual([]);
  expect(run({ pane: other("/r/worktrees/10-cli"), roots: ["/r", "/r/worktrees/10-cli"] })).toHaveLength(1);
  expect(run({ pane: other("/r/worktrees/10-cli/src/deep"), roots: ["/r/worktrees/10-cli"] })).toHaveLength(1);
  expect(run({ pane: other("/rx"), roots: ["/r"] })).toEqual([]); // a sibling folder is not inside /r
  expect(run({ pane: other("/r"), roots: [] })).toEqual([]);
  expect(run({ pane: other("/r"), roots: undefined })).toEqual([]);
  // Leads and reviewers don't depend on roots.
  expect(A.issueAgents(issue, { lead: lead("idle"), chips: [chip()], roots: [] }).map((r) => r.role)).toEqual(["reviewer", "lead"]);
});

test("doing the action: a throw from Herdr becomes the gone toast", async () => {
  const calls = [];
  const deps = (throws) => ({ run: (n, a) => { calls.push([n, a]); if (throws) throw new Error("no such pane"); }, read: async (a) => calls.push(["read", a]), toast: (t) => calls.push(["toast", t]) });
  await A.doAgentAction({ kind: "focus", pane: "p1" }, { name: "lead-10" }, deps(false));
  expect(calls.pop()).toEqual(["pane.focus", { pane: "p1" }]);
  await A.doAgentAction({ kind: "peek", terminal: "t2" }, { name: "r" }, deps(true));
  expect(calls.pop()).toEqual(["toast", "That terminal is gone"]);
  await A.doAgentAction({ kind: "focus", pane: "p1" }, { name: "lead-10" }, deps(true));
  expect(calls.pop()).toEqual(["toast", "That terminal is gone"]);
  await A.doAgentAction({ kind: "gone" }, { name: "x" }, deps(false));
  expect(calls.pop()).toEqual(["toast", "That terminal is gone"]);
  await A.doAgentAction({ kind: "read", address: "t7" }, { name: "x" }, deps(false));
  expect(calls.pop()).toEqual(["read", { kind: "read", address: "t7" }]);
});
