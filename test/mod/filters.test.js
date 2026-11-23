import { expect, test } from "bun:test";
import { filterMenu, filterButtonText, filterButtons, setFilter, activeFilters, isEmptyResult, rowView, cardView } from "../../mod/lib/view.js";
import { toQuery, createApi, ROUTES_USED } from "../../mod/lib/api.js";
import { createModel, matchesFilters } from "../../mod/lib/model.js";
import { hubIssue, META } from "./fixtures.js";
import { sandboxIssues, SANDBOX_META } from "./sandbox.js";

const DATA = {
  me: "Tiago-0liveira",
  users: [{ login: "ana", hubUser: null }, { login: "Tiago-0liveira", hubUser: "Tiago-0liveira" }],
  labels: [{ name: "bug", color: "d73a4a", description: "Something isn't working" }, { name: "docs", color: "0075ca", description: "Improvements to documentation" }, { name: "ui", color: "fbca04", description: null }],
  workers: [{ worker: "vps/codex-2", issue: "9", since: "2026-11-19T09:00:00Z", owner: "alex", title: "Fix CRLF" }, { worker: "mbp/claude-1", issue: "21", since: "2026-11-19T12:00:00Z", owner: "Tiago-0liveira", title: "Emoji" }],
};

import { filterMenuHeight } from "../../mod/lib/view.js";
test("a menu's height: padding 10, header 30, search 36, rows 32 (44 for labels and agents), a separator, list capped at 320", () => {
  expect(filterMenuHeight(filterMenu("assignee", DATA, {}, ""))).toBe(10 + 30 + 36 + 3 * 32);
  expect(filterMenuHeight(filterMenu("assignee", DATA, { assignee: "ana" }, ""))).toBe(10 + 30 + 36 + 3 * 32 + 9);
  expect(filterMenuHeight(filterMenu("label", DATA, {}, ""))).toBe(10 + 30 + 36 + 4 * 44);
  expect(filterMenuHeight(filterMenu("state", DATA, {}, ""))).toBe(10 + 30 + 3 * 32);
  const many = { labels: Array.from({ length: 30 }, (_, n) => ({ name: `l${n}`, color: "ffffff" })) };
  expect(filterMenuHeight(filterMenu("label", many, {}, ""))).toBe(10 + 30 + 36 + 320);
});

import { commandAction } from "../../mod/lib/nav.js";
test("herdr-gh-sync.filter:<kind> opens that filter menu in the panel or Board tab copy", () => {
  expect(commandAction("filter:label", "main")).toEqual({ kind: "filterMenu", menu: "label" });
  expect(commandAction("filter:state", "board")).toEqual({ kind: "filterMenu", menu: "state" });
  expect(commandAction("filter:bogus", "main")).toBeNull();
  expect(commandAction("filter:label", "split")).toBeNull();
});

import { menuLabels } from "../../mod/lib/view.js";
test("the Label menu uses GET /labels, or /meta's names while the hub has no colors yet (an empty list)", () => {
  expect(menuLabels([{ name: "bug", color: "d73a4a", description: null }], ["x"])).toEqual([{ name: "bug", color: "d73a4a", description: null }]);
  expect(menuLabels([], ["bug", "docs"])).toEqual([{ name: "bug", color: null, description: null }, { name: "docs", color: null, description: null }]);
  expect(menuLabels(null, undefined)).toEqual([]);
});

test("Assignee menu: single-select, 'Assigned to nobody' first, then everyone with access, me marked", () => {
  const m = filterMenu("assignee", DATA, {}, "");
  expect(m).toMatchObject({ search: true, multi: false, selectedCount: 0 });
  expect(m.rows.map((r) => r.value)).toEqual(["none", "ana", "Tiago-0liveira"]);
  expect(m.rows[0]).toEqual({ value: "none", text: "Assigned to nobody", on: false, avatar: null });
  expect(m.rows[2]).toMatchObject({ text: "Tiago-0liveira", avatar: "TI", hint: "you" });
});

test("Label menu: multi-select, 'No labels' first, rows carry color and description", () => {
  const m = filterMenu("label", DATA, {}, "");
  expect(m).toMatchObject({ search: true, multi: true });
  expect(m.rows[0]).toEqual({ value: "none", text: "No labels", on: false, color: null, description: null });
  expect(m.rows[1]).toEqual({ value: "bug", text: "bug", on: false, color: "d73a4a", description: "Something isn't working" });
});

test("Worker menu: 'Any agent' first, then agents holding a claim, yours first", () => {
  const m = filterMenu("worker", DATA, {}, "");
  expect(m.multi).toBe(false);
  expect(m.rows.map((r) => r.value)).toEqual(["any", "mbp/claude-1", "vps/codex-2"]);
  expect(m.rows[1]).toMatchObject({ hint: "yours", description: "@Tiago-0liveira · #21 Emoji" });
  expect(m.rows[2].description).toBe("@alex · #9 Fix CRLF");
});

test("State menu: All (default), Open, Closed; no search", () => {
  const m = filterMenu("state", DATA, {}, "");
  expect(m).toMatchObject({ search: false, multi: false });
  expect(m.rows.map((r) => [r.value, r.text, r.on])).toEqual([["all", "All", true], ["open", "Open", false], ["closed", "Closed", false]]);
  expect(filterMenu("state", DATA, { state: "closed" }, "").rows.find((r) => r.on).value).toBe("closed");
});

test("search narrows rows case-insensitively (labels also by description)", () => {
  expect(filterMenu("assignee", DATA, {}, "TIA").rows.map((r) => r.value)).toEqual(["Tiago-0liveira"]);
  expect(filterMenu("label", DATA, {}, "documentation").rows.map((r) => r.value)).toEqual(["docs"]);
  expect(filterMenu("worker", DATA, {}, "codex").rows.map((r) => r.value)).toEqual(["vps/codex-2"]);
});

test("selected rows move to the top, above a separator (selectedCount)", () => {
  const m = filterMenu("label", DATA, { label: ["ui", "bug"] }, "");
  expect(m.rows.slice(0, 2).map((r) => r.value)).toEqual(["bug", "ui"]);
  expect(m.rows.slice(0, 2).every((r) => r.on)).toBe(true);
  expect(m.selectedCount).toBe(2);
  expect(m.rows[2].value).toBe("none");
});

test("a multi-select toggle adds and removes a label; 'none' excludes the others; null clears", () => {
  let f = setFilter({}, "label", "bug");
  expect(f).toEqual({ label: ["bug"] });
  f = setFilter(f, "label", "ui");
  expect(f).toEqual({ label: ["bug", "ui"] });
  expect(setFilter(f, "label", "bug")).toEqual({ label: ["ui"] });
  expect(setFilter({ label: ["ui"] }, "label", "ui")).toEqual({});
  expect(setFilter(f, "label", "none")).toEqual({ label: ["none"] });
  expect(setFilter({ label: ["none"] }, "label", "bug")).toEqual({ label: ["bug"] });
  expect(setFilter(f, "label", null)).toEqual({});
  expect(setFilter({ state: "open" }, "state", "all")).toEqual({});
});

test("closed buttons show what's set", () => {
  expect(filterButtonText("assignee", {})).toBe("Assignee");
  expect(filterButtonText("assignee", { assignee: "Tiago-0liveira" })).toBe("@Tiago-0liveira");
  expect(filterButtonText("assignee", { assignee: "none" })).toBe("Nobody");
  expect(filterButtonText("label", {})).toBe("Label");
  expect(filterButtonText("label", { label: ["bug"] })).toBe("bug");
  expect(filterButtonText("label", { label: ["bug", "ui"] })).toBe("bug +1");
  expect(filterButtonText("label", { label: ["none"] })).toBe("No labels");
  expect(filterButtonText("worker", {})).toBe("Worker");
  expect(filterButtonText("worker", { worker: "mbp/claude-1" })).toBe("mbp/claude-1");
  expect(filterButtonText("worker", { worker: "any" })).toBe("Any agent");
  expect(filterButtonText("state", {})).toBe("State");
  expect(filterButtonText("state", { state: "open" })).toBe("Open");
  expect(filterButtonText("state", { state: "closed" })).toBe("Closed");
});

test("filterButtons: the four buttons, set ones with their avatar or label dots", () => {
  const b = filterButtons({ assignee: "Tiago-0liveira", label: ["bug", "ui"] }, DATA);
  expect(b.map((x) => x.kind)).toEqual(["assignee", "label", "worker", "state"]);
  expect(b[0]).toMatchObject({ set: true, text: "@Tiago-0liveira", avatar: "TI" });
  expect(b[1]).toMatchObject({ set: true, text: "bug +1", dots: ["d73a4a", "fbca04"] });
  expect(b[2]).toMatchObject({ set: false, text: "Worker" });
});

test("active filters count label lists and a set State, not search or State All", () => {
  expect(activeFilters({ label: ["bug", "ui"], q: "x" })).toBe(1);
  expect(activeFilters({ label: [], state: "all" })).toBe(0);
  expect(activeFilters({ state: "closed", assignee: "none" })).toBe(2);
});

test("toQuery repeats label and leaves the client-side State out", () => {
  expect(toQuery({ label: ["bug", "ui"], assignee: "none" })).toBe("assignee=none&label=bug&label=ui");
  expect(toQuery({ state: "open", q: "a b" })).toBe("q=a%20b");
  expect(toQuery({})).toBe("");
});

test("the api reads labels, users and workers", async () => {
  const seen = [];
  const api = createApi({ fetch: async (url) => { seen.push(url); return new Response("[]", { status: 200 }); }, baseUrl: "http://h", token: "t" });
  await api.labels(); await api.users(); await api.workers(); await api.list({ label: ["a", "b"] });
  expect(seen).toEqual(["http://h/labels", "http://h/users", "http://h/workers", "http://h/issues?label=a&label=b"]);
  for (const r of ["GET /labels", "GET /users", "GET /workers"]) expect(ROUTES_USED).toContain(r);
});

test("matches: two labels are AND, 'none' is unlabeled", () => {
  const a = hubIssue(1, { fields: { labels: ["bug", "ui"] } }), b = hubIssue(2, { fields: { labels: ["bug"] } }), c = hubIssue(3);
  expect([a, b, c].filter((i) => matchesFilters(i, { label: ["bug", "ui"] })).map((i) => i.id)).toEqual(["1"]);
  expect([a, b, c].filter((i) => matchesFilters(i, { label: ["none"] })).map((i) => i.id)).toEqual(["3"]);
  expect(matchesFilters(b, { label: "bug" })).toBe(true); // a v1 saved filter still works
});

test("State: Open hides #24 and #26; the default All keeps them, marked closed so they draw muted", () => {
  const issues = sandboxIssues();
  const m = createModel({});
  m.applySnapshot(issues, SANDBOX_META);
  const ids = (f) => m.sections(f).flatMap((s) => s.issues.map((i) => i.id));
  expect(ids({ state: "open" })).not.toContain("24");
  expect(ids({ state: "open" })).not.toContain("26");
  expect(ids({})).toContain("24");
  expect(ids({ state: "closed" }).sort()).toEqual(["18", "24", "25", "26", "9"]);
  const closed = m.issue("24");
  expect(rowView(closed, { bp: "default", width: 340, now: Date.now() }).closed).toBe(true);
  expect(cardView(closed, { bp: "board", now: Date.now() }).closed).toBe(true);
  expect(rowView(m.issue("23"), { bp: "default", width: 340, now: Date.now() }).closed).toBe(false);
});

test("labels AND that match nothing: every section is empty and the empty state shows (Clear filters)", () => {
  const m = createModel({});
  m.applySnapshot([hubIssue(1, { fields: { labels: ["bug"] } }), hubIssue(2, { fields: { labels: ["docs"] } })], META);
  const f = { label: ["bug", "docs"] };
  const secs = m.sections(f);
  expect(secs.every((s) => s.count === 0)).toBe(true);
  expect(isEmptyResult(secs, f)).toBe(true);
  expect(filterButtonText("label", f)).toBe("bug +1");
});
