// A small board for `herdr-app check` only: the check renders once with no hub, and this lets it
// materialize the board, issue and settings trees instead of only the loading state.
const at = (m) => new Date(Date.UTC(2026, 10, 19, 12, m)).toISOString();
const sync = (state, o = {}) => ({ state, matchedAt: at(30), pendingFields: [], conflicts: [], errors: [], ...o });
const issue = (n, title, Status, o = {}) => ({
  id: String(n), nodeId: `I_${n}`, number: typeof n === "number" ? n : null, itemId: null, version: 1,
  fields: { title, body: "Body with **markdown**.", state: "OPEN", labels: [], assignees: [], milestone: null, Status, Priority: null, Size: null, Estimate: null, Iteration: null, Worker: null, "Created by": "tiago", ...o.fields },
  comments: o.comments ?? [], links: [], prs: o.prs ?? [], author: "tiago", createdAt: at(1), updatedAt: at(20), statusChangedAt: at(25),
  claim: o.claim ?? null, sync: o.sync ?? sync("synced"),
});
export const SAMPLE_META = {
  me: { name: "tiago", role: "admin", owner: "tiago" }, repo: "o/hgs-sandbox", project: { title: "hgs-sandbox", number: 5, url: "" },
  fields: [
    { name: "Status", dataType: "SINGLE_SELECT", options: [{ name: "Backlog", color: "GREEN" }, { name: "Ready", color: "BLUE" }, { name: "In progress", color: "YELLOW" }, { name: "In review", color: "PURPLE" }, { name: "Done", color: "ORANGE" }] },
    { name: "Priority", dataType: "SINGLE_SELECT", options: [{ name: "P0", color: "RED" }, { name: "P1", color: "ORANGE" }, { name: "P2", color: "GRAY" }] },
    { name: "Size", dataType: "SINGLE_SELECT", options: ["XS", "S", "M", "L", "XL"].map((name) => ({ name, color: "GRAY" })) },
  ],
  assignable: ["tiago", "jma"], labels: ["bug", "chore"], labelColors: { bug: "d73a4a", chore: "ededed" }, milestones: ["v0.1"],
};
export const SAMPLE_SYNC = { repo: "o/hgs-sandbox", project: "hgs-sandbox", lastCycle: { startedAt: at(40), finishedAt: at(41), durationMs: 900, points: 3, pulled: 1, pushed: 1 }, nextCycleAt: at(46), running: false, queueLength: 3, errors: [{ issue: "12", field: "assignees", message: "no access" }], budget: { remaining: 4812, limit: 5000, resetAt: at(60) }, paused: null,
  cycleIntervalS: 300, recent: [3, 3, 8, 3, 3, 4, 3].map((points, i) => ({ at: at(41 - 5 * i), durationMs: 900, points, pushed: 0, pulled: 0 })) };
export const SAMPLE_ISSUES = [
  issue(108, "Fix the slug parser for unicode titles 🚀", "In progress", { fields: { Priority: "P0", Size: "M", labels: ["bug"], Worker: "mbp/claude-1", assignees: ["tiago"] }, claim: { worker: "mbp/claude-1", owner: "tiago", since: at(10), host: "sample", terminal: "t1" }, sync: sync("pending", { pendingFields: ["title"] }),
    comments: [{ id: 1, ghId: 5, author: "jma", hubUser: null, viaHub: false, state: "posted", deleted: false, body: "Looks good", createdAt: at(5), updatedAt: at(5) }], prs: [{ number: 57, url: "", title: "Slug fix", state: "OPEN" }] }),
  issue(12, "Assignee push fails", "Ready", { fields: { Priority: "P1" }, sync: sync("error", { errors: [{ field: "assignees", message: "no access", attempts: 3, firstFailedAt: at(20), nextTryAt: at(46), permanent: false }] }) }),
  issue(13, "Status conflict", "In review", { fields: { body: "# Grapheme-safe truncate\n\nReported by @jma in #12; see the [docs](https://example.com).\n\n## Steps\n1. Call `truncate`\n2. Cut at 2\n\n**No** lone surrogates, *ever*. ~~Code units~~ graphemes.\n\n```ts\nconst seg = new Intl.Segmenter();\n```\n\n> Same bug class as #9.\n\n- [x] Failing test\n- [ ] Fix\n  - nested\n\n---\n\n| Input | Cut |\n|---|--:|\n| ok | 2 |\n\n![screenshot](https://example.com/a.png)\n\n<details>\n<summary>More</summary>\n\nhidden\n</details>" }, sync: sync("conflict", { conflicts: [{ field: "Status", ghValue: "In review", detectedAt: at(38), commentId: 1 }] }) }),
  issue("L-3", "Hub-born issue", "Backlog", { sync: sync("pending", { matchedAt: null, pendingFields: ["create"] }) }),
  issue(1, "Done thing", "Done"),
];
// Enough rows that the check also builds the virtual list (over 60 rows).
for (let n = 200; n < 262; n++) SAMPLE_ISSUES.push(issue(n, `Backlog item ${n}`, "Backlog", n % 3 ? {} : { fields: { Size: "S", labels: ["chore"] } }));
/** GET /issues/:id timelines for the check's gallery. */
export const SAMPLE_TIMELINE = {
  "108": [
    { at: at(2), by: "tiago", source: "hub", field: "Status", from: "Ready", to: "In progress" },
    { at: at(3), by: null, source: "github", field: "labels", from: [], to: ["bug"] },
    { at: at(6), by: "jma", source: "hub", field: "Priority", from: "P1", to: "P0" },
    { at: at(7), by: "jma", source: "hub", field: "Size", from: null, to: "M" },
    { at: at(8), by: "jma", source: "hub", field: "assignees", from: [], to: ["tiago"] },
  ],
};
