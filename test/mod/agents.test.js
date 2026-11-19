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
  const c = { ...claim("vps-1", "t7", "vps/codex-2"), owner: "jma" };
  expect(agentTooltip(c, "tiago", null)).toMatch(/^vps\/codex-2 · @jma's agent · since \d\d:\d\d$/);
  expect(agentTooltip(claim("x", "t1"), "tiago", { status: "working" })).toMatch(/^mbp\/claude-1 · Working · since \d\d:\d\d$/);
});
