import { describe, expect, test } from "bun:test";
import { tableView, tableKey, boardViewOf, nextBoardView, toggleFold } from "../../mod/lib/table.js";
import { DEFAULT_LAYOUT, parseLayout } from "../../mod/lib/columns.js";
import { sandboxIssues, SANDBOX_META } from "./sandbox.js";

const ISSUES = sandboxIssues();
const view = (o = {}) => tableView(ISSUES, SANDBOX_META, { width: 1200, folds: {}, filters: {}, selected: null, ...o });
const row = (v, key) => v.rows.find((r) => r.key === key);
const keys = (v) => v.rows.map((r) => r.key);

test("the epic is a top-level row with its number and an open chevron; its stories sit under it, unnumbered", () => {
  const v = view();
  expect(row(v, "1")).toMatchObject({ depth: 0, number: 1, chevron: "open" });
  for (const k of ["2", "3", "4", "5"]) expect(row(v, k)).toMatchObject({ depth: 1, number: null });
  const at = keys(v).indexOf("1");
  expect(keys(v).slice(at + 1, at + 5).sort()).toEqual(["2", "3", "4", "5"]);
});

test("deeper parents start folded; unfolding #2 shows #6–#8 under it (#9 is in Archive), folding hides them again", () => {
  expect(row(view(), "2").chevron).toBe("closed");
  expect(keys(view())).not.toContain("6");
  const open = view({ folds: { 2: "open" } });
  expect(row(open, "2").chevron).toBe("open");
  for (const k of ["6", "7", "8"]) expect(row(open, k)).toMatchObject({ depth: 2 });
  expect(keys(open)).not.toContain("9"); // Done before today: Archive (folded), not the tree
  expect(row(open, "2").progress).toMatchObject({ done: 1, total: 4 }); // the totals still count it
  const shut = view({ folds: { 2: "closed" } });
  for (const k of ["6", "7", "8", "9"]) expect(keys(shut)).not.toContain(k);
  const epicShut = view({ folds: { 1: "closed" } });
  expect(keys(epicShut)).not.toContain("2");
});

test("toggleFold flips a row from its default", () => {
  expect(toggleFold({}, row(view(), "2"))).toEqual({ 2: "open" });
  expect(toggleFold({}, row(view(), "1"))).toEqual({ 1: "closed" });
  expect(toggleFold({ 2: "open" }, row(view({ folds: { 2: "open" } }), "2"))).toEqual({ 2: "closed" });
});

test("a sub-issue whose parent is filtered out shows at depth 0", () => {
  const v = view({ filters: { q: "Story:" } });
  expect(keys(v)).not.toContain("1");
  for (const k of ["2", "3", "4", "5"]) expect(row(v, k)).toMatchObject({ depth: 0, number: Number(k) });
});

test("closed issues keep their kind: completed or not planned (duplicates too)", () => {
  const v = view({ archiveFolded: false });
  expect(row(v, "24").state).toBe("completed");
  expect(row(v, "26").state).toBe("not_planned");
  expect(row(v, "25").state).toBe("not_planned");
  expect(row(v, "23").state).toBe("open");
});

test("#11 is blocked: its blocker #10 is open", () => {
  const v = view({ folds: { 3: "open" } });
  expect(row(v, "11").blocked).toBe(true);
  expect(row(v, "10").blocked).toBe(false);
});

test("#2's progress is its sub-issues done over total, segmented, with pct rounded", () => {
  expect(row(view(), "2").progress).toEqual({ done: 1, total: 4, pct: 25, segmented: true });
  expect(row(view(), "23").progress).toBeNull();
});

test("cells: status with its board color, assignees; no PR, sync or pending-id cell", () => {
  const r = row(view(), "1");
  expect(r.status).toEqual({ name: "In progress", color: "YELLOW" });
  expect(r.assignees).toEqual({ first: { login: "Tiago-0liveira", initials: "TI" }, more: 0 });
  for (const k of ["prs", "prUrl", "sync", "pendingId", "extra"]) expect(Object.keys(r)).not.toContain(k);
  expect(row(view(), "23").assignees.first === null || row(view(), "23").assignees.first.login).toBeTruthy();
});

test("the column set follows the table's own width", () => {
  const ids = (w) => view({ width: w }).columns.map((c) => c.id);
  expect(ids(1004)).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress"]);
  expect(ids(930)).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress"]);
  expect(view({ width: 930 }).columns.find((c) => c.id === "local")).toMatchObject({ width: 104, mode: "compact" });
  const c790 = view({ width: 790 }).columns;
  expect(c790.find((c) => c.id === "progress")).toMatchObject({ width: 96, mode: "compact" });
  expect(c790.map((c) => c.id)).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress"]);
  const c670 = view({ width: 670 }).columns;
  expect(c670.map((c) => c.id)).toEqual(["title", "local", "assignees", "status", "agent", "progress"]);
  expect(c670.find((c) => c.id === "assignees")).toMatchObject({ width: 48, mode: "avatar", label: "Who" });
  expect(view({ width: 1004 }).columns.find((c) => c.id === "assignees")).toMatchObject({ width: 48, mode: "avatar", label: "Who" });
  expect(view().columns.find((c) => c.id === "title")).toMatchObject({ width: 536, resizable: true });
  expect(view().columns.find((c) => c.id === "progress")).toMatchObject({ width: 156, mode: "full" });
});

test("a parent loop in the data can't hang the table: each issue shows once", () => {
  const a = { ...ISSUES[22], id: "A", nodeId: "NA", number: 100, links: [{ kind: "parent", from: "NA", to: "NB" }, { kind: "parent", from: "NB", to: "NA" }] };
  const b = { ...ISSUES[22], id: "B", nodeId: "NB", number: 101, links: a.links };
  const v = tableView([a, b], SANDBOX_META, { width: 1200, folds: { A: "open", B: "open" }, filters: {}, selected: null });
  expect(v.rows.filter((r) => r.kind === "issue").map((r) => r.key).sort()).toEqual(["A", "B"]);
});

import { commandAction } from "../../mod/lib/nav.js";
test("herdr-gh-sync.view:table|board switches the Board tab's view", () => {
  expect(commandAction("view:table", "board")).toEqual({ kind: "boardView", view: "table" });
  expect(commandAction("view:board", "board")).toEqual({ kind: "boardView", view: "board" });
  expect(commandAction("view:x", "board")).toBeNull();
  expect(commandAction("view:table", "main")).toBeNull();
});

test("the default view is table, and ⇧T toggles it", () => {
  expect(boardViewOf(undefined)).toBe("table");
  expect(boardViewOf("board")).toBe("board");
  expect(boardViewOf("junk")).toBe("table");
  expect(nextBoardView("table")).toBe("board");
  expect(nextBoardView("board")).toBe("table");
});

test("keys: ↑↓ move, → unfolds, ← folds, ← on a child selects its parent", () => {
  const v = view({ folds: { 2: "open" } });
  expect(tableKey(v.rows, "2", "left")).toEqual({ fold: "2" });
  expect(tableKey(view().rows, "2", "right")).toEqual({ unfold: "2" });
  expect(tableKey(v.rows, "6", "left")).toEqual({ select: "2" });
  expect(tableKey(v.rows, "2", "down")).toEqual({ select: "8" }); // #8 (Ready) is #2's first child in board order
  expect(tableKey(v.rows, null, "down")).toEqual({ select: v.rows[0].key });
  expect(tableKey(v.rows, v.rows[0].key, "up")).toEqual({ select: v.rows[0].key });
  expect(tableKey(v.rows, "23", "right")).toBeNull();
});

import { parseSort } from "../../mod/lib/sort.js";
import { tableColumns } from "../../mod/lib/table.js";

test("tableView sorts within status and per level", () => {
  const upd = { 2: "2026-11-19T10:00:00Z", 3: "2026-11-19T09:00:00Z", 4: null, 5: "2026-11-19T11:00:00Z" }; // 4 Backlog; 3, 5 Ready; 2 In progress
  const issues = ISSUES.map((i) => (upd[i.id] !== undefined ? { ...i, updatedAt: upd[i.id] } : i));
  const now = Date.parse("2026-11-19T12:00:00Z");
  const v = tableView(issues, SANDBOX_META, { width: 1200, folds: {}, filters: {}, selected: null, sort: parseSort("updated:desc"), now });
  const at = keys(v).indexOf("1");
  expect(keys(view()).slice(at + 1, at + 5)).toEqual(["4", "3", "5", "2"]); // board order: Status, then insertion
  expect(keys(v).slice(at + 1, at + 5)).toEqual(["4", "5", "3", "2"]); // Status first, then the newer update first inside Ready
  for (const k of ["4", "5", "3", "2"]) expect(row(v, k).depth).toBe(1);
  expect(row(v, "1")).toMatchObject({ depth: 0, number: 1 });
  expect(row(v, "5").sortValue).toEqual({ text: "1h", missing: false });
  expect(row(v, "4").sortValue).toEqual({ text: "—", missing: true });
  // the Status group order of the roots is unchanged
  const plain = view();
  const statusOf = (vv) => vv.rows.filter((r) => r.depth === 0).map((r) => r.status.name);
  expect(statusOf(v)).toEqual(statusOf(plain));
  // Done roots keep board order: the older update first, then the newer
  const today = new Date().toISOString();
  const a = { ...ISSUES[22], id: "DA", nodeId: "NDA", number: 100, links: [], updatedAt: "2026-11-19T08:00:00Z", statusChangedAt: today, fields: { ...ISSUES[22].fields, Status: "Done" } };
  const b = { ...ISSUES[22], id: "DB", nodeId: "NDB", number: 101, links: [], updatedAt: "2026-11-19T11:00:00Z", statusChangedAt: today, fields: { ...ISSUES[22].fields, Status: "Done" } };
  const d = tableView([a, b], SANDBOX_META, { width: 1200, folds: {}, filters: {}, selected: null, sort: parseSort("updated:desc") });
  expect(keys(d)).toEqual(["DA", "DB", "§Archive"]);
});

test("sort column", () => {
  const cols = (T, s) => tableColumns(T, parseSort(s)).map((c) => c.id);
  expect(cols(1200, "updated:desc")).toEqual(["num", "title", "sort", "local", "assignees", "status", "agent", "progress"]);
  expect(cols(1000, "updated:desc")).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress"]);
  expect(cols(1200, "title:asc")).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress"]);
  expect(tableColumns(1200, parseSort("title:desc")).find((c) => c.id === "title").sorted).toBe("desc");
  expect(cols(1200, "board")).not.toContain("sort");
});

test("a parent's Done and open children sort the same whatever the link order", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const { parseSort } = await import("../../mod/lib/sort.js");
  const link = (to) => ({ kind: "parent", from: "I_10", to: `I_${to}` });
  const kid = (n, Status, title) => hubIssue(n, { fields: { Status, title }, links: [link(n)], statusChangedAt: new Date().toISOString() });
  const C = kid(11, "Done", "c"), A = kid(12, "Done", "a"), B = kid(13, "Ready", "b");
  const order = (kids) => {
    const parent = hubIssue(10, { links: kids.map((k) => link(k.number)) });
    const v = tableView([parent, ...kids], META, { width: 1200, folds: {}, filters: {}, selected: null, sort: parseSort("title:asc") });
    return v.rows.filter((r) => r.depth === 1).map((r) => r.key);
  };
  expect(order([C, A, B])).toEqual(["13", "11", "12"]);
  expect(order([C, B, A])).toEqual(["13", "11", "12"]);
});

test("status order flips in the table only; Archive stays last", () => {
  const v = view({ layout: parseLayout({ ...DEFAULT_LAYOUT, statusDir: "desc" }) });
  const st = v.rows.filter((r) => r.depth === 0 && r.kind === "issue").map((r) => r.status.name);
  expect(st[0]).toBe("In progress");
  expect(st.at(-1)).toBe("Backlog");
  expect(v.rows.at(-1)).toMatchObject({ kind: "archive", key: "§Archive" });
  expect(v.columns.find((c) => c.id === "status").sorted).toBe("desc");
  expect(view().rows.filter((r) => r.depth === 0)[0].status.name).toBe("Backlog");
  expect(view().groups.map((g) => g.key)).toEqual(["Needs you", "Backlog", "Ready", "In progress", "In review", "Done", "Archive"]); // the groups never flip
});

test("the table takes its columns and content width from the layout", () => {
  const v = view({ width: 900, layout: parseLayout({ ...DEFAULT_LAYOUT, widths: { progress: 260, assignees: 220 } }) });
  // At 900 Local is compact (104), Assignees avatar-only (48, its saved width waits), Agent compact (88).
  expect(v.contentWidth).toBe(40 + 280 + 104 + 48 + 132 + 88 + 260);
  expect(v.columns.map((c) => c.id)).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress"]);
  const w = view({ width: 1400, layout: parseLayout({ ...DEFAULT_LAYOUT, widths: { progress: 260, assignees: 220 } }) });
  expect(w.columns.find((c) => c.id === "assignees").width).toBe(220);
});

test("sorting by progress uses the table's own sub-issue counts", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const link = (p, to) => ({ kind: "parent", from: `I_${p}`, to: `I_${to}` });
  const kid = (n, p, Status) => hubIssue(n, { fields: { Status }, links: [link(p, n)], statusChangedAt: new Date().toISOString() });
  const P = (n, kids) => hubIssue(n, { links: kids.map((k) => link(n, k)) });
  const all = [P(10, [11, 12]), kid(11, 10, "Done"), kid(12, 10, "Ready"), P(20, [21]), kid(21, 20, "Done"), hubIssue(30)];
  const roots = (s) => tableView(all, META, { width: 1200, sort: parseSort(s) }).rows.filter((r) => r.depth === 0).map((r) => r.key);
  expect(roots("progress:desc")).toEqual(["20", "10", "30"]);
  expect(roots("progress:asc")).toEqual(["10", "20", "30"]);
});

import { hubIssue } from "./fixtures.js";
test("tableView rows carry agent and startable", () => {
  const p = { step: "implement", label: "Implement", index: 6, total: 11, round: 1 };
  const issues = [
    hubIssue(24, { fields: { title: "A", Status: "In progress" }, claim: { worker: "tiago/lead-24", owner: "tiago" }, progress: p }),
    hubIssue(25, { fields: { title: "B", Status: "Ready" } }),
  ];
  const v = tableView(issues, SANDBOX_META, { width: 1200, runOf: (i) => (i.id === "24" ? { text: "6/11 Implement" } : null) });
  expect(v.rows.find((r) => r.key === "24")).toMatchObject({ agent: { text: "6/11 Implement" }, startable: false });
  expect(v.rows.find((r) => r.key === "25")).toMatchObject({ agent: null, startable: true });
  expect(tableView(issues, SANDBOX_META, { width: 1200 }).rows[0].agent).toBeNull();
});

test("groups by column: Needs you rows pinned first, flat; then the Status groups; Archive last", () => {
  const flagged = ISSUES.map((i) => (i.id === "2" ? { ...i, needsYou: { at: "2026-11-19T10:00:00Z", by: "mbp", host: null, terminal: null } } : i));
  const v = tableView(flagged, SANDBOX_META, { width: 1200, blocked: new Set(["29"]), askOf: (i) => ({ pill: i.id === "2" ? "Question · 4m" : "Permission" }) });
  expect(v.groups.map((g) => g.key)).toEqual(["Needs you", "Backlog", "Ready", "In progress", "In review", "Done", "Archive"]);
  expect(v.groups.find((g) => g.key === "Needs you").count).toBe(2);
  expect(v.groups.find((g) => g.key === "Archive").count).toBe(5);
  expect(keys(v).slice(0, 2)).toEqual(["2", "29"]); // the column's order: the longest waiting first, then blocked ones
  expect(v.rows[0]).toMatchObject({ group: "Needs you", pinned: true, depth: 0, chevron: null, number: 2, ask: { pill: "Question · 4m" } });
  expect(v.rows[0].progress.total).toBe(4); // its Sub-issues cell keeps the totals
  expect(v.rows[1]).toMatchObject({ pinned: true, lastPinned: true });
  expect(keys(v).filter((k) => k === "2")).toHaveLength(1); // not also under #1
  const order = v.groups.map((g) => g.key);
  const at = v.rows.filter((r) => r.depth === 0).map((r) => order.indexOf(r.group));
  expect(at).toEqual([...at].sort((a, b) => a - b));
});

test("pinned rows stay first under any sort", () => {
  const v = view({ blocked: new Set(["32"]), sort: parseSort("title:asc") });
  expect(v.rows[0]).toMatchObject({ key: "32", pinned: true });
});

test("Archive is the last row, folded by default; unfolded it lists its rows flat, 10 at a time", () => {
  const v = view();
  expect(v.rows.at(-1)).toEqual({ kind: "archive", key: "§Archive", group: "Archive", count: 5, chevron: "closed", parentKey: null });
  for (const k of ["9", "18", "24", "25", "26"]) expect(keys(v)).not.toContain(k);
  const open = view({ archiveFolded: false });
  const at = keys(open).indexOf("§Archive");
  expect(open.rows[at].chevron).toBe("open");
  expect(keys(open).slice(at + 1).sort()).toEqual(["18", "24", "25", "26", "9"]);
  for (const r of open.rows.slice(at + 1)) expect(r).toMatchObject({ group: "Archive", depth: 0, chevron: null, archived: true });
  const many = Array.from({ length: 13 }, (_, k) => hubIssue(k + 1, { fields: { Status: "Done" } }));
  const m = tableView(many, SANDBOX_META, { width: 1200, archiveFolded: false });
  expect(m.rows.filter((r) => r.archived)).toHaveLength(10);
  expect(m.archiveMore).toBe("Show 3 more");
  expect(tableView(many, SANDBOX_META, { width: 1200, archiveFolded: false, archiveShown: 20 }).archiveMore).toBeNull();
});

test("Done rows say when they were done; archived rows the date", () => {
  const at = new Date(2026, 10, 27, 11, 40).toISOString();
  const now = new Date(2026, 10, 27, 12, 0).getTime();
  const old = new Date(2026, 10, 26, 9, 0).toISOString();
  const v = tableView([hubIssue(1, { fields: { Status: "Done" }, statusChangedAt: at }), hubIssue(2, { fields: { Status: "Done" }, statusChangedAt: old })], SANDBOX_META, { width: 1200, now, archiveFolded: false });
  expect(row(v, "1")).toMatchObject({ group: "Done", doneText: "done today 11:40" });
  expect(row(v, "2")).toMatchObject({ group: "Archive", doneText: "done 26 Nov" });
});

test("a sub-issue whose parent isn't held shows at the top level and says whose sub-issue it is", () => {
  const kid = hubIssue(5, { links: [{ kind: "parent", from: "I_3", to: "I_5", fromNumber: 3, toNumber: 5 }] });
  const v = tableView([kid], SANDBOX_META, { width: 1200 });
  expect(row(v, "5")).toMatchObject({ depth: 0, number: 5, subOf: "#3" });
  expect(row(view(), "1").subOf).toBeNull();
  const inNeeds = ISSUES.map((i) => (i.id === "1" ? { ...i, needsYou: { at: "2026-11-19T10:00:00Z", by: "mbp", host: null, terminal: null } } : i));
  expect(row(tableView(inNeeds, SANDBOX_META, { width: 1200 }), "2")).toMatchObject({ depth: 0, subOf: "#1" }); // its parent sits in Needs you
});

test("Labels is a default column from 1240, with up to two pills then +n", () => {
  const ids = (w) => view({ width: w }).columns.map((c) => c.id);
  expect(ids(1300)).toContain("labels");
  expect(view({ width: 1300 }).columns.find((c) => c.id === "labels")).toMatchObject({ label: "Labels", width: 200 });
  expect(ids(1239)).not.toContain("labels");
  const r = row(tableView([hubIssue(1, { fields: { labels: ["bug", "ui", "docs"] } })], SANDBOX_META, { width: 1300 }), "1");
  expect(r.labels).toEqual({ items: ["bug", "ui"], more: 1 });
});

test("rows name the claim's worker only; a stale Worker field is ignored", () => {
  const r = row(tableView([hubIssue(1, { fields: { Worker: "stale" } })], SANDBOX_META, { width: 1200 }), "1");
  expect(r.worker).toBeNull();
});

test("rows carry local and agents, and no PR cell", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const a = hubIssue(10);
  const b = hubIssue(11);
  const loc = { kind: "dirty", files: 3, ahead: 1 };
  const agents = [{ key: "lead:t1", name: "lead-10", status: "blocked" }];
  const v = tableView([a, b], META, { width: 1400, localOf: (i) => (i.id === "10" ? loc : null), agentsOf: (i) => (i.id === "10" ? agents : []) });
  const r = v.rows.find((x) => x.key === "10");
  expect(r.local).toBe(loc);
  expect(r.agents).toBe(agents);
  expect(Object.keys(r)).not.toContain("prs");
  const s = v.rows.find((x) => x.key === "11");
  expect(s).toMatchObject({ local: null, agents: [] });
  const plain = tableView([a], META, { width: 1400 }).rows[0];
  expect(plain).toMatchObject({ local: null, agents: [] });
});

test("orders by local through the table", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const { parseSort } = await import("../../mod/lib/sort.js");
  const list = [hubIssue(1), hubIssue(2), hubIssue(3)];
  const loc = { 1: { files: 0, ahead: 1 }, 2: { files: 5, ahead: 0 }, 3: null };
  const v = tableView(list, META, { width: 1400, sort: parseSort("local:desc"), localOf: (i) => loc[i.id] });
  expect(v.rows.map((r) => r.key)).toEqual(["2", "1", "3", "§Archive"]);
});

test("the compact Agent cell's bar fits its 88 px with the count", async () => {
  const { agentBarWidth, AGENT_COUNT_W } = await import("../../mod/lib/table.js");
  const w = agentBarWidth({ width: 88, mode: "compact" }, false);
  expect(20 + AGENT_COUNT_W + 6 + w).toBeLessThanOrEqual(88); // cell px10 × 2, the count, the gap, the bar
  expect(w).toBeGreaterThanOrEqual(12);
  expect(agentBarWidth({ width: 240, mode: "full" }, true)).toBe(48);
  expect(agentBarWidth({ width: 240, mode: "full" }, false)).toBe(66);
});

test("hover: a leave counts only for the hot row", async () => {
  const { hotAfter } = await import("../../mod/lib/table.js");
  expect(hotAfter(null, "1", true)).toBe("1");
  expect(hotAfter("1", "2", true)).toBe("2"); // the next row's enter
  expect(hotAfter("2", "1", false)).toBe("2"); // then the old row's leave: ignored
  expect(hotAfter("2", "2", false)).toBeNull();
});

test("Needs you ignores the filters and the search; an Agent gone row sorts last", () => {
  const flag = { at: "2026-11-19T10:00:00Z", by: "mbp", host: null, terminal: null };
  const flagged = ISSUES.map((i) => (i.id === "2" || i.id === "3" ? { ...i, needsYou: { ...flag, at: i.id === "2" ? "2026-11-19T10:00:00Z" : "2026-11-19T11:00:00Z" } } : i));
  const v = tableView(flagged, SANDBOX_META, { width: 1200, filters: { q: "zzz-nothing" }, goneOf: (i) => i.id === "2" });
  expect(v.groups.find((g) => g.key === "Needs you").count).toBe(2);
  expect(v.rows.filter((r) => r.pinned).map((r) => r.key)).toEqual(["3", "2"]);
  expect(v.rows.filter((r) => r.kind === "issue" && !r.pinned)).toHaveLength(0);
});

test("the table takes the hub's project: no Project groups Open, Done, Archive", () => {
  const tv = tableView(sandboxIssues(), SANDBOX_META, { width: 1200, project: "none" });
  expect(tv.rows.some((r) => r.group === "Open" || r.kind === "issue")).toBe(true);
  const groups = new Set(tv.rows.map((r) => r.group).filter(Boolean));
  for (const g of groups) expect(["Needs you", "Open", "Done", "Archive"]).toContain(g);
});

// Unfolding a parent shows every sub-issue it has, like the issue view: the ones off the board as dim rows that say why.
describe("sub-issues off the board", () => {
  const mk = async () => (await import("./fixtures.js")).hubIssue;
  const sub = (p, n) => ({ kind: "parent", from: `I_${p}`, to: `I_${n}`, fromNumber: p, toNumber: n });
  const now = new Date(2026, 10, 30, 12, 0).getTime();
  const tv = (issues, o = {}) => tableView(issues, SANDBOX_META, { width: 1200, now, ...o });

  test("#4's sub-issues #14 #15 #16 left the scope (not held): #n rows under it that open on github.com", async () => {
    const hubIssue = await mk();
    const p = hubIssue(4, { fields: { Status: "Ready" }, links: [sub(4, 14), sub(4, 15), sub(4, 16)] });
    const v = tv([p]);
    expect(row(v, "4").chevron).toBe("open");
    const at = keys(v).indexOf("4");
    const kids = v.rows.slice(at + 1, at + 4);
    expect(kids.map((r) => r.idText)).toEqual(["#14", "#15", "#16"]);
    for (const r of kids) {
      expect(r).toMatchObject({ kind: "ref", id: null, depth: 1, parentKey: "4", chevron: null, why: "not assigned to you" });
      expect(r.key.startsWith("§")).toBe(true);
    }
    expect(kids[0].url).toBe(`https://github.com/${SANDBOX_META.repo}/issues/14`);
    expect(keys(tv([p], { folds: { 4: "closed" } }))).not.toContain(kids[0].key);
  });

  test("#2: #9 closed 19 Nov sits in Archive and under #2 as a dim done row; #8 left the scope", async () => {
    const hubIssue = await mk();
    const p = hubIssue(2, { fields: { Status: "In progress" }, links: [sub(2, 8), sub(2, 9)] });
    const nine = hubIssue(9, { fields: { Status: "Done", state: "CLOSED", stateReason: "COMPLETED" }, closedAt: new Date(2026, 10, 19, 10).toISOString(), statusChangedAt: new Date(2026, 10, 19, 10).toISOString(), links: [sub(2, 9)] });
    const v = tv([p, nine]);
    const at = keys(v).indexOf("2");
    const [a, b] = v.rows.slice(at + 1, at + 3);
    expect(a).toMatchObject({ kind: "issue", id: "9", idText: "#9", depth: 1, parentKey: "2", chevron: null, archived: true, doneText: "done 19 Nov", why: null, state: "completed" });
    expect(a.key).not.toBe("9");
    expect(b).toMatchObject({ kind: "ref", idText: "#8", why: "not assigned to you" });
    expect(row(v, "2").progress).toMatchObject({ done: 1, total: 1 });
    const open = tv([p, nine], { archiveFolded: false });
    expect(row(open, "9")).toMatchObject({ group: "Archive", depth: 0, archived: true }); // still in Archive too
    expect(new Set(keys(open)).size).toBe(keys(open).length);
  });

  test("a sub-issue the filters hide shows under its parent, dim, tagged filtered; one in Needs you says so", async () => {
    const hubIssue = await mk();
    const p = hubIssue(1, { fields: { Status: "Ready", title: "Parent alpha" }, links: [sub(1, 2), sub(1, 3)] });
    const k2 = hubIssue(2, { fields: { Status: "Ready", title: "Kid beta" }, links: [sub(1, 2)] });
    const k3 = hubIssue(3, { fields: { Status: "Ready", title: "Kid alpha" }, links: [sub(1, 3)], needsYou: { at: "2026-11-19T10:00:00Z", by: "mbp", host: null, terminal: null } });
    const v = tv([p, k2, k3], { filters: { q: "alpha" } });
    const under = v.rows.filter((r) => r.parentKey === "1");
    expect(under.map((r) => [r.id, r.why])).toEqual([["2", "filtered"], ["3", "in Needs you"]]);
    expect(row(v, "3")).toMatchObject({ pinned: true }); // the pinned row keeps its key
    expect(new Set(keys(v)).size).toBe(keys(v).length);
    expect(under.every((r) => r.number === null && r.chevron === null)).toBe(true);
  });

  test("no chevron without sub-issues; a link with no number is skipped", async () => {
    const hubIssue = await mk();
    const p = hubIssue(1, { links: [{ kind: "parent", from: "I_1", to: "I_99" }] });
    expect(row(tv([p]), "1").chevron).toBeNull();
    expect(row(tv([hubIssue(1)]), "1").chevron).toBeNull();
  });

  test("keys walk the new rows: ↓ onto them, ← back to the parent; a row found by its issue id or the cursor key", async () => {
    const hubIssue = await mk();
    const p = hubIssue(2, { fields: { Status: "In progress" }, links: [sub(2, 8), sub(2, 9)] });
    const nine = hubIssue(9, { fields: { Status: "Done", state: "CLOSED" }, closedAt: "2026-11-19T10:00:00Z", statusChangedAt: "2026-11-19T10:00:00Z", links: [sub(2, 9)] });
    const v = tv([p, nine], { archiveFolded: false });
    const ghost = v.rows.find((r) => r.parentKey === "2" && r.id === "9");
    const ref = v.rows.find((r) => r.kind === "ref");
    expect(tableKey(v.rows, "2", "down")).toEqual({ select: ghost.key });
    expect(tableKey(v.rows, "9", "left", ghost.key)).toEqual({ select: "2" }); // selection is the issue id; the cursor says which row
    expect(tableKey(v.rows, "9", "down", ghost.key)).toEqual({ select: ref.key });
    expect(tableKey(v.rows, ref.key, "left")).toEqual({ select: "2" });
    expect(tableKey(v.rows, "2", "left")).toEqual({ fold: "2" });
  });
});
