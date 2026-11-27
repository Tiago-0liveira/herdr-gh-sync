import { expect, test } from "bun:test";
import { bannerView, cardView, filterBarHeight, headerView, issueView, rowView, sectionView } from "../../mod/lib/view.js";
import { askCard } from "../../mod/lib/asks.js";
import { hubIssue } from "./fixtures.js";

const NOW = Date.parse("2026-11-19T12:43:00Z");
const ctx = (o = {}) => ({ bp: "default", width: 340, me: "tiago", agent: null, now: NOW, ...o });
const claimed = (o = {}) => hubIssue(108, { fields: { title: "Fix the slug parser", Worker: "mbp/claude-1", Priority: "P1", Size: "M", ...o.fields }, claim: { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T12:00:00Z", host: "mbp", terminal: "t11" }, ...o.rest });
const keys = (parts) => parts.map((p) => p.key);

test("narrow row is one line: id, worker dot, title", () => {
  const r = rowView(claimed(), ctx({ bp: "narrow", width: 240 }));
  expect(r.lines).toBe(1);
  expect(r.line1).toEqual(["id", "workerDot", "title"]);
  expect(r.idText).toBe("#108");
  expect(r.workerDot).toBe(true);
  expect(r.title).toBe("Fix the slug parser");
  expect(r.line2).toEqual([]);
  expect(r.avatar).toBeNull();
});

test("default row line 2 is id · Worker chip · progress (no priority or Size: the hub reads Status only)", () => {
  const r = rowView(claimed({ fields: { Priority: "P1", Size: "M" } }), ctx({ progress: { done: 2, total: 5 } }));
  expect(r.lines).toBe(2);
  expect(r.line1).toEqual(["title"]);
  expect(keys(r.line2)).toEqual(["id", "worker", "progress"]);
  expect(r.line2[1]).toMatchObject({ text: "mbp/claude-1", state: "claim" });
  expect(r.line2[2]).toMatchObject({ text: "2/5", done: 2, total: 5 });
  expect(r.avatar).toEqual({ initials: null }); // unassigned: the dashed ring
});

test("the worker chip carries the live Herdr state when the claim matched an agent", () => {
  const r = rowView(claimed(), ctx({ agent: { status: "blocked", address: "t11" } }));
  expect(r.line2.find((p) => p.key === "worker").state).toBe("blocked");
});

test("a 300-character emoji title keeps the id", () => {
  const title = "🚀".repeat(100) + "漢字".repeat(50) + "x".repeat(100);
  const i = hubIssue(7, { fields: { title, labels: ["a-very-long-label-name", "another-long-label", "third"] }, claim: { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T12:00:00Z", host: null, terminal: null } });
  for (const [bp, width] of [["narrow", 200], ["default", 300], ["wide", 460]]) {
    const r = rowView(i, ctx({ bp, width }));
    expect(r.title).toBe(title); // the title is the only part that truncates, in the UI
    expect(r.idText).toBe("#7");
    expect([...r.line1, ...keys(r.line2)]).toContain("id");
    expect(r.dropped).not.toContain("id");
  }
});

test("rows and cards carry no sync state and no hub-born note", () => {
  const i = claimed({ fields: { labels: ["bug"] } });
  for (const v of [rowView(i, ctx({ bp: "narrow", width: 240 })), rowView(i, ctx()), rowView(i, ctx({ bp: "wide", width: 600 })), cardView(i, ctx({ bp: "board" }))]) {
    for (const k of ["syncGlyph", "errorPill", "note"]) expect(Object.keys(v)).not.toContain(k);
    expect(v.line1 ?? []).not.toContain("sync");
  }
});

test("tight default rows drop parts in order and the chip becomes a dot", () => {
  const r = rowView(claimed(), ctx({ width: 170, progress: { done: 1, total: 3 } }));
  expect(r.dropped).toEqual(["progress", "worker"]);
  expect(r.workerDot).toBe(true);
});

test("wide row: line 1 has id, title and age; line 2 adds up to two labels + n and the parent", () => {
  const i = hubIssue(12, { fields: { labels: ["bug", "chore", "ui", "x"] }, statusChangedAt: "2026-11-19T12:39:00Z" });
  const r = rowView(i, ctx({ bp: "wide", width: 1000, parent: { id: "#101", title: "Epic: search" } }));
  expect(r.line1).toEqual(["id", "title", "age"]);
  expect(r.age).toBe("4m");
  const labels = r.line2.find((p) => p.key === "labels");
  expect(labels).toMatchObject({ items: ["bug", "chore"], more: 2 });
  expect(r.line2.find((p) => p.key === "parent").text).toBe("↳ #101 Epic: search");
});

test("row avatar shows the first assignee's initials", () => {
  expect(rowView(hubIssue(1, { fields: { assignees: ["alex", "tiago"] } }), ctx()).avatar).toEqual({ initials: "AL" });
});

test("card view: meta row, title, bottom row", () => {
  const c = cardView(claimed({ fields: { labels: ["bug", "ui"], Priority: "P1", Size: "M" } }), ctx({ bp: "board", progress: { done: 1, total: 2 } }));
  expect(keys(c.meta)).toEqual(["id", "age"]);
  expect(c.title).toBe("Fix the slug parser");
  expect(keys(c.bottom)).toEqual(["avatar", "worker", "progress", "label"]);
});

const section = (status, count, o = {}) => ({ key: status, status, label: status, color: o.local ? null : "ORANGE", local: !!o.local, count, issues: [] });

test("the Needs you section: never folds, the local tag, and at 0 one quiet line saying nothing waits", () => {
  const live = sectionView(section("Needs you", 2, { local: true }), { folded: true });
  expect(live).toMatchObject({ key: "Needs you", label: "Needs you", mark: "needsYou", tag: true, foldable: false, folded: false, hollow: false, note: null, empty: null });
  const none = sectionView(section("Needs you", 0, { local: true }), { folded: false });
  expect(none).toMatchObject({ hollow: true, note: "nothing waiting", empty: null, folded: false });
});

test("Done says today; Archive has its mark, folds, and a Status section counts what sits in Needs you", () => {
  expect(sectionView(section("Done", 3), { folded: false })).toMatchObject({ mark: "status", note: "today", foldable: true });
  expect(sectionView(section("Done", 0), { folded: false }).empty).toBe("Nothing finished today");
  expect(sectionView(section("Archive", 23, { local: true }), { folded: true })).toMatchObject({ mark: "archive", folded: true, tag: false, foldable: true });
  expect(sectionView(section("Archive", 23, { local: true }), { folded: false }).tag).toBe(true);
  expect(sectionView(section("Ready", 4), { folded: false, inNeeds: 2 }).note).toBe("+2 in Needs you");
  expect(sectionView(section("Ready", 4), { folded: false }).note).toBeNull();
});

test("an empty unfolded section says 'No issues'", () => {
  expect(sectionView(section("Ready", 0), { folded: false }).empty).toBe("No issues");
  expect(sectionView(section("Ready", 0), { folded: true }).empty).toBeNull();
});

const SYNC = { lastCycle: null, nextCycleAt: null, paused: null, running: false };

test("hub unreachable: what still works (pane-design v3 \"Fetch\")", () => {
  const b = bannerView(SYNC, "unreachable", 900, { copyAt: new Date(2026, 10, 19, 12, 52).toISOString() })[0];
  expect(b.line2).toBe("Showing the copy from 12:52. Replies, Done and notes are off until it answers. Go to terminal still works.");
});

test("hub unreachable hides the paused banner", () => {
  const paused = { ...SYNC, paused: { since: "2026-11-19T12:20:00Z", reason: "unreachable", banner: "" } };
  expect(bannerView(paused, "unreachable", 900).map((b) => b.kind)).toEqual(["unreachable"]);
  expect(bannerView(paused, "live", 900).map((b) => b.kind)).toEqual(["paused"]);
  expect(bannerView(SYNC, "live", 900)).toEqual([]);
  expect(bannerView(null, "live", 900)).toEqual([]);
});

test("banners drop to one line under 420 px", () => {
  expect(bannerView(SYNC, "unreachable", 380)[0].oneLine).toBe(true);
  expect(bannerView(SYNC, "unreachable", 600)[0].oneLine).toBe(false);
});

test("the paused banner says why on line 2", () => {
  const since = "2026-11-19T12:20:00";
  const b = bannerView({ ...SYNC, paused: { since, reason: "budget", banner: "" } }, "live", 900)[0];
  expect(b.line1).toBe("GitHub fetch paused since 12:20");
  expect(b.line2).toBe("GitHub budget is low; the board shows what it had at 12:20. Needs you and local notes still work.");
  expect(bannerView({ ...SYNC, paused: { since, reason: "unreachable", banner: "" } }, "live", 900)[0].line2).toBe("GitHub isn't answering. The board shows what it had at 12:20. Needs you and local notes still work.");
});

test("under 420 px the cycle strip becomes a header dot", () => {
  const h = (o) => headerView({ view: { kind: "board" }, bp: "default", h: 900, filtersActive: 0, sync: SYNC, connection: "live", ...o });
  expect(h({}).cycle).toBe("strip");
  expect(h({ h: 419 }).cycle).toBe("dot");
  expect(h({ sync: null }).cycle).toBe("none");
  expect(Object.keys(h({ sync: { ...SYNC, errors: [{}] } }))).not.toContain("errorCount");
});

test("header icons per breakpoint and height", () => {
  const h = (o) => headerView({ view: { kind: "board" }, bp: "default", h: 900, filtersActive: 2, sync: SYNC, connection: "live", ...o });
  expect(h({}).icons).toEqual(["filter", "settings"]);
  expect(h({}).filterCount).toBe(2);
  expect(h({ bp: "narrow" }).icons).toEqual(["search", "filter", "settings"]);
  expect(h({ bp: "wide" }).icons).toEqual(["settings"]);
  expect(h({ bp: "board" }).icons).toEqual(["agents", "settings"]);
  expect(h({ h: 250 }).icons).toEqual(["search", "filter", "settings"]);
  expect(h({ boardButton: true }).icons).toEqual(["filter", "boardTab", "settings"]);
  // The issue header: Open on GitHub where the sync badge was (pane-design "Issue view, read-only").
  expect(h({ view: { kind: "issue", id: "1" } }).icons).toEqual(["back", "github", "openBeside", "more"]);
  expect(h({ view: { kind: "issue", id: "1" }, split: true }).icons).toEqual(["github", "more"]);
  for (const o of [{}, { bp: "narrow" }, { bp: "wide" }, { bp: "board" }, { h: 250 }, { boardButton: true }, { view: { kind: "issue", id: "1" } }]) expect(h(o).icons).not.toContain("plus");
  expect(h({ view: { kind: "settings" } }).icons).toEqual(["back"]);
});

const full = () => hubIssue(1, { fields: { assignees: ["alex"], labels: ["bug"], Worker: null } });

test("issue view under 420 collapses the fields", () => {
  expect(issueView(full(), { bp: "default", h: 380 }).fieldsCollapsed).toBe(true);
  expect(issueView(full(), { bp: "default", h: 900 }).fieldsCollapsed).toBe(false);
});

test("no conflict or error notices, even from an issue that still carries v2 sync state", () => {
  const i = { ...full(), sync: { state: "error", matchedAt: null, pendingFields: [], conflicts: [{ field: "Status", ghValue: "In review", detectedAt: "2026-11-19T12:38:00Z", commentId: 4 }], errors: [{ field: "assignees", message: "no access" }] } };
  const kinds = issueView(i, { bp: "default", h: 900 }).notices.map((n) => n.kind);
  expect(kinds).not.toContain("conflict");
  expect(kinds).not.toContain("error");
});

test("the issue view never edits, whatever the connection", () => {
  for (const connection of ["live", "unreachable", "connecting"]) expect(issueView(full(), { bp: "default", h: 900, connection }).editable).toBe(false);
});

import { screenFor } from "../../mod/lib/view.js";
import { parseConfig } from "../../mod/lib/api.js";

test("screenFor: what the pane body shows", () => {
  const board = { kind: "board" };
  expect(screenFor({ connection: "signedOut", hasSnapshot: false, view: board })).toBe("signedOut");
  expect(screenFor({ connection: "refused", hasSnapshot: true, view: board })).toBe("refused");
  expect(screenFor({ connection: "connecting", hasSnapshot: false, view: board })).toBe("loading");
  expect(screenFor({ connection: "live", hasSnapshot: false, view: board })).toBe("loading");
  expect(screenFor({ connection: "unreachable", hasSnapshot: false, view: board })).toBe("unreachable");
  expect(screenFor({ connection: "unreachable", hasSnapshot: true, view: board })).toBe("board"); // Review Focus 1
  expect(screenFor({ connection: "live", hasSnapshot: true, view: { kind: "issue", id: "1" } })).toBe("issue");
  expect(screenFor({ connection: "signedOut", hasSnapshot: false, view: { kind: "settings" } })).toBe("settings");
});

test("parseConfig reads { hubUrl, token } and nothing else", () => {
  expect(parseConfig('{"hubUrl":"http://127.0.0.1:7418","token":"hgs_x","extra":1}')).toEqual({ hubUrl: "http://127.0.0.1:7418", token: "hgs_x" });
  expect(parseConfig('{"hubUrl":"http://x"}')).toBeNull();
  expect(parseConfig("not json")).toBeNull();
  expect(parseConfig(null)).toBeNull();
});

import { columnView } from "../../mod/lib/view.js";

const col = (key, issues, o = {}) => ({ key, status: key, label: key, color: o.local ? null : "BLUE", local: !!o.local, count: issues.length, issues });
const many = (n, Status) => Array.from({ length: n }, (_, k) => hubIssue(k + 1, { fields: { Status } }));

test("Done shows all of today's with 'today' and the way to Archive; other columns show all", () => {
  const done = columnView(col("Done", many(7, "Done")), { archiveCount: 23 });
  expect(done.issues).toHaveLength(7);
  expect(done).toMatchObject({ more: null, today: true, earlier: "23 earlier in Archive ›" });
  expect(columnView(col("Done", []), {})).toMatchObject({ empty: "Nothing finished today", earlier: null });
  const r = columnView(col("Ready", many(7, "Ready")), {});
  expect(r.issues).toHaveLength(7);
  expect(r.more).toBeNull();
  const empty = columnView(col("Ready", []), {});
  expect(empty.empty).toBe("No issues");
  expect(Object.keys(empty)).not.toContain("newLabel"); // no "+ New" in a column
});

test("Needs you folds itself at 0 and can't be folded by hand", () => {
  expect(columnView(col("Needs you", [], { local: true }), { folded: false })).toMatchObject({ mark: "needsYou", folded: true, hollow: true, foldedText: "Nothing waiting", tag: true, foldable: false });
  expect(columnView(col("Needs you", many(1, "Ready"), { local: true }), { folded: true })).toMatchObject({ folded: false, hollow: false });
});

test("Archive: folded by default with Show; unfolded 10 at a time", () => {
  const a = col("Archive", many(23, "Done"), { local: true });
  expect(columnView(a, { folded: true })).toMatchObject({ mark: "archive", folded: true, foldedText: "Show", tag: false, foldable: true });
  const open = columnView(a, { folded: false });
  expect(open.issues).toHaveLength(10);
  expect(open).toMatchObject({ more: "Show 13 more", tag: true });
  expect(columnView(a, { folded: false, shown: 20 }).more).toBe("Show 3 more");
  expect(columnView(a, { folded: false, shown: 30 }).more).toBeNull();
});

test("a Status column says how many of its issues sit in Needs you", () => {
  expect(columnView(col("Ready", many(2, "Ready")), { inNeeds: 2 }).needsLine).toBe("2 in Needs you");
  expect(columnView(col("Ready", many(2, "Ready")), {}).needsLine).toBeNull();
});

import { activeFilters, filterChips, filterGroups, isEmptyResult, setFilter } from "../../mod/lib/view.js";
import { META } from "./fixtures.js";

test("active filters count assignee, label and worker, not the search text", () => {
  expect(activeFilters({})).toBe(0);
  expect(activeFilters({ assignee: "alex", label: "bug", worker: "any", q: "x" })).toBe(3);
});

test("filter chips name each active filter", () => {
  expect(filterChips({ assignee: "none", label: "bug", worker: "any", q: "slug" })).toEqual([
    { key: "assignee", text: "Unassigned" }, { key: "label", text: "bug" }, { key: "worker", text: "Any agent" },
  ]);
  expect(filterChips({ assignee: "alex", worker: "mbp/claude-1" })).toEqual([{ key: "assignee", text: "@alex" }, { key: "worker", text: "mbp/claude-1" }]);
});

test("filter groups: people + Unassigned, labels, agents + Any agent", () => {
  const cl = (worker) => ({ worker, owner: "tiago", since: "2026-11-19T12:00:00Z", host: null, terminal: null });
  const g = filterGroups(META, [hubIssue(1, { claim: cl("mbp/claude-1") }), hubIssue(2, { claim: cl("mbp/claude-1") }), hubIssue(3, { claim: cl("vps/codex"), fields: { Worker: "stale" } })], { label: "bug" });
  expect(g.map((x) => x.key)).toEqual(["assignee", "label", "worker"]);
  expect(g[0].options).toEqual([{ value: "tiago", text: "@tiago" }, { value: "alex", text: "@alex" }, { value: "none", text: "Unassigned" }]);
  expect(g[1].options.find((o) => o.value === "bug").on).toBe(true);
  expect(g[2].options.map((o) => o.value)).toEqual(["any", "mbp/claude-1", "vps/codex"]);
});

test("setFilter toggles one value per group (labels: a list)", () => {
  expect(setFilter({ label: "bug" }, "label", "bug")).toEqual({});
  expect(setFilter({ label: "bug" }, "label", "ui")).toEqual({ label: ["bug", "ui"] }); // v2: labels AND
  expect(setFilter({}, "assignee", "none")).toEqual({ assignee: "none" });
  expect(setFilter({ q: "x", label: "bug" }, "label", null)).toEqual({ q: "x" });
});

test("an empty result is filters or search matching nothing", () => {
  const empty = [{ count: 0 }, { count: 0 }];
  expect(isEmptyResult(empty, { q: "zzz" })).toBe(true);
  expect(isEmptyResult(empty, {})).toBe(false);
  expect(isEmptyResult([{ count: 1 }], { label: "bug" })).toBe(false);
});

import { popupHeight } from "../../mod/lib/view.js";

test("popupHeight fits rows, kickers, search, title and footnote, capped", () => {
  expect(popupHeight({ groups: [{ options: [1, 2, 3] }] })).toBe(10 + 3 * 31);
  expect(popupHeight({ title: "Status", groups: [{ options: [1, 2] }] })).toBe(10 + 27 + 62);
  expect(popupHeight({ search: true, footnote: "x", groups: [{ label: "A", options: [1] }, { label: "B", options: [1] }] })).toBe(10 + 32 + 2 * 27 + 9 + 62 + 30);
  expect(popupHeight({ groups: [{ options: new Array(40).fill(0) }] })).toBe(420);
  expect(popupHeight({ lines: [1, 2, 3] })).toBe(10 + 72);
});

import * as viewLib from "../../mod/lib/view.js";
import { commentView, issueMeta } from "../../mod/lib/view.js";
import { hubComment } from "./fixtures.js";

test("a comment row: who and when; a local note is tagged local; no via hub, pending or Overwritten by hub", () => {
  const gh = commentView(hubComment(4, { author: "Tiago-0liveira", createdAt: "2026-11-19T12:39:00Z" }), { me: "tiago", now: NOW });
  expect(gh).toMatchObject({ id: 4, author: "Tiago-0liveira", initials: "TI", tags: [], time: "4 min ago", body: "Comment 4" });
  for (const k of ["overwritten", "own"]) expect(Object.keys(gh)).not.toContain(k);
  expect(commentView(hubComment(5, { local: true, kind: "note", author: "tiago" }), { me: "tiago", now: NOW })).toMatchObject({ author: "tiago", tags: ["local"], local: true, kind: "note" });
  expect(commentView(hubComment(6, { deleted: true }), { me: "tiago", now: NOW })).toMatchObject({ deleted: true, body: "Deleted on GitHub" });
});

test("timeline rows: a local note has the local tag, a question is a question with its options, an answer an answer", () => {
  expect(commentView(hubComment(5, { local: true, kind: "note" }), { now: NOW })).toMatchObject({ tag: "local", question: false, answer: false });
  const qv = commentView(hubComment(6, { local: true, kind: "question", options: ["kebab", "snake"] }), { now: NOW, open: new Set([6]) });
  expect(qv).toMatchObject({ tag: "local", question: true, options: ["kebab", "snake"], open: true, pill: "Waiting for you" });
  expect(commentView(hubComment(6, { local: true, kind: "question" }), { now: NOW })).toMatchObject({ question: true, options: [], open: false, pill: "Answered" });
  expect(commentView(hubComment(7, { local: true, kind: "answer" }), { now: NOW })).toMatchObject({ answer: true, question: false });
  const gh = commentView(hubComment(8), { now: NOW });
  expect(gh.tag).toBeUndefined();
  expect(gh).toMatchObject({ question: false, answer: false });
});

test("conflictText is gone", () => {
  expect(viewLib.conflictText).toBeUndefined();
});

test("issue meta line: author and age, and the parent at wide", () => {
  const i = hubIssue(12, { author: "alex", createdAt: "2026-11-17T12:00:00Z" });
  expect(issueMeta(i, { bp: "default", now: NOW, parent: { id: "#101", title: "Epic" } })).toEqual({ status: "Backlog", opened: "@alex opened 2 d ago", crumb: null });
  expect(issueMeta(i, { bp: "wide", now: NOW, parent: { id: "#101", title: "Epic" } }).crumb).toBe("sub-issue of #101 Epic");
});

test("a row's id is the issue's key, never its display text, at every width (opening it must find the issue)", () => {
  for (const [bp, width] of [["narrow", 240], ["default", 340], ["wide", 600]]) {
    const r = rowView(claimed(), ctx({ bp, width }));
    expect(r.id).toBe("108");
    expect(r.idText).toBe("#108");
  }
});

test("a card's id is the issue's key too", () => {
  expect(cardView(claimed(), ctx({ bp: "board", progress: null })).id).toBe("108");
});

import { parseSort, BOARD_SORT } from "../../mod/lib/sort.js";

test("columnView Done says it keeps newest finished under a sort", () => {
  const done = { key: "Done", status: "Done", color: "ORANGE", count: 0, issues: [] };
  const sort = parseSort("title:asc");
  expect(columnView(done, { sort }).keep).toBe("newest finished");
  expect(columnView(done, { sort: BOARD_SORT }).keep).toBeNull();
  expect(columnView({ key: "Ready", status: "Ready", color: "BLUE", count: 0, issues: [] }, { sort }).keep).toBeNull();
});

test("cardView labels the age by the time sort", () => {
  const now = Date.parse("2026-11-19T08:04:00Z");
  const age = (sort) => cardView(hubIssue(1), { now, sort: parseSort(sort) }).meta.find((p) => p.key === "age");
  expect(age("updated:desc")).toMatchObject({ text: "updated 4m", sorted: true });
  expect(age("created:asc")).toMatchObject({ text: "created 4m", sorted: true });
  expect(age("title:asc").text.startsWith("⟶ ")).toBe(true);
});

test("a card with no updatedAt doesn't show NaN under the Updated sort", async () => {
  const { parseSort } = await import("../../mod/lib/sort.js");
  const { hubIssue } = await import("./fixtures.js");
  for (const updatedAt of [undefined, null, "not a date"]) {
    const age = cardView(hubIssue(1, { updatedAt }), { now: Date.parse("2026-11-19T08:04:00Z"), sort: parseSort("updated:desc") }).meta.find((p) => p.key === "age");
    expect(age.text).not.toContain("updated");
    expect(age.sorted).toBeFalsy();
  }
});

// ---- agent runs ----
import { runView, reviewChips } from "../../mod/lib/runs.js";
const prog24 = { step: "implement", label: "Implement", index: 6, total: 11, round: 1, at: "2026-11-20T10:00:00Z", by: "tiago/lead-24" };
const issue24 = () => hubIssue(24, { fields: { title: "Add slugify(text)", Worker: "tiago/lead-24", Status: "In progress" }, claim: { worker: "tiago/lead-24", owner: "tiago", since: "2026-11-20T10:00:00Z", host: "mbp", terminal: "t11" }, progress: prog24 });
const doneChips = (i) => reviewChips(i, [{ name: "review-codex-24", state: "exited", exitCode: 0, address: "t5" }]);

test("rowView puts the step after the worker chip and carries the bar", () => {
  const i = issue24();
  const rv = rowView(i, ctx({ width: 368, agent: { status: "working" }, run: runView(i, { status: "working" }, "tiago") }));
  const k = keys(rv.line2); expect(k.indexOf("step")).toBe(k.indexOf("worker") + 1);
  expect(rv.line2.find((p) => p.key === "step").text).toBe("6/11 Implement");
  expect(rv.run.segs.length).toBe(11); expect(rv.needsYou).toBe(false);
});
test("rowView for a blocked run is needsYou", () => {
  const i = issue24();
  const rv = rowView(i, ctx({ width: 368, agent: { status: "blocked" }, run: runView(i, { status: "blocked" }, "tiago") }));
  expect(rv.needsYou).toBe(true); expect(rv.run.blocked).toBe(true);
});
test("rowView shows starting… before the claim arrives", () => {
  const i = hubIssue(7, { fields: { Status: "Ready" } });
  const rv = rowView(i, ctx({ width: 368, starting: "starting…", run: null }));
  expect(rv.line2.find((p) => p.key === "step").text).toBe("starting…"); expect(rv.run).toBeNull(); expect(rv.needsYou).toBe(false);
});
test("rowView adds a review part after the step, and fitRow drops it before the step", () => {
  const i = issue24(), chips = doneChips(i);
  const wide = rowView(i, ctx({ width: 368, run: runView(i, { status: "working" }, "tiago"), reviews: chips }));
  const k = keys(wide.line2); expect(k.indexOf("review")).toBe(k.indexOf("step") + 1); expect(wide.line2[k.indexOf("review")].chips[0].text).toBe("✓ done");
  const tight = rowView(i, ctx({ width: 200, run: runView(i, { status: "working" }, "tiago"), reviews: chips }));
  expect(keys(tight.line2)).toContain("step"); expect(keys(tight.line2)).not.toContain("review");
});
test("cardView adds a progress line and review chips", () => {
  const i = issue24();
  const cv = cardView(i, ctx({ bp: "board", run: runView(i, { status: "working" }, "tiago"), reviews: doneChips(i) }));
  expect(cv.progress.text).toBe("6/11 Implement"); expect(cv.progress.segs.length).toBe(11); expect(cv.reviews[0].text).toBe("✓ done"); expect(cv.needsYou).toBe(false);
  expect(cardView(hubIssue(3), ctx({ bp: "board" }))).toMatchObject({ progress: null, reviews: [], needsYou: false });
});

test("filterBarHeight: search + the buttons, with no Needs you first row (the toggle is gone)", () => {
  expect(filterBarHeight(500)).toBe(72);
  expect(filterBarHeight(340)).toBe(102);
});

// The compact Needs you card and row (pane-design v3): the kind pill, the first line, "N options"; no reply box.
const FLAG = { at: "2026-11-19T12:39:00Z", by: "mbp", host: "mac", terminal: "t3" };
const asked = (o = {}) => hubIssue(12, { fields: { Status: "In progress" }, needsYou: FLAG, claim: { worker: "lead-12", owner: "tiago", since: "2026-11-19T12:00:00Z", host: "mac", terminal: "t3" },
  comments: [{ id: 1, ghId: null, author: "lead-12", body: "Old question", createdAt: "2026-11-19T12:00:00Z", updatedAt: "2026-11-19T12:00:00Z", deleted: false, local: true, kind: "question", options: null },
    { id: 2, ghId: null, author: "lead-12", body: "Which slug style?\nMore detail here", createdAt: "2026-11-19T12:39:00Z", updatedAt: "2026-11-19T12:39:00Z", deleted: false, local: true, kind: "question", options: ["kebab", "snake", "camel"] }], ...o });

const HERE = { terminal: "t3", name: "lead-12", here: true, exists: true };
const ask = (i, o = {}) => askCard(i, { target: HERE, blocked: false, now: NOW, ...o });

test("a Needs you card: meta id · Status, the ask pill, the first line and options; it pulses while live", () => {
  const cv = cardView(asked(), ctx({ bp: "board", column: "Needs you", ask: ask(asked()), statusColor: "YELLOW" }));
  expect(cv.ask).toEqual(ask(asked()));
  expect(cv.ask).toMatchObject({ pill: "Question · 4m", line: "Which slug style?", optionsHint: "3 options" });
  expect(cv.meta).toEqual([{ key: "id", text: "#12" }, { key: "status", text: "In progress", color: "YELLOW" }]);
  expect(cv.needsYou).toBe(true);
  const gone = cardView(asked(), ctx({ bp: "board", column: "Needs you", ask: ask(asked(), { target: { ...HERE, exists: false } }) }));
  expect(gone.ask.pill).toBe("Agent gone");
  expect(gone.needsYou).toBe(false);
});

test("cards and rows carry no ask controls", () => {
  const deep = (o, out = []) => { if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { out.push(k); deep(v, out); } return out; };
  const cv = cardView(asked(), ctx({ bp: "board", column: "Needs you", ask: ask(asked()) }));
  const rv = rowView(asked(), ctx({ width: 368, column: "Needs you", ask: ask(asked()) }));
  expect(rv.ask).toEqual(ask(asked()));
  for (const v of [cv, rv]) for (const k of ["reply", "options", "button", "canReply"]) expect(deep(v)).not.toContain(k);
});

test("a Needs you row is three lines: title + pill, id · worker · Status, the first line + options", () => {
  const rv = rowView(asked(), ctx({ width: 368, column: "Needs you", ask: ask(asked()), statusColor: "YELLOW" }));
  expect(rv.lines).toBe(3);
  expect(rv.ask).toMatchObject({ pill: "Question · 4m", line: "Which slug style?", optionsHint: "3 options" });
  expect(rv.status).toEqual({ text: "In progress", color: "YELLOW" });
  expect(rv.needsYou).toBe(true);
});

test("Done and Archive cards and rows: the closed glyph, and the time or the date for the age", () => {
  const at = new Date(2026, 10, 26, 11, 40).toISOString();
  const i = hubIssue(5, { fields: { Status: "Done", state: "CLOSED" }, statusChangedAt: at });
  expect(cardView(i, ctx({ bp: "board", column: "Done" }))).toMatchObject({ closedGlyph: true, meta: [{ key: "id", text: "#5" }, { key: "age", text: "11:40" }] });
  expect(cardView(i, ctx({ bp: "board", column: "Archive" })).meta[1]).toEqual({ key: "age", text: "26 Nov" });
  expect(rowView(i, ctx({ bp: "wide", width: 600, column: "Archive" }))).toMatchObject({ closedGlyph: true, age: "26 Nov" });
  expect(cardView(hubIssue(6), ctx({ bp: "board" })).closedGlyph).toBe(false);
});

// Start on hover (20 Nov): a ▶ shows on a Ready, unclaimed row or card while it is hovered or selected.
test("rowView shows the Start button only on a startable row that is hovered or selected", () => {
  const ready = hubIssue(7, { fields: { title: "slugify: transliterate", Status: "Ready" } });
  const ctx = { bp: "default", width: 368, now: 0 };
  expect(rowView(ready, { ...ctx, startable: true, hovered: true }).showStart).toBe(true);
  expect(rowView(ready, { ...ctx, startable: true, selected: true }).showStart).toBe(true);
  expect(rowView(ready, { ...ctx, startable: true }).showStart).toBe(false);
  expect(rowView(ready, { ...ctx, startable: false, hovered: true }).showStart).toBe(false);
  expect(rowView(ready, { ...ctx, bp: "narrow", startable: true, hovered: true }).showStart).toBe(true);
});
test("cardView shows the Start button only on a startable card that is hovered or selected", () => {
  const ready = hubIssue(7, { fields: { title: "slugify: transliterate", Status: "Ready" } });
  expect(cardView(ready, { bp: "board", now: 0, startable: true, hovered: true }).showStart).toBe(true);
  expect(cardView(ready, { bp: "board", now: 0, startable: true }).showStart).toBe(false);
  expect(cardView(ready, { bp: "board", now: 0, hovered: true }).showStart).toBe(false);
});

// ------------------------------------------------------------------ agent stack (v2.6)

const agentRow = (status, role = null, i = 0) => ({ key: `k${i}`, name: `a${i}`, role, program: { key: role === "lead" ? "claude" : "codex" }, status, pane: null, terminal: `t${i}`, address: `t${i}`, step: null, round: null });

test("agent stack on rows and cards", () => {
  const three = [agentRow("blocked", null, 0), agentRow("working", "lead", 1), agentRow("idle", null, 2)];
  const r = rowView(claimed(), ctx({ agents: three }));
  const part = r.line2.find((p) => p.key === "agents");
  expect(part.stack).toMatchObject({ count: 3, urgent: "blocked" });
  expect(part.stack.icons).toEqual([{ program: { key: "claude" }, status: "blocked" }]);
  expect(part.tip).toBe("mbp/claude-1 · a0 needs you · a1 working · a2 idle");
  expect(keys(r.line2)).not.toContain("worker");
  expect(keys(r.line2).indexOf("agents")).toBe(1); // the worker chip's place
  expect(rowView(claimed(), ctx({ agents: [agentRow("idle", "lead")] })).line2.find((p) => p.key === "agents").stack.count).toBeNull();
  // No agents here: the Worker chip as before.
  expect(keys(rowView(claimed(), ctx({ agents: [] })).line2)).toContain("worker");
  // Narrow rows: the dot takes the most urgent status.
  const n = rowView(claimed(), ctx({ bp: "narrow", width: 240, agents: three }));
  expect(n).toMatchObject({ workerDot: true, workerTone: "blocked" });
  expect(n.line1).toContain("workerDot");
  expect(rowView(claimed(), ctx({ bp: "narrow", width: 240 })).workerTone).toBeNull();
  // A hand-started agent on an unclaimed issue still shows.
  const free = hubIssue(12, { fields: { title: "x" } });
  expect(keys(rowView(free, ctx({ agents: [agentRow("idle")] })).line2)).toContain("agents");
  expect(rowView(free, ctx({ bp: "narrow", width: 240, agents: [agentRow("working")] }))).toMatchObject({ workerDot: true, workerTone: "working" });
  // Tight rows drop the stack where they dropped the chip, and the dot keeps its tone.
  const tight = rowView(claimed({ fields: { Priority: "P2" } }), ctx({ width: 80, progress: { done: 1, total: 3 }, agents: three }));
  expect(tight.dropped).toContain("agents");
  expect(tight).toMatchObject({ workerDot: true, workerTone: "blocked" });
  // Cards: the stack in the worker's position.
  const c = cardView(claimed(), { bp: "board", now: NOW, progress: { done: 1, total: 2 }, agents: three });
  expect(keys(c.bottom)).toEqual(["avatar", "agents", "progress"]);
  expect(c.bottom[1]).toMatchObject({ key: "agents", stack: { count: 3, urgent: "blocked" }, tip: "mbp/claude-1 · a0 needs you · a1 working · a2 idle" });
  expect(keys(cardView(claimed(), { bp: "board", now: NOW }).bottom)).toContain("worker");
});

test("the stack's tooltip starts with the claim's worker", () => {
  const rows = [agentRow("blocked", "lead", 0)];
  expect(rowView(claimed(), ctx({ agents: rows })).line2.find((p) => p.key === "agents").tip).toBe("mbp/claude-1 · a0 needs you");
  expect(cardView(claimed(), { bp: "board", now: NOW, agents: rows }).bottom.find((p) => p.key === "agents").tip).toBe("mbp/claude-1 · a0 needs you");
  expect(rowView(hubIssue(12, { fields: { title: "x" } }), ctx({ agents: rows })).line2.find((p) => p.key === "agents").tip).toBe("a0 needs you");
});

test("the 5 px dot: never working-coloured for agents that all finished", async () => {
  const { dotTone } = await import("../../mod/lib/view.js");
  expect(dotTone(null)).toBe("working"); // a claim, no agent here: as v2.5
  expect(dotTone("blocked")).toBe("blocked");
  expect(dotTone("working")).toBe("working");
  expect(dotTone("idle")).toBe("muted");
  expect(dotTone("finished")).toBe("dim");
  const done = rowView(claimed(), ctx({ bp: "narrow", width: 240, agents: [agentRow("finished", null, 0), agentRow("finished", null, 1)] }));
  expect(dotTone(done.workerTone)).toBe("dim");
});
