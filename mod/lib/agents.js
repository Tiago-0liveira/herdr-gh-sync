// A claim → the live Herdr agent working on it (author decision 1, 19 Nov).
// `hgs start` records the claim's host (hostname) and terminal ($HC_TERMINAL_ID on that machine).
import { clock } from "./format.js";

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

/** "vps/codex-2 · @jma's agent · since 12:31" for others' agents; my own say their live state. */
export function agentTooltip(claim, me, agent) {
  const who = claim.owner !== me ? `@${claim.owner}'s agent` : agentChip(claim, agent).label;
  return `${claim.worker} · ${who} · since ${clock(claim.since)}`;
}
