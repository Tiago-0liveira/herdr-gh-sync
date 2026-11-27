// Text the pane shows: relative times, ids, the cycle strip and the paused copy (pane-design.md §3, §6, §8).

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const ms = (iso) => (iso == null ? null : typeof iso === "number" ? iso : Date.parse(iso));

export function ago(iso, now) {
  const t = ms(iso);
  if (t == null) return "never";
  const d = Math.max(0, now - t);
  if (d < MIN) return "just now";
  if (d < HOUR) return `${Math.floor(d / MIN)} min ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)} h ago`;
  return `${Math.floor(d / DAY)} d ago`;
}

export function short(iso, now) {
  const d = Math.max(0, now - ms(iso));
  if (d < MIN) return "<1m";
  if (d < HOUR) return `${Math.floor(d / MIN)}m`;
  if (d < DAY) return `${Math.floor(d / HOUR)}h`;
  return `${Math.floor(d / DAY)}d`;
}

/** Local HH:MM. */
export function clock(iso) {
  const d = new Date(ms(iso));
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Local "26 Nov" (Archive's dates). */
export function dayMonth(iso) {
  const d = new Date(ms(iso));
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function issueId(issue) {
  return issue.number != null ? `#${issue.number}` : issue.id;
}

const LABELS = { title: "Title", body: "Description", state: "State", stateReason: "Reason", labels: "Labels", assignees: "Assignees", milestone: "Milestone", issueType: "Type" };
export function fieldLabel(f) {
  return LABELS[f] ?? f;
}

const inMin = (iso, now) => Math.max(0, Math.ceil((ms(iso) - now) / MIN));

/** When the next cycle runs. A next time that isn't after the last cycle's finish (the hub before its
 *  19 Nov fix sent the cycle that had just run) is replaced by finish + interval. */
export function nextCycleAt(sync) {
  const next = ms(sync?.nextCycleAt), done = ms(sync?.lastCycle?.finishedAt);
  if (next != null && done != null && next <= done && sync.cycleIntervalS) return done + sync.cycleIntervalS * 1000;
  return next;
}

/** The fetch strip's text at a breakpoint (pane-design v3 "Fetch"): when the board was last fetched and when the
 *  next fetch is. "board" (the Board tab header at ≥ 1100) gives the next time in full. The hub only reads. */
export function cycleStrip(sync, bp, now) {
  const last = sync.lastCycle ? clock(sync.lastCycle.finishedAt) : null;
  if (sync.running) return last ? `Fetching… · last ${last}` : "Fetching…";
  const next = nextCycleAt(sync);
  const parts = [];
  if (last && bp !== "narrow") parts.push(`Fetched ${last}`);
  if (next != null) parts.push(bp === "board" ? `next ${clock(next)} (in ${inMin(next, now)}m)` : `next ${inMin(next, now)}m`);
  return parts.length ? parts.join(" · ") : "No fetch yet";
}

/** The pane's own words for a pause (the hub's `paused.banner` is its log text). */
export function pausedBanner(sync) {
  return `GitHub fetch paused since ${clock(sync.paused.since)}`;
}

/** The URL when it is a github.com page, else null: the open buttons, g / ⇧G and the menu items hand it to `open`. */
export function githubLink(url) {
  return typeof url === "string" && url.startsWith("https://github.com/") && url.length > "https://github.com/".length ? url : null;
}

/** The URL when it is an http(s) link with a host, else null: markdown links and image chips hand it to `open`, which would otherwise launch apps, files, shares or treat "-R" as an option. */
export function webLink(url) {
  return typeof url === "string" && /^https?:\/\/[^\s/?#]+[^\s]*$/i.test(url) ? url : null;
}
