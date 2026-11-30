// "Still here" sensing (spec 2026-11-30 §5; pane-design v4 "What keeps a hub awake"). Changes, not state: the pane
// compares focused(), spaces() and agents() with the last check on its 60 s timer; its own handlers set one used flag.
// Pure: main.js sends POST /activity to each repo in `ping`, at most once every 5 minutes per repo unless immediate.

export const PING_EVERY_MS = 5 * 60_000;
const low = (r) => String(r ?? "").toLowerCase();

/** rows: spaces.js spaceRepos(); focused: Herdr's focused(); agents: Herdr's agents(). */
export function activityState({ rows, focused, agents }) {
  const repoOf = {};
  for (const r of rows ?? []) if (r.kind === "repo") repoOf[r.spaceId] = r.repo;
  const working = [];
  for (const a of agents ?? []) if (a?.status === "working" && a.space && !working.includes(a.space)) working.push(a.space);
  return {
    shown: (rows ?? []).find((r) => r.active)?.spaceId ?? null,
    focus: focused ? `${focused.space ?? ""}/${focused.pane ?? ""}/${focused.terminal ?? ""}` : null,
    working,
    repoOf,
  };
}

/**
 * prev: the last check's snapshot (null on pane load); cur: activityState() now.
 * Counts for repo X: the shown Space changed to X's (or the pane loaded), focus moved into X's Spaces, an agent is
 * working in X's Spaces, or the used flag is set (the shown repo). Drops repos pinged < 5 min ago, except the shown
 * repo when `immediate`. eligible: repos that may be pinged (on, hub running); null = all. pending: repos counted at an
 * earlier check but not sent (inside the spacing). → { ping: repo[], pending: repo[], snapshot: cur }.
 */
export function activityCheck(prev, cur, { usedFlag = false, now = Date.now(), lastPing = {}, immediate = false, eligible = null, pending = [] } = {}) {
  const counted = [];
  const add = (spaceId) => { const r = cur.repoOf[spaceId]; if (r && !counted.some((c) => low(c) === low(r))) counted.push(r); };
  const shownRepo = cur.repoOf[cur.shown] ?? null;
  if (!prev || prev.shown !== cur.shown) add(cur.shown);
  if (prev && cur.focus && prev.focus !== cur.focus) add(cur.focus.split("/")[0]);
  for (const sp of cur.working) add(sp);
  if (usedFlag) add(cur.shown);
  for (const r of pending) if (!counted.some((c) => low(c) === low(r))) counted.push(r); // counted earlier, inside the spacing
  const ok = eligible ? new Set(eligible.map(low)) : null;
  const last = (r) => Object.entries(lastPing).find(([k]) => low(k) === low(r))?.[1] ?? null;
  const allowed = counted.filter((r) => !ok || ok.has(low(r)));
  const due = (r) => {
    if (immediate && low(r) === low(shownRepo)) return true;
    const t = last(r);
    return t == null || now - t >= PING_EVERY_MS;
  };
  // Not due yet: kept as pending and sent at the first check after the spacing, so the sleep clock starts from the last use.
  return { ping: allowed.filter(due), pending: allowed.filter((r) => !due(r)), snapshot: cur };
}
