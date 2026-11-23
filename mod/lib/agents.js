// A claim → the live Herdr agent working on it (author decision 1, 19 Nov).
// `hgs start` records the claim's host (hostname) and terminal ($HC_TERMINAL_ID on that machine).
import { clock, issueId, short } from "./format.js";
import { runView } from "./runs.js";

const norm = (h) => (h ? String(h).toLowerCase().replace(/\.local$/, "").split(".")[0] : null);

/**
 * hostnames: Map of Herdr machine name (null = this computer) → its hostname.
 * The agent address is `terminal` here and `<machine>/<terminal>` on a remote machine.
 */
export function matchAgent(claim, herdrAgents, hostnames) {
  if (!claim?.host || !claim?.terminal) return null;
  const want = norm(claim.host);
  for (const [machine, host] of hostnames) {
    if (norm(host) !== want) continue;
    const address = machine == null ? claim.terminal : `${machine}/${claim.terminal}`;
    return herdrAgents.find((a) => a.address === address) ?? null;
  }
  return null;
}

const LABEL = { working: "Working", blocked: "Needs you", done: "Done", idle: "Idle" };

export function agentChip(claim, agent) {
  const state = agent?.status ?? "claim";
  return { text: claim.worker, state, label: LABEL[state] ?? "Claimed" };
}

/** "vps/codex-2 · @alex's agent · since 12:31" for others' agents; my own say their live state. */
export function agentTooltip(claim, me, agent) {
  const who = claim.owner !== me ? `@${claim.owner}'s agent` : agentChip(claim, agent).label;
  return `${claim.worker} · ${who} · since ${clock(claim.since)}`;
}

/** My agents: my claims with Herdr's live state. A dock normally, one line under 420 px, a header dropdown in board mode. */
export function myAgentsView(claims, herdrAgents, hostnames, { now, bp, hm }) {
  const rows = claims.map((i) => {
    const agent = matchAgent(i.claim, herdrAgents, hostnames);
    const chip = agentChip(i.claim, agent);
    const run = runView(i, agent, i.claim.owner);
    return { issue: i.id, worker: i.claim.worker, idText: issueId(i), title: i.fields.title ?? "", age: short(i.claim.since, now), state: chip.state, label: chip.label, program: agent?.program ?? null, step: run?.total ? run.text : null, count: run?.total ? `${run.index}/${run.total}` : null };
  });
  if (!rows.length) return { mode: "none", rows };
  const mode = bp === "board" ? "header" : hm === "full" ? "dock" : "line";
  const line = `My agents ${rows.length} · ${rows.map((r) => `${r.worker.split("/").pop()} on ${r.idText}${r.count ? ` · ${r.count}` : ""}`).join(" · ")}`;
  return { mode, rows, line };
}

/** nextCommand() strings: "focus", "open:<id>", "open <id>" (Herdr drops an args object, so "open" alone has no issue). */
export function parseCommand(c) {
  const m = /^(?:herdr-gh-sync\.)?([a-z_-]+)(?:[:\s]+(.*))?$/i.exec(String(c ?? "").trim());
  if (!m) return { name: String(c), issue: null };
  let issue = null;
  const rest = m[2]?.trim();
  if (rest) {
    try { const j = JSON.parse(rest); issue = j && typeof j === "object" ? (j.issue != null ? String(j.issue) : null) : String(j); }
    catch { issue = rest; }
  }
  return { name: m[1], issue };
}
