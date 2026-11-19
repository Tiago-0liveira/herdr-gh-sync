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

import { myAgentsView, parseCommand } from "../../mod/lib/agents.js";
import { settingsView } from "../../mod/lib/view.js";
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

test("settings view: hub, connection, token, sync and this pane", () => {
  const v = settingsView({
    cfg: { hubUrl: "http://127.0.0.1:7418", token: "hgs_abcdefghijklmnopqrstu1234" }, meta: { me: { name: "tiago", role: "admin" }, repo: "o/r", project: { title: "hgs-sandbox" } },
    sync: { lastCycle: { finishedAt: "2026-11-19T12:41:00Z", durationMs: 1500, points: 3 }, nextCycleAt: "2026-11-19T12:46:00Z", queueLength: 3, errors: [{}], budget: { remaining: 4900, limit: 5000 } },
    connection: "live", since: "2026-11-19T12:00:00Z", lastEventAt: "2026-11-19T12:42:00Z", filters: { label: "bug" }, size: { width: 340, height: 800 }, zoom: 1.2, configPath: "~/.config/herdr-gh-sync/config.json", now: NOW,
  });
  expect(v.map((s) => s.title)).toEqual(["Hub", "Token", "Sync", "This pane"]);
  const rows = Object.fromEntries(v.flatMap((s) => s.rows));
  expect(rows["Connection"]).toBe("Live since 43 min ago");
  expect(rows["Last event"]).toBe("1 min ago");
  expect(rows["Project"]).toBe("hgs-sandbox · o/r");
  expect(rows["Signed in as"]).toBe("tiago (admin)");
  expect(rows["Token"]).toBe("hgs_…1234");
  expect(rows["Waiting"]).toBe("3");
  expect(rows["GitHub budget"]).toBe("4900 / 5000");
  expect(rows["Saved filters"]).toBe("bug");
  expect(rows["Size"]).toBe("340 × 800 at zoom 1.2");
  expect(v[2].note).toBe("An admin can run a cycle early with hgs sync run");
  expect(settingsView({ cfg: null, connection: "signedOut", now: NOW })[0].rows).toContainEqual(["Connection", "Not signed in"]);
});
