// Pure: the slim issue-progress bar under an agent's name in the Agents sidebar. No "herdr" imports.
// The keys below are written by the herdr-gh-sync mod (mod/lib/runs.js, mod/lib/settings.js);
// test/mod-agents checks they match.
export const RUNS_KEY = "herdr-gh-sync.runs"; // { at: ISO time, runs: { [agent address]: { issue, title, label, index, total, round, blocked } } }
export const PREFS_KEY = "herdr-gh-sync.prefs"; // { sidebarProgress?: boolean, ... }

const FRESH_MS = 90_000; // the pane republishes at least every 30 s; older means no pane is running

/** The runs map of the shared value, or {} when it has no time or is older than 90 s. Mirrors mod/lib/runs.js freshRuns. */
export function freshRuns(value, now) {
  const at = typeof value?.at === "string" ? Date.parse(value.at) : NaN;
  if (!Number.isFinite(at) || now - at >= FRESH_MS || !value.runs || typeof value.runs !== "object") return {};
  return value.runs;
}

/** null (no bar) or { segs: ("on" | "blk" | "off")[], tooltip }. "blk" marks the done segments of a blocked run. */
export function rowBar(address, value, prefs, now) {
  if (prefs?.sidebarProgress === false) return null;
  const r = freshRuns(value, now)[address];
  if (!r) return null;
  const total = Math.max(1, r.total || 11);
  const done = Math.max(0, Math.min(total, r.index || 0));
  const segs = Array.from({ length: total }, (_, i) => (i < done ? (r.blocked ? "blk" : "on") : "off"));
  const round = r.round > 1 ? ` · round ${r.round}` : "";
  return { segs, tooltip: `${r.issue} ${r.title} · ${r.index}/${r.total} ${r.label}${round}` };
}
