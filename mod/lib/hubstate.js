// The shown Space's repo and its hub, as the pane shows them (pane-design v4 "Hub states in the pane"; spec §5).
// Pure: paneState decides what the body, the 28 px strip and the Board tab summary say; issuesButtonMark the
// Issues button's mark and tooltip; errorInfo each error cause's words and buttons. mod/ui/hubstate.js draws them.
import { clock, cycleStrip } from "./format.js";
import { localMidnight } from "./placement.js";

export const PANE_STATES = ["new", "off", "never", "notRepo", "otherMachine", "starting", "live", "asleep", "waking", "paused", "error"];

const DAY = 86_400_000;
const ms = (t) => (t == null ? null : typeof t === "number" ? t : Date.parse(t));
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "15:12" today, else "Fri 18:02". */
const showing = (t, now) => { const x = ms(t); return x >= localMidnight(now) ? clock(x) : `${WEEKDAYS[new Date(x).getDay()]} ${clock(x)}`; };
const lastFetch = (sync) => sync?.lastCycle?.finishedAt ?? null;

/** Each error cause's words and buttons (design "Errors"). Buttons: act "retry", "terminal" (argv) or "log". */
export function errorInfo(cause, { repo = "this repo", login = null, message = null, copyAt = null } = {}) {
  const who = login ? `@${login}` : "your login";
  switch (cause) {
    case "no_access": return {
      icon: "key", heading: `Can't read ${repo}`, tip: `can't read ${repo} as ${who}`,
      text: `GitHub says ${who} has no access to this repo. Ask its owner for access, or check which account gh uses.`,
      buttons: [{ id: "err-retry", text: "Try again", kind: "secondary", act: "retry" }, { id: "err-status", text: "gh auth status", kind: "plain", act: "terminal", argv: ["gh", "auth", "status"] }],
    };
    case "no_project_scope": return {
      icon: "key", heading: "The GitHub login lacks the project scope", tip: "the GitHub login lacks the project scope",
      text: `The hub needs it to read each issue's Status.${copyAt ? ` The board shows the copy from ${clock(copyAt)} until it is added.` : ""}`,
      buttons: [{ id: "err-scope", text: "Add the scope", kind: "primary", act: "terminal", argv: ["gh", "auth", "refresh", "-s", "project"] }],
    };
    case "not_logged_in": return {
      icon: "key", heading: "Not logged in to GitHub", tip: "not logged in to GitHub", text: "The hub reads GitHub with your gh login.",
      buttons: [{ id: "err-login", text: "gh auth login", kind: "primary", act: "terminal", argv: ["gh", "auth", "login"] }],
    };
    case "start": case "start_failed": return {
      icon: "unplug", heading: "The hub for this repo didn't start", tip: `the hub for ${repo} didn't start`,
      text: `${message ? `${String(message).replace(/\.\s*$/, "")}. ` : ""}Nothing was erased.`,
      buttons: [{ id: "err-retry", text: "Try again", kind: "secondary", act: "retry" }, { id: "err-log", text: "See the log", kind: "plain", act: "log" }],
    };
    case "unreachable_hub": return {
      icon: "unplug", heading: "Can't reach the hub", tip: "can't reach the hub",
      text: "Replies, Done and notes are off until it answers. Go to terminal still works.", buttons: [],
    };
    case "unreachable": return {
      icon: "unplug", heading: "GitHub isn't answering", tip: "GitHub isn't answering",
      text: `The hub tries again every 5 minutes.${copyAt ? ` The board shows what it had at ${clock(copyAt)}.` : ""}`,
      buttons: [{ id: "err-retry", text: "Try again", kind: "secondary", act: "retry" }],
    };
    default: return {
      icon: "unplug", heading: "The hub can't read GitHub", tip: `the hub for ${repo} can't read GitHub`, text: message ?? "Something went wrong reading GitHub.",
      buttons: [{ id: "err-retry", text: "Try again", kind: "secondary", act: "retry" }],
    };
  }
}

function stateOf({ space, registryEntry, sync, connection, starting, startError }) {
  if (!space || space.kind === "notRepo") return { state: "notRepo" };
  if (space.kind === "otherMachine") return { state: "otherMachine" };
  const answer = registryEntry?.answer ?? null;
  if (answer === "off" || answer === "never") return { state: answer };
  if (answer !== "on") return { state: "new" };
  if (!sync && startError) return { state: "error", error: { cause: "start_failed", message: startError } };
  if (!sync && starting) return { state: "starting" };
  if (!sync) return connection === "unreachable" ? { state: "error", error: { cause: "unreachable_hub", message: null } } : { state: "starting" };
  const state = PANE_STATES.includes(sync.state) ? sync.state : sync.paused ? "paused" : "live";
  return state === "error" ? { state, error: sync.error ?? { cause: "other", message: null } } : { state };
}

const sec = (text) => ({ text, tone: "sec" });

/**
 * { state, error, strip, summary } for the shown Space. args: { space (spaces.js spaceRepos entry), registryEntry, sync (GET /sync),
 * connection, hasStored (a board copy is kept; alias hasSnapshot), starting (hgs is starting it), startError (hgs's message), now, bp (the panel breakpoint, for v3's fetch line), wide (the Board tab ≥ 1100) }.
 * strip: { mark: "spinner"|"dot"|"moon", tone, parts: [{ text, tone }], tooltip } or null; summary: the Board tab's text or null.
 */
export function paneState({ space, registryEntry = null, sync = null, connection = null, hasStored, hasSnapshot = false, starting = false, startError = null, now = Date.now(), bp = "wide", wide = true } = {}) {
  hasStored = hasStored ?? hasSnapshot;
  const { state, error = null } = stateOf({ space, registryEntry, sync, connection, starting, startError });
  const last = lastFetch(sync);
  let strip = null, summary = null;
  if (state === "starting") {
    const text = hasStored && last ? `Starting · showing ${showing(last, now)}` : "Starting · first fetch from GitHub…";
    strip = { mark: "spinner", tone: "muted", parts: [sec(text)], tooltip: null };
    summary = hasStored ? text : null;
  } else if (state === "live") {
    strip = { mark: "dot", tone: "ansi2", parts: [sec(cycleStrip(sync, bp, now))], tooltip: null };
    summary = cycleStrip(sync, "board", now);
  } else if (state === "asleep") {
    const since = `Asleep since ${clock(sync.stateSince)}`;
    strip = { mark: "moon", tone: "muted", parts: [{ text: since, tone: "muted" }, sec("· wakes when you use Herdr")], tooltip: last ? `last fetch ${showing(last, now)}` : null };
    summary = wide ? `${since}${last ? ` · showing ${showing(last, now)}` : ""} · wakes when you use Herdr` : since;
  } else if (state === "waking") {
    const text = `Waking now · fetching…${last ? ` · last ${showing(last, now)}` : ""}`;
    strip = { mark: "spinner", tone: "muted", parts: [sec(text)], tooltip: null };
    summary = text;
  } else if (state === "paused") {
    const until = sync.pausedUntil ?? sync.account?.resetAt ?? null;
    const parts = [{ text: until ? `Paused until ${clock(until)}` : "Paused", tone: "working" }, ...(last ? [sec(`· showing ${showing(last, now)}`)] : [])];
    strip = { mark: "dot", tone: "working", parts, tooltip: null };
    summary = parts.map((p) => p.text).join(" ");
  } else if (state === "error" && hasStored && error?.cause !== "unreachable_hub") {
    const parts = [{ text: `Can't fetch since ${clock(sync?.stateSince ?? now)}`, tone: "blocked" }, ...(last ? [sec(`· showing ${showing(last, now)}`)] : [])];
    strip = { mark: "dot", tone: "blocked", parts, tooltip: null };
    summary = parts.map((p) => p.text).join(" ");
  }
  return { state, error, strip, summary };
}

/**
 * The Issues button's mark after the label (design "Issues button"). A count always wins over a mark; "+n" counts
 * questions in other repos. args: { state, repo, count, sync, login, error, machine, elsewhere: [{ repo, space, count }] }.
 * → { mark: null|"spinner"|"moon"|"dot", tone, dim (icon and label in dim), tooltip (null: the caller's v3 tooltip), plus }
 */
export function issuesButtonMark({ state, repo = null, count, needsYou = 0, sync = null, login = null, error = null, machine = null, elsewhere = [] } = {}) {
  count = count ?? needsYou ?? 0;
  const others = (elsewhere ?? []).filter((x) => x.count > 0);
  const n = others.reduce((a, x) => a + x.count, 0);
  const plus = n ? `+${n}` : null;
  const out = (mark, tone, tooltip, dim = false) => ({ mark: count > 0 ? null : mark, tone: count > 0 ? null : tone, dim, tooltip: count > 0 ? null : tooltip, plus });
  if (state === "live" && !count && others.length) {
    const o = others[0];
    return { mark: null, tone: null, dim: false, tooltip: `Issues · nothing waiting here · ${o.count} question${o.count === 1 ? "" : "s"} in ${o.repo}${o.space ? ` (Space ${o.space})` : ""}`, plus };
  }
  switch (state) {
    case "starting": return out("spinner", "muted", `Issues · starting ${repo}`);
    case "waking": return out("spinner", "muted", `Issues · ${repo} is waking now`);
    case "asleep": return out("moon", "dim", `Issues · ${repo} is asleep since ${clock(sync?.stateSince)} · wakes when you use Herdr`);
    case "paused": {
      const until = sync?.pausedUntil ?? sync?.account?.resetAt;
      const left = sync?.account?.remaining;
      return out("dot", "working", `Issues · hubs paused${until ? ` until ${clock(until)}` : ""}${left != null ? ` · ${left.toLocaleString("en-US")} points left this hour` : ""}`);
    }
    case "error": return out("dot", "blocked", `Issues · ${errorInfo(error?.cause, { repo, login, message: error?.message }).tip}`);
    case "new": return out("dot", "accent", `Issues · ${repo} isn't synced yet · click to choose`);
    case "off": case "never": return { mark: null, tone: null, dim: true, tooltip: `Issues · hgs sync is off for ${repo}`, plus };
    case "notRepo": return { mark: null, tone: null, dim: true, tooltip: "Issues · this Space isn't a GitHub repo", plus };
    case "otherMachine": return { mark: null, tone: null, dim: true, tooltip: `Issues · this Space runs on ${machine}`, plus };
    default: return { mark: null, tone: null, dim: false, tooltip: null, plus };
  }
}
