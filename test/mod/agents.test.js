import { expect, test } from "bun:test";
import { agentChip, agentTooltip, matchAgent } from "../../mod/lib/agents.js";

const agents = [
  { address: "t11", status: "working", pane: "p1" },
  { address: "vps/t7", status: "blocked", pane: "p2" },
  { address: "t7", status: "idle", pane: "p3" },
];
const hostnames = new Map([[null, "Tiagos-MacBook-Pro.local"], ["vps", "vps-1"]]);
const claim = (host, terminal, worker = "mbp/claude-1") => ({ worker, owner: "tiago", since: "2026-11-19T12:31:00Z", host, terminal });

test("claim with host = this computer and terminal t11 matches the agent at address t11", () => {
  expect(matchAgent(claim("Tiagos-MacBook-Pro.local", "t11"), agents, hostnames)).toBe(agents[0]);
});

test("hostnames match without their domain and case", () => {
  expect(matchAgent(claim("tiagos-macbook-pro", "t11"), agents, hostnames)).toBe(agents[0]);
});

test("claim on machine vps (hostname vps-1) matches address vps/t7", () => {
  expect(matchAgent(claim("vps-1", "t7"), agents, hostnames)).toBe(agents[1]);
});

test("unknown host → no match → chip shows the claim only", () => {
  const c = claim("elsewhere", "t11");
  expect(matchAgent(c, agents, hostnames)).toBeNull();
  expect(agentChip(c, null)).toEqual({ text: "mbp/claude-1", state: "claim", label: "Claimed" });
});

test("a claim without host or terminal, or a terminal that isn't an agent, has no match", () => {
  expect(matchAgent(claim(null, "t11"), agents, hostnames)).toBeNull();
  expect(matchAgent(claim("vps-1", null), agents, hostnames)).toBeNull();
  expect(matchAgent(claim("vps-1", "t99"), agents, hostnames)).toBeNull();
  expect(matchAgent(null, agents, hostnames)).toBeNull();
});

test("blocked agent → 'Needs you'", () => {
  expect(agentChip(claim("vps-1", "t7"), agents[1])).toEqual({ text: "mbp/claude-1", state: "blocked", label: "Needs you" });
  expect(agentChip(claim("x", "t11"), agents[0]).label).toBe("Working");
  expect(agentChip(claim("x", "t7"), { status: "done" }).label).toBe("Done");
  expect(agentChip(claim("x", "t7"), { status: "idle" }).label).toBe("Idle");
});

test("other people's agents name their owner in the tooltip", () => {
  const c = { ...claim("vps-1", "t7", "vps/codex-2"), owner: "alex" };
  expect(agentTooltip(c, "tiago", null)).toMatch(/^vps\/codex-2 · @alex's agent · since \d\d:\d\d$/);
  expect(agentTooltip(claim("x", "t1"), "tiago", { status: "working" })).toMatch(/^mbp\/claude-1 · Working · since \d\d:\d\d$/);
});

import { myAgentsView, parseCommand } from "../../mod/lib/agents.js";
import { hubIssue } from "./fixtures.js";

const NOW = Date.parse("2026-11-19T12:43:00Z");
const claimed = (n, worker, since, terminal) => hubIssue(n, { fields: { title: `Issue ${n}`, Worker: worker }, claim: { worker, owner: "tiago", since, host: "Tiagos-MacBook-Pro.local", terminal } });

test("My agents: rows with the live state, a dock normally, one line when short, a header dropdown in board mode", () => {
  const claims = [claimed(108, "mbp/claude-1", "2026-11-19T12:01:00Z", "t11"), claimed(12, "mbp/codex", "2026-11-19T12:30:00Z", "t99")];
  const v = myAgentsView(claims, agents, hostnames, { now: NOW, bp: "default", hm: "full" });
  expect(v.mode).toBe("dock");
  expect(v.rows[0]).toMatchObject({ issue: "108", worker: "mbp/claude-1", idText: "#108", title: "Issue 108", age: "42m", state: "working", label: "Working" });
  expect(v.rows[1]).toMatchObject({ state: "claim", label: "Claimed" });
  expect(myAgentsView(claims, agents, hostnames, { now: NOW, bp: "default", hm: "short" })).toMatchObject({ mode: "line", line: "My agents 2 · claude-1 on #108 · codex on #12" });
  expect(myAgentsView(claims, agents, hostnames, { now: NOW, bp: "board", hm: "full" }).mode).toBe("header");
  expect(myAgentsView([], agents, hostnames, { now: NOW, bp: "default", hm: "full" }).mode).toBe("none");
});

test("parseCommand reads the open command with or without an issue", () => {
  expect(parseCommand("focus")).toEqual({ name: "focus", issue: null });
  expect(parseCommand("open")).toEqual({ name: "open", issue: null });
  expect(parseCommand("open:115")).toEqual({ name: "open", issue: "115" });
  expect(parseCommand('open {"issue":"L-3"}')).toEqual({ name: "open", issue: "L-3" });
  expect(parseCommand("herdr-gh-sync.open")).toEqual({ name: "open", issue: null });
});

test("myAgentsView rows carry the step, and the one-line form shows it", () => {
  const i = hubIssue(24, { fields: { title: "Slugify", Worker: "mbp/lead-24" }, claim: { worker: "mbp/lead-24", owner: "tiago", since: "2026-11-19T12:01:00Z", host: "x", terminal: "t1" }, progress: { step: "implement", label: "Implement", index: 6, total: 11, round: 1 } });
  const v = myAgentsView([i, claimed(12, "mbp/codex", "2026-11-19T12:30:00Z", "t99")], [], new Map(), { now: NOW, bp: "default", hm: "short" });
  expect(v.rows[0].step).toBe("6/11 Implement"); expect(v.rows[1].step).toBeNull();
  expect(v.line).toContain("lead-24 on #24 · 6/11"); expect(v.line).toContain("codex on #12");
});
