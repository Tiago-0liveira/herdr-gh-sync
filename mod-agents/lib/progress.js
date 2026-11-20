// Pure: the slim issue-progress bar under an agent's name in the Agents sidebar. No "herdr" imports.
// The keys below are written by the herdr-gh-sync mod (mod/lib/runs.js, mod/lib/settings.js);
// test/mod-agents checks they match.
export const RUNS_KEY = "herdr-gh-sync.runs"; // { [agent address]: { issue, title, label, index, total, round, blocked } }
export const PREFS_KEY = "herdr-gh-sync.prefs"; // { sidebarProgress?: boolean, ... }

/** null (no bar) or { segs: ("on" | "blk" | "off")[], tooltip }. "blk" marks the done segments of a blocked run. */
export function rowBar(address, runs, prefs) {
  if (prefs?.sidebarProgress === false) return null;
  const r = runs?.[address];
  if (!r) return null;
  const total = Math.max(1, r.total || 11);
  const done = Math.max(0, Math.min(total, r.index || 0));
  const segs = Array.from({ length: total }, (_, i) => (i < done ? (r.blocked ? "blk" : "on") : "off"));
  const round = r.round > 1 ? ` · round ${r.round}` : "";
  return { segs, tooltip: `${r.issue} ${r.title} · ${r.index}/${r.total} ${r.label}${round}` };
}
