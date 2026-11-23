// Text the pane shows: relative times, ids, the cycle strip and the sync copy (pane-design.md §3, §6, §8).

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

export function issueId(issue) {
  return issue.number != null ? `#${issue.number}` : issue.id;
}

const LABELS = { title: "Title", body: "Description", state: "State", stateReason: "Reason", labels: "Labels", assignees: "Assignees", milestone: "Milestone", issueType: "Type" };
export function fieldLabel(f) {
  return LABELS[f] ?? f;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const inMin = (iso, now) => Math.max(0, Math.ceil((ms(iso) - now) / MIN));

/** When the next cycle runs. A next time that isn't after the last cycle's finish (the hub before its
 *  19 Nov fix sent the cycle that had just run) is replaced by finish + interval. */
export function nextCycleAt(sync) {
  const next = ms(sync?.nextCycleAt), done = ms(sync?.lastCycle?.finishedAt);
  if (next != null && done != null && next <= done && sync.cycleIntervalS) return done + sync.cycleIntervalS * 1000;
  return next;
}

/** The cycle strip's text at a breakpoint; "waiting" and errors only when non-zero. */
export function cycleStrip(sync, bp, now) {
  const full = bp === "wide" || bp === "board";
  const parts = [];
  const next = nextCycleAt(sync);
  if (sync.lastCycle && bp !== "narrow") parts.push(`${full ? "Last cycle" : "Cycle"} ${clock(sync.lastCycle.finishedAt)}`);
  if (sync.running) parts.push("cycle running");
  else if (next != null) parts.push(full ? `next ${clock(next)} (in ${inMin(next, now)}m)` : `next ${inMin(next, now)}m`);
  if (sync.queueLength > 0) parts.push(full ? `${sync.queueLength} changes waiting` : `${sync.queueLength} waiting`);
  if (sync.errors?.length) parts.push(plural(sync.errors.length, "error", "errors"));
  return parts.length ? parts.join(" · ") : "No cycle yet";
}

export function pausedBanner(sync) {
  return `GitHub sync paused since ${clock(sync.paused.since)}, ${sync.queueLength} changes waiting`;
}

export function syncMeta(issue, now) {
  const s = issue.sync;
  if (s.state === "synced" || s.state === "conflict") return `synced ${ago(s.matchedAt, now)}`;
  if (s.matchedAt == null) return "not on GitHub yet";
  return `last matched GitHub ${ago(s.matchedAt, now)}`;
}

export function syncBadge(issue) {
  const s = issue.sync;
  if (s.state === "pending") return `Pending · ${plural(s.pendingFields.length, "change", "changes")}`;
  if (s.state === "conflict") return "Conflict";
  if (s.state === "error") return "! Error";
  return "Synced";
}

/** The sync glyph's tooltip. `nextCycleAt` names when a hub-born issue gets its number. */
export function syncTooltip(issue, now, nextCycleAt = null) {
  const s = issue.sync;
  if (issue.number == null && s.matchedAt == null) return nextCycleAt ? `Created in the hub · gets a number at ${clock(nextCycleAt)}` : "Created in the hub · gets a number at the next cycle";
  if (s.state === "pending") return `Pending: ${plural(s.pendingFields.length, "hub change", "hub changes")} not on GitHub yet · synced ${ago(s.matchedAt, now)}`;
  if (s.state === "conflict") return "Conflict: hub value kept; GitHub's is in a comment";
  if (s.state === "error") {
    const e = s.errors[0];
    if (!e) return "Push failed";
    return `Push failed: ${fieldLabel(e.field)} · ${e.permanent ? "GitHub refused it" : e.nextTryAt ? `next try ${clock(e.nextTryAt)}` : "next try at the next cycle"}`;
  }
  return `Synced ${ago(s.matchedAt, now)}`;
}

export function errorRetry(err, _now) {
  if (err.permanent) return "GitHub refused it. Change the field to try again.";
  const times = err.attempts === 1 ? "once" : `${err.attempts} times`;
  const next = err.nextTryAt ? `next try ${clock(err.nextTryAt)}` : "next try at the next cycle";
  return `The hub retries every cycle: failed ${times} since ${clock(err.firstFailedAt)}, ${next}.`;
}

/** The URL when it is a github.com page, else null: the open buttons, g / ⇧G and the menu items hand it to `open`. */
export function githubLink(url) {
  return typeof url === "string" && url.startsWith("https://github.com/") && url.length > "https://github.com/".length ? url : null;
}

/** The URL when it is an http(s) link with a host, else null: markdown links and image chips hand it to `open`, which would otherwise launch apps, files, shares or treat "-R" as an option. */
export function webLink(url) {
  return typeof url === "string" && /^https?:\/\/[^\s/?#]+[^\s]*$/i.test(url) ? url : null;
}
