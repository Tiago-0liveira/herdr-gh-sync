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
  assignable: ["tiago", "alex"], labels: ["bug", "chore"], labelColors: { bug: "d73a4a", chore: "ededed" }, milestones: ["v0.1"],
};
export const SAMPLE_SYNC = { repo: "o/hgs-sandbox", project: "hgs-sandbox", lastCycle: { startedAt: at(40), finishedAt: at(41), durationMs: 900, points: 3, pulled: 1, pushed: 1 }, nextCycleAt: at(46), running: false, queueLength: 3, errors: [{ issue: "12", field: "assignees", message: "no access" }], budget: { remaining: 4812, limit: 5000, resetAt: at(60) }, paused: null,
  cycleIntervalS: 300, recent: [3, 3, 8, 3, 3, 4, 3].map((points, i) => ({ at: at(41 - 5 * i), durationMs: 900, points, pushed: 0, pulled: 0 })) };
export const SAMPLE_ISSUES = [
  issue(108, "Fix the slug parser for unicode titles 🚀", "In progress", { fields: { Priority: "P0", Size: "M", labels: ["bug"], Worker: "mbp/claude-1", assignees: ["tiago"] }, claim: { worker: "mbp/claude-1", owner: "tiago", since: at(10), host: "sample", terminal: "t1" }, sync: sync("pending", { pendingFields: ["title"] }),
    comments: [{ id: 1, ghId: 5, author: "alex", hubUser: null, viaHub: false, state: "posted", deleted: false, body: "Looks good", createdAt: at(5), updatedAt: at(5) }], prs: [{ id: "PR_57", number: 57, url: "", title: "Slug fix", state: "OPEN", draft: false, review: "CHANGES_REQUESTED", reviewsOnHead: 1, deciders: ["alex"], decidedOnHead: true,
      headOid: "879ea7d", headAt: at(30), checks: { passed: 3, failed: 2, running: 0, total: 5 }, failedChecks: ["lint", "test (bun)"], branch: "108-slug-parser" }] }),
  issue(12, "Assignee push fails", "Ready", { fields: { Priority: "P1" }, sync: sync("error", { errors: [{ field: "assignees", message: "no access", attempts: 3, firstFailedAt: at(20), nextTryAt: at(46), permanent: false }] }) }),
  issue(13, "Status conflict", "In review", { fields: { body: "# Grapheme-safe truncate\n\nReported by @alex in #12; see the [docs](https://example.com).\n\n## Steps\n1. Call `truncate`\n2. Cut at 2\n\n**No** lone surrogates, *ever*. ~~Code units~~ graphemes.\n\n```ts\nconst seg = new Intl.Segmenter();\n```\n\n> Same bug class as #9.\n\n- [x] Failing test\n- [ ] Fix\n  - nested\n\n---\n\n| Input | Cut |\n|---|--:|\n| ok | 2 |\n\n![screenshot](https://example.com/a.png)\n\n<details>\n<summary>More</summary>\n\nhidden\n</details>" }, sync: sync("conflict", { conflicts: [{ field: "Status", ghValue: "In review", detectedAt: at(38), commentId: 1 }] }) }),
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
    { at: at(6), by: "alex", source: "hub", field: "Priority", from: "P1", to: "P0" },
    { at: at(7), by: "alex", source: "hub", field: "Size", from: null, to: "M" },
    { at: at(8), by: "alex", source: "hub", field: "assignees", from: [], to: ["tiago"] },
  ],
};

/** The git snapshot the check's gallery draws in the Local column: #108 dirty in its worktree, #12 clean and ahead. */
export const SAMPLE_LOCAL = { at: Date.UTC(2026, 10, 19, 12, 44), base: "origin/main", fetchedAt: Date.UTC(2026, 10, 19, 12, 42), fetchFailed: false, byIssue: {
  108: [{ name: "108-slug-parser", path: "/r/worktrees/108-slug-parser", committedAt: Date.UTC(2026, 10, 19, 12, 30), ahead: 1, behind: 0, tree: { files: 3, untracked: 1, modified: 2, added: 42, removed: 7 } }],
  12: [{ name: "12-assignee-push", path: "/r/worktrees/12-assignee-push", committedAt: Date.UTC(2026, 10, 19, 11, 0), ahead: 2, behind: 1, tree: { files: 0, untracked: 0, modified: 0, added: 0, removed: 0 } }],
} };
/** Four agents in #108 (needs you, working, idle, finished) for the gallery's cells, stack, sections and popup. */
const PROGRAM = { key: "claude", name: "Claude Code", icon: null, tint: true, tile: null, color: null, shell: false, agent: true };
export const SAMPLE_AGENTS = {
  "108": [
    { key: "lead:t1", name: "lead-108", role: "lead", program: PROGRAM, status: "blocked", pane: "p1", terminal: "t1", address: "t1", step: "9/11 Review", round: null },
    { key: "review:t2", name: "review-claude-108", role: "reviewer", program: PROGRAM, status: "working", pane: null, terminal: "t2", address: "t2", step: null, round: 1, ended: null },
    { key: "pane:t3", name: "fix-lint", role: null, program: PROGRAM, status: "idle", pane: "p3", terminal: "t3", address: "t3", step: null, round: null },
    { key: "review:t4", name: "review-codex-108", role: "reviewer", program: PROGRAM, status: "finished", pane: null, terminal: "t4", address: "t4", step: null, round: 1, ended: "Finished" },
  ],
};
