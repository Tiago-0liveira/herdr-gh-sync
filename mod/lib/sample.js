// A small board for `herdr-app check` only: the check renders once with no hub, and this lets it
// materialize the board, issue and settings trees instead of only the loading state.
const at = (m) => new Date(Date.UTC(2026, 10, 19, 12, m)).toISOString();
// HubIssue v3: no sync state, PRs or Project item id; links carry the numbers so an end outside the scope renders as #n.
const issue = (n, title, Status, o = {}) => ({
  id: String(n), nodeId: `I_${n}`, number: n, version: 1,
  fields: { title, body: "Body with **markdown**.", state: "OPEN", labels: [], assignees: [], Status, ...o.fields },
  comments: o.comments ?? [], links: o.links ?? [], author: "tiago", createdAt: at(1), updatedAt: at(20), closedAt: null, statusChangedAt: o.statusChangedAt ?? at(25),
  claim: o.claim ?? null, progress: null, needsYou: o.needsYou ?? null,
});
export const SAMPLE_META = {
  me: { name: "tiago", role: "admin", owner: "tiago" }, repo: "o/hgs-sandbox", project: { title: "hgs-sandbox", number: 5, url: "https://github.com/users/o/projects/5" },
  fields: [
    { name: "Status", dataType: "SINGLE_SELECT", options: [{ name: "Backlog", color: "GREEN" }, { name: "Ready", color: "BLUE" }, { name: "In progress", color: "YELLOW" }, { name: "In review", color: "PURPLE" }, { name: "Done", color: "ORANGE" }] },
  ],
  assignable: ["tiago", "alex"], labels: ["bug", "chore"], labelColors: { bug: "d73a4a", chore: "ededed" },
};
export const SAMPLE_SYNC = { repo: "o/hgs-sandbox", project: "hgs-sandbox", lastCycle: { startedAt: at(40), finishedAt: at(41), durationMs: 900, points: 3, pulled: 1 }, nextCycleAt: at(46), running: false, budget: { remaining: 4812, limit: 5000, resetAt: at(60) }, paused: null,
  cycleIntervalS: 300, recent: [3, 3, 8, 3, 3, 4, 3].map((points, i) => ({ at: at(41 - 5 * i), durationMs: 900, points, pulled: 0 })) };
const parentOf = (p, kid) => ({ kind: "parent", from: `I_${p}`, to: `I_${kid}`, fromNumber: p, toNumber: kid });
export const SAMPLE_ISSUES = [
  issue(108, "Fix the slug parser for unicode titles 🚀", "In progress", { fields: { labels: ["bug"], assignees: ["tiago"] }, claim: { worker: "mbp/claude-1", owner: "tiago", since: at(10), host: "sample", terminal: "t1" },
    // A held sub-issue (#12), one outside the scope (#43), and a blocker outside the scope (#41): the issue view draws #43 and #41 as numbers.
    links: [parentOf(108, 12), parentOf(108, 43), { kind: "blocked_by", from: "I_108", to: "I_41", fromNumber: 108, toNumber: 41 }],
    comments: [
      { id: 1, ghId: 5, author: "alex", body: "Looks good", createdAt: at(5), updatedAt: at(5), deleted: false, local: false, kind: null, options: null },
      { id: 2, ghId: null, author: "tiago", body: "Checked on the Mac.", createdAt: at(6), updatedAt: at(6), deleted: false, local: true, kind: "note", options: null },
    ] }),
  issue(12, "Unassigned issues vanish from the board", "Ready", { links: [parentOf(108, 12), { kind: "blocked_by", from: "I_12", to: "I_13", fromNumber: 12, toNumber: 13 }] }),
  issue(13, "Grapheme-safe truncate", "In review", { fields: { body: "# Grapheme-safe truncate\n\nReported by @alex in #12; see the [docs](https://example.com).\n\n## Steps\n1. Call `truncate`\n2. Cut at 2\n\n**No** lone surrogates, *ever*. ~~Code units~~ graphemes.\n\n```ts\nconst seg = new Intl.Segmenter();\n```\n\n> Same bug class as #9.\n\n- [x] Failing test\n- [ ] Fix\n  - nested\n\n---\n\n| Input | Cut |\n|---|--:|\n| ok | 2 |\n\n![screenshot](https://example.com/a.png)\n\n<details>\n<summary>More</summary>\n\nhidden\n</details>" }, links: [{ kind: "blocked_by", from: "I_12", to: "I_13", fromNumber: 12, toNumber: 13 }] }),
  issue(3, "Document the read-only hub", "Backlog"),
  issue(1, "Done thing", "Done"), // entered Done on 19 Nov: Archive
  issue(2, "Done today", "Done", { statusChangedAt: new Date().toISOString() }),
  // Flagged by `hgs ask` with options: the compact Needs you card and row (its title has a "u" so the filtered shots keep it).
  issue(7, "Pick the url slug style", "In progress", { needsYou: { at: at(30), by: "mbp", host: "sample", terminal: "t7" },
    claim: { worker: "lead-7", owner: "tiago", since: at(10), host: "sample", terminal: "t7" },
    comments: [{ id: 9, ghId: null, author: "lead-7", body: "Which slug style should urls use?\nkebab is the default.", createdAt: at(30), updatedAt: at(30), deleted: false, local: true, kind: "question", options: ["kebab", "snake", "camel"] }] }),
  // Flagged, and the asker's terminal is gone: "Agent gone", last in Needs you, no pulse (its title keeps a "u" too).
  issue(9, "Pick a cutoff for old runs", "Ready", { needsYou: { at: at(20), by: "mbp", host: "sample", terminal: "t9" },
    comments: [{ id: 11, ghId: null, author: "lead-9", body: "Keep runs for 30 days?", createdAt: at(20), updatedAt: at(20), deleted: false, local: true, kind: "question", options: null }] }),
];
/** Herdr's live terminals for the check's gallery: #7's asker is here; #9's (t9) is gone. */
export const SAMPLE_TERMINALS = [{ address: "t7", name: "lead-7" }, { address: "t1", name: "lead-108" }];
// Enough rows that the check also builds the virtual list (over 60 rows).
for (let n = 200; n < 262; n++) SAMPLE_ISSUES.push(issue(n, `Backlog item ${n}`, "Backlog", n % 3 ? {} : { fields: { labels: ["chore"] } }));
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
