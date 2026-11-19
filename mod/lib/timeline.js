// The issue timeline (pane-design.md §8 "Issue view layout and timeline"): comments and the hub's
// history events (GET /issues/:id's `timeline`) by time, in GitHub's words; runs of 3+ fold.
import { ago, fieldLabel } from "./format.js";

const RUN_MS = 10 * 60_000;
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const show = (v) => (Array.isArray(v) ? v.join(", ") : String(v));
const joinAnd = (parts) => parts.join(" and ");
const REASON = { COMPLETED: "completed", NOT_PLANNED: "not planned", DUPLICATE: "duplicate" };
const SKIP = new Set(["body", "stateReason", "Created by", "links", "gone"]);

/** One event in words: { actor, text, glyph }, or null for changes GitHub's timeline doesn't show. o: { reason } */
export function eventText(e, o = {}) {
  if (SKIP.has(e.field)) return null;
  const actor = e.by ? `@${e.by}` : "on GitHub";
  const out = (text, glyph = "dot") => ({ actor, text, glyph });
  const from = e.from, to = e.to;
  switch (e.field) {
    case "state":
      if (to === "CLOSED") {
        const r = REASON[o.reason];
        return out(r ? `closed this as ${r}` : "closed this", o.reason === "NOT_PLANNED" || o.reason === "DUPLICATE" ? "circle-slash" : "circle-check");
      }
      return out("reopened this", "circle-dot");
    case "title": return out(`changed the title from ${from ?? ""} to ${to ?? ""}`, "square-pen");
    case "labels": case "assignees": {
      const a = list(from), b = list(to);
      const added = b.filter((x) => !a.includes(x)), removed = a.filter((x) => !b.includes(x));
      const who = (xs) => (e.field === "assignees" ? xs.map((x) => `@${x}`) : xs).join(", ");
      const [add, rem] = e.field === "assignees" ? ["assigned", "unassigned"] : ["added", "removed"];
      const parts = [...(added.length ? [`${add} ${who(added)}`] : []), ...(removed.length ? [`${rem} ${who(removed)}`] : [])];
      return parts.length ? out(joinAnd(parts), e.field === "labels" ? "tag" : "user") : null;
    }
    case "milestone":
      if (to == null) return out(`removed this from the ${from} milestone`, "milestone");
      return out(`added this to the ${to} milestone`, "milestone");
    default: {
      const name = fieldLabel(e.field);
      if (to == null || (Array.isArray(to) && !to.length)) return out(`cleared ${name}`);
      if (from == null || (Array.isArray(from) && !from.length)) return out(`set ${name} to ${show(to)}`);
      return out(`changed ${name} from ${show(from)} to ${show(to)}`);
    }
  }
}

/** Events in words, with a closing state's reason taken from the stateReason change at the same moment. */
function wordEvents(events) {
  const out = [];
  events.forEach((e, n) => {
    const reason = e.field === "state" ? events.find((x) => x.field === "stateReason" && x.at === e.at)?.to : undefined;
    const w = eventText(e, { reason });
    if (w) out.push({ ...w, at: e.at, by: e.by, key: `e${n}` });
  });
  return out;
}

/**
 * comments: HubComment-like ({ id, createdAt }); events: TimelineEvent[] (oldest first).
 * ctx: { now, expanded: Set of fold keys }. Returns items in time order:
 * { kind: "comment", id, at } · { kind: "event", key, actor, text, glyph, time } · { kind: "fold", key, actor, text, count, events, open }.
 */
export function timelineItems(comments, events, ctx = {}) {
  const { now = Date.now(), expanded = new Set() } = ctx;
  const evs = wordEvents(events ?? []).map((w) => ({ kind: "event", ...w, time: ago(w.at, now) }));
  const cms = (comments ?? []).map((c) => ({ kind: "comment", id: c.id, at: c.createdAt }));
  // Stable merge by time: an event and a comment at the same moment keep events first.
  const all = [...evs, ...cms].map((x, n) => ({ x, n, t: Date.parse(x.at) })).sort((a, b) => a.t - b.t || a.n - b.n).map((y) => y.x);
  const items = [];
  for (let i = 0; i < all.length;) {
    const first = all[i];
    let j = i + 1;
    if (first.kind === "event") {
      const t0 = Date.parse(first.at);
      while (j < all.length && all[j].kind === "event" && all[j].by === first.by && Date.parse(all[j].at) - t0 <= RUN_MS) j++;
    }
    const run = all.slice(i, j);
    if (run.length >= 3) {
      const key = `fold-${first.key}`, open = expanded.has(key);
      items.push({ kind: "fold", key, actor: first.actor, text: `made ${run.length} changes`, count: run.length, events: run, open, time: run[run.length - 1].time, at: first.at });
      if (open) items.push(...run);
    } else items.push(...run);
    i = j;
  }
  return items;
}
