import { expect, test } from "bun:test";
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

test("deeper parents start folded; unfolding #2 shows #6–#9 under it, folding hides them again", () => {
  expect(row(view(), "2").chevron).toBe("closed");
  expect(keys(view())).not.toContain("6");
  const open = view({ folds: { 2: "open" } });
  expect(row(open, "2").chevron).toBe("open");
  for (const k of ["6", "7", "8", "9"]) expect(row(open, k)).toMatchObject({ depth: 2 });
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
  const v = view();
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

test("cells: status with its board color, assignees, no PRs", () => {
  const r = row(view(), "1");
  expect(r.status).toEqual({ name: "In progress", color: "YELLOW" });
  expect(r.assignees).toEqual({ first: { login: "Tiago-0liveira", initials: "TI" }, more: 0 });
  expect(r.prs).toBeNull();
  expect(row(view(), "23").assignees.first === null || row(view(), "23").assignees.first.login).toBeTruthy();
});

test("the column set follows the table's own width", () => {
  const ids = (w) => view({ width: w }).columns.map((c) => c.id);
  expect(ids(1004)).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(ids(930)).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(view({ width: 930 }).columns.find((c) => c.id === "local")).toMatchObject({ width: 104, mode: "compact" });
  const c790 = view({ width: 790 }).columns;
  expect(c790.find((c) => c.id === "progress")).toMatchObject({ width: 96, mode: "compact" });
  expect(c790.map((c) => c.id)).toEqual(["num", "title", "local", "assignees", "status", "agent", "progress", "add"]);
  const c670 = view({ width: 670 }).columns;
  expect(c670.map((c) => c.id)).toEqual(["title", "local", "assignees", "status", "agent", "progress", "add"]);
  expect(c670.find((c) => c.id === "assignees")).toMatchObject({ width: 48, mode: "avatar", label: "Who" });
  expect(view({ width: 1004 }).columns.find((c) => c.id === "assignees")).toMatchObject({ width: 48, mode: "avatar", label: "Who" });
  expect(view().columns.find((c) => c.id === "title")).toMatchObject({ width: 344, resizable: true });
  expect(view().columns.find((c) => c.id === "progress")).toMatchObject({ width: 156, mode: "full" });
});

test("sync is null for a Synced row and pending for a hub-born L-n row", () => {
  const born = { ...ISSUES[22], id: "L-3", number: null, nodeId: null, links: [], sync: { ...ISSUES[22].sync, state: "pending", matchedAt: null, pendingFields: ["title"] } };
  const v = tableView([...ISSUES, born], SANDBOX_META, { width: 1200, folds: {}, filters: {}, selected: null });
  expect(row(v, "23").sync).toBeNull();
  expect(row(v, "L-3")).toMatchObject({ sync: "pending", pendingId: true, idText: "L-3", number: null });
});

test("a parent loop in the data can't hang the table: each issue shows once", () => {
  const a = { ...ISSUES[22], id: "A", nodeId: "NA", number: 100, links: [{ kind: "parent", from: "NA", to: "NB" }, { kind: "parent", from: "NB", to: "NA" }] };
  const b = { ...ISSUES[22], id: "B", nodeId: "NB", number: 101, links: a.links };
  const v = tableView([a, b], SANDBOX_META, { width: 1200, folds: { A: "open", B: "open" }, filters: {}, selected: null });
  expect(v.rows.map((r) => r.key).sort()).toEqual(["A", "B"]);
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
  const pri = { 2: "P2", 3: "P1", 4: null, 5: "P0" }; // 4 Backlog; 3, 5 Ready; 2 In progress
  const issues = ISSUES.map((i) => (pri[i.id] !== undefined ? { ...i, fields: { ...i.fields, Priority: pri[i.id] } } : i));
  const v = tableView(issues, SANDBOX_META, { width: 1200, folds: {}, filters: {}, selected: null, sort: parseSort("priority:asc") });
  const at = keys(v).indexOf("1");
  expect(keys(view()).slice(at + 1, at + 5)).toEqual(["4", "3", "5", "2"]); // board order: Status, then insertion
  expect(keys(v).slice(at + 1, at + 5)).toEqual(["4", "5", "3", "2"]); // Status first, then P0 before P1 inside Ready
  for (const k of ["4", "5", "3", "2"]) expect(row(v, k).depth).toBe(1);
  expect(row(v, "1")).toMatchObject({ depth: 0, number: 1 });
  expect(row(v, "5").sortValue).toEqual({ text: "P0", missing: false });
  expect(row(v, "4").sortValue).toEqual({ text: "—", missing: true });
  // the Status group order of the roots is unchanged
  const plain = view();
  const statusOf = (vv) => vv.rows.filter((r) => r.depth === 0).map((r) => r.status.name);
  expect(statusOf(v)).toEqual(statusOf(plain));
  // Done roots keep board order: P2 first, then P0
  const a = { ...ISSUES[22], id: "DA", nodeId: "NDA", number: 100, links: [], fields: { ...ISSUES[22].fields, Status: "Done", Priority: "P2" } };
  const b = { ...ISSUES[22], id: "DB", nodeId: "NDB", number: 101, links: [], fields: { ...ISSUES[22].fields, Status: "Done", Priority: "P0" } };
  const d = tableView([a, b], SANDBOX_META, { width: 1200, folds: {}, filters: {}, selected: null, sort: parseSort("priority:asc") });
  expect(keys(d)).toEqual(["DA", "DB"]);
});

test("sort column", () => {
  const cols = (T, s) => tableColumns(T, [], parseSort(s)).map((c) => c.id);
  expect(cols(1200, "priority:asc")).toEqual(["num", "title", "sort", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(cols(1000, "priority:asc")).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(cols(1200, "title:asc")).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  expect(tableColumns(1200, [], parseSort("title:desc")).find((c) => c.id === "title").sorted).toBe("desc");
  expect(cols(1200, "board")).not.toContain("sort");
});

test("a parent's Done and open children sort the same whatever the link order", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const { parseSort } = await import("../../mod/lib/sort.js");
  const link = (to) => ({ kind: "parent", from: "I_10", to: `I_${to}` });
  const kid = (n, Status, Priority) => hubIssue(n, { fields: { Status, Priority }, links: [link(n)] });
  const C = kid(11, "Done", "P2"), A = kid(12, "Done", "P0"), B = kid(13, "Ready", "P1");
  const order = (kids) => {
    const parent = hubIssue(10, { links: kids.map((k) => link(k.number)) });
    const v = tableView([parent, ...kids], META, { width: 1200, folds: {}, filters: {}, selected: null, sort: parseSort("priority:asc") });
    return v.rows.filter((r) => r.depth === 1).map((r) => r.key);
  };
  expect(order([C, A, B])).toEqual(["13", "11", "12"]);
  expect(order([C, B, A])).toEqual(["13", "11", "12"]);
});

test("status order flips in the table only", () => {
  const v = view({ layout: parseLayout({ ...DEFAULT_LAYOUT, statusDir: "desc" }) });
  const st = v.rows.filter((r) => r.depth === 0).map((r) => r.status.name);
  expect(st[0]).toBe("Done");
  expect(st.at(-1)).toBe("Backlog");
  expect(v.columns.find((c) => c.id === "status").sorted).toBe("desc");
  expect(view().rows.filter((r) => r.depth === 0)[0].status.name).toBe("Backlog");
});

test("the table takes its columns and content width from the layout", () => {
  const v = view({ width: 900, layout: parseLayout({ ...DEFAULT_LAYOUT, widths: { progress: 260, assignees: 220 } }) });
  // At 900 Local is compact (104), Assignees avatar-only (48, its saved width waits), Agent compact (88), Linked PRs compact (156).
  expect(v.contentWidth).toBe(40 + 280 + 104 + 48 + 132 + 88 + 156 + 260 + 36);
  expect(v.columns.map((c) => c.id)).toEqual(["num", "title", "local", "assignees", "status", "agent", "prs", "progress", "add"]);
  const w = view({ width: 1400, layout: parseLayout({ ...DEFAULT_LAYOUT, widths: { progress: 260, assignees: 220 } }) });
  expect(w.columns.find((c) => c.id === "assignees").width).toBe(220);
});

test("sorting by progress uses the table's own sub-issue counts", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const link = (p, to) => ({ kind: "parent", from: `I_${p}`, to: `I_${to}` });
  const kid = (n, p, Status) => hubIssue(n, { fields: { Status }, links: [link(p, n)] });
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

test("first puts the given ids at the top of their Status group and leaves other groups alone", () => {
  const base = keys(view());
  const v = view({ first: new Set(["29", "22"]) });
  expect(keys(v).slice(0, 8)).toEqual(["29", "21", "23", "27", "28", "30", "31", "32"]);
  expect(keys(v).slice(8, 10)).toEqual(["22", "20"]);
  expect(keys(v).slice(10)).toEqual(base.slice(10));
});

test("rows carry local, agents and the pr view", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const a = hubIssue(10, { prs: [{ number: 33, url: "https://x/pull/33", title: "t", state: "OPEN", draft: true, reviewsOnHead: 0, review: null, checks: null }, { number: 34, url: "u", title: "t", state: "CLOSED" }] });
  const b = hubIssue(11);
  const loc = { kind: "dirty", files: 3, ahead: 1 };
  const agents = [{ key: "lead:t1", name: "lead-10", status: "blocked" }];
  const v = tableView([a, b], META, { width: 1400, localOf: (i) => (i.id === "10" ? loc : null), agentsOf: (i) => (i.id === "10" ? agents : []) });
  const r = v.rows.find((x) => x.key === "10");
  expect(r.local).toBe(loc);
  expect(r.agents).toBe(agents);
  expect(r.prUrl).toBe("https://x/pull/33");
  expect(r.prs.first).toMatchObject({ number: 33, state: "draft", review: { kind: "none", count: 0, decided: false }, checks: null });
  expect(r.prs.more).toBe(1);
  const s = v.rows.find((x) => x.key === "11");
  expect(s).toMatchObject({ local: null, agents: [], prUrl: null, prs: null });
  const plain = tableView([a], META, { width: 1400 }).rows[0];
  expect(plain).toMatchObject({ local: null, agents: [] });
});

test("orders by local through the table", async () => {
  const { hubIssue, META } = await import("./fixtures.js");
  const { parseSort } = await import("../../mod/lib/sort.js");
  const list = [hubIssue(1), hubIssue(2), hubIssue(3)];
  const loc = { 1: { files: 0, ahead: 1 }, 2: { files: 5, ahead: 0 }, 3: null };
  const v = tableView(list, META, { width: 1400, sort: parseSort("local:desc"), localOf: (i) => loc[i.id] });
  expect(v.rows.map((r) => r.key)).toEqual(["2", "1", "3"]);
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
