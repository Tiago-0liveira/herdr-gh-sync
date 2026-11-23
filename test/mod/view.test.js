import { expect, test } from "bun:test";
import { bannerView, cardView, filterBarHeight, headerView, issueView, rowView, sectionView } from "../../mod/lib/view.js";
import { hubIssue } from "./fixtures.js";

const NOW = Date.parse("2026-11-19T12:43:00Z");
const ctx = (o = {}) => ({ bp: "default", width: 340, me: "tiago", agent: null, now: NOW, ...o });
const claimed = (o = {}) => hubIssue(108, { fields: { title: "Fix the slug parser", Worker: "mbp/claude-1", Priority: "P1", Size: "M", ...o.fields }, claim: { worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T12:00:00Z", host: "mbp", terminal: "t11" }, ...o.rest });
const keys = (parts) => parts.map((p) => p.key);

test("narrow row is one line: id, worker dot, title, sync glyph", () => {
  const r = rowView(claimed(), ctx({ bp: "narrow", width: 240 }));
  expect(r.lines).toBe(1);
  expect(r.idText).toBe("#108");
  expect(r.workerDot).toBe(true);
  expect(r.title).toBe("Fix the slug parser");
  expect(r.syncGlyph).toBe("synced");
  expect(r.line2).toEqual([]);
  expect(r.avatar).toBeNull();
});

test("default row line 2 is id · Worker chip · priority · progress · Size", () => {
  const r = rowView(claimed(), ctx({ progress: { done: 2, total: 5 } }));
  expect(r.lines).toBe(2);
  expect(keys(r.line2)).toEqual(["id", "worker", "priority", "progress", "size"]);
  expect(r.line2[1]).toMatchObject({ text: "mbp/claude-1", state: "claim" });
  expect(r.line2[2]).toMatchObject({ text: "P1", p0: false });
  expect(r.line2[3]).toMatchObject({ text: "2/5", done: 2, total: 5 });
  expect(r.avatar).toEqual({ initials: null }); // unassigned: the dashed ring
});

test("the worker chip carries the live Herdr state when the claim matched an agent", () => {
  const r = rowView(claimed(), ctx({ agent: { status: "blocked", address: "t11" } }));
  expect(r.line2.find((p) => p.key === "worker").state).toBe("blocked");
});

test("a 300-character emoji title keeps id, sync glyph and error pill", () => {
  const title = "🚀".repeat(100) + "漢字".repeat(50) + "x".repeat(100);
  const i = hubIssue(7, { fields: { title, labels: ["a-very-long-label-name", "another-long-label", "third"], Priority: "P0", Size: "XL", Worker: "mbp/claude-1" }, sync: { state: "error", errors: [{ field: "assignees", message: "m", attempts: 1, firstFailedAt: "2026-11-19T12:00:00Z", nextTryAt: null, permanent: false }] } });
  for (const [bp, width] of [["narrow", 200], ["default", 300], ["wide", 460]]) {
    const r = rowView(i, ctx({ bp, width }));
    expect(r.title).toBe(title); // the title is the only part that truncates, in the UI
    expect(r.errorPill).toBe(true);
    expect(r.idText).toBe("#7");
    expect([...r.line1, ...keys(r.line2)]).toContain("id");
    expect(r.dropped).not.toContain("id");
    expect(r.dropped).not.toContain("errorPill");
  }
  const tight = rowView(i, ctx({ bp: "default", width: 300 }));
  expect(keys(tight.line2)).toContain("priority"); // P0 stays
});

test("tight default rows drop parts in order and the chip becomes a dot", () => {
  const i = claimed({ fields: { Priority: "P2" } });
  const r = rowView(i, ctx({ width: 170, progress: { done: 1, total: 3 } }));
  expect(r.dropped).toEqual(["size", "progress", "priority", "worker"]);
  expect(r.workerDot).toBe(true);
});

test("wide row: line 1 has id, title and age; line 2 adds up to two labels + n and the parent", () => {
  const i = hubIssue(12, { fields: { labels: ["bug", "chore", "ui", "x"] }, statusChangedAt: "2026-11-19T12:39:00Z" });
  const r = rowView(i, ctx({ bp: "wide", width: 1000, parent: { id: "#101", title: "Epic: search" } }));
  expect(r.line1).toEqual(["id", "title", "age", "sync"]);
  expect(r.age).toBe("4m");
  const labels = r.line2.find((p) => p.key === "labels");
  expect(labels).toMatchObject({ items: ["bug", "chore"], more: 2 });
  expect(r.line2.find((p) => p.key === "parent").text).toBe("↳ #101 Epic: search");
});

test("a hub-born issue ends line 2 with 'not on GitHub yet' and shows Pending", () => {
  const r = rowView(hubIssue("L-3", { number: null, sync: { state: "pending", matchedAt: null, pendingFields: ["create"] } }), ctx());
  expect(r.id).toBe("L-3");
  expect(r.syncGlyph).toBe("pending");
  expect(r.line2.at(-1)).toMatchObject({ key: "note", text: "not on GitHub yet" });
});

test("row avatar shows the first assignee's initials", () => {
  expect(rowView(hubIssue(1, { fields: { assignees: ["alex", "tiago"] } }), ctx()).avatar).toEqual({ initials: "AL" });
});

test("card view: meta row, title, bottom row", () => {
  const c = cardView(claimed({ fields: { labels: ["bug", "ui"] } }), ctx({ bp: "board", progress: { done: 1, total: 2 } }));
  expect(keys(c.meta)).toEqual(["id", "priority", "size", "age"]);
  expect(c.title).toBe("Fix the slug parser");
  expect(keys(c.bottom)).toEqual(["avatar", "worker", "progress", "label"]);
  expect(c.syncGlyph).toBe("synced");
});

const section = (status, count) => ({ status, color: "ORANGE", count, issues: [] });

test("folded Done shows +3 after three moved in; unfolded shows no badge", () => {
  expect(sectionView(section("Done", 11), { folded: true, doneBadge: 3 })).toMatchObject({ label: "Done", count: 11, badge: "+3", note: "11 done · show" });
  expect(sectionView(section("Done", 11), { folded: false, doneBadge: 3 }).badge).toBeNull();
  expect(sectionView(section("Done", 11), { folded: true, doneBadge: 0 }).badge).toBeNull();
  expect(sectionView(section("Ready", 2), { folded: true, doneBadge: 3 }).badge).toBeNull();
});

test("an empty unfolded section says 'No issues'", () => {
  expect(sectionView(section("Ready", 0), { folded: false }).empty).toBe("No issues");
  expect(sectionView(section("Ready", 0), { folded: true }).empty).toBeNull();
  expect(sectionView(section(null, 1), { folded: false }).label).toBe("No Status");
});

const SYNC = { lastCycle: null, nextCycleAt: null, queueLength: 0, errors: [], paused: null, running: false };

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
  const b = bannerView({ ...SYNC, queueLength: 3, paused: { since: "2026-11-19T12:20:00Z", reason: "budget", banner: "" } }, "live", 900)[0];
  expect(b.line1).toMatch(/^GitHub sync paused since \d\d:\d\d, 3 changes waiting$/);
  expect(b.line2).toBe("GitHub budget is low; edits still save to the hub and go out in order when it's back.");
});

test("under 420 px the cycle strip becomes a header dot", () => {
  const h = (o) => headerView({ view: { kind: "board" }, bp: "default", h: 900, filtersActive: 0, sync: SYNC, connection: "live", ...o });
  expect(h({}).cycle).toBe("strip");
  expect(h({ h: 419 }).cycle).toBe("dot");
  expect(h({ sync: null }).cycle).toBe("none");
});

test("header icons per breakpoint and height", () => {
  const h = (o) => headerView({ view: { kind: "board" }, bp: "default", h: 900, filtersActive: 2, sync: SYNC, connection: "live", ...o });
  expect(h({}).icons).toEqual(["filter", "plus", "settings"]);
  expect(h({}).filterCount).toBe(2);
  expect(h({ bp: "narrow" }).icons).toEqual(["search", "filter", "plus", "settings"]);
  expect(h({ bp: "wide" }).icons).toEqual(["plus", "settings"]);
  expect(h({ bp: "board" }).icons).toEqual(["agents", "plus", "settings"]);
  expect(h({ h: 250 }).icons).toEqual(["search", "filter", "plus", "settings"]);
  expect(h({ view: { kind: "issue", id: "1" } }).icons).toEqual(["back", "sync", "openBeside", "more"]);
  expect(h({ view: { kind: "issue", id: "1" }, split: true }).icons).toEqual(["sync", "more"]);
  expect(h({ view: { kind: "settings" } }).icons).toEqual(["back"]);
});

const full = () => hubIssue(1, { fields: { assignees: ["alex"], Priority: "P1", Size: "M", Estimate: 3, labels: ["bug"], Iteration: "Sprint 4", Worker: null, milestone: null, "Start date": null, "Target date": null, "Created by": "tiago" } });

test("issue view under 420 collapses the fields and shrinks the composer", () => {
  const v = issueView(full(), { bp: "default", h: 380 });
  expect(v.fieldsCollapsed).toBe(true);
  expect(v.composer).toBe("row");
  expect(issueView(full(), { bp: "default", h: 900 }).composer).toBe("full");
  expect(issueView(full(), { bp: "narrow", h: 900 }).composer).toBe("line");
});

test("notices: one per conflicted field, one per error, then the 409", () => {
  const i = full();
  i.sync = { state: "error", matchedAt: null, pendingFields: [], conflicts: [{ field: "Status", ghValue: "In review", detectedAt: "2026-11-19T12:38:00Z", commentId: 4 }], errors: [{ field: "assignees", message: "no access", attempts: 3, firstFailedAt: "2026-11-19T12:20:00Z", nextTryAt: "2026-11-19T12:46:00Z", permanent: false }] };
  const v = issueView(i, { bp: "default", h: 900, stale: { fields: ["title"] } });
  expect(v.notices.map((n) => n.kind)).toEqual(["conflict", "error", "stale"]);
  expect(v.notices[0]).toMatchObject({ field: "Status", heading: "Status: the hub's value won", commentId: 4 });
  expect(v.notices[1]).toMatchObject({ field: "assignees", heading: "Assignees didn't reach GitHub", reason: "no access" });
});

test("editing is off while the hub is unreachable", () => {
  expect(issueView(full(), { bp: "default", h: 900, connection: "unreachable" }).editable).toBe(false);
  expect(issueView(full(), { bp: "default", h: 900, connection: "live" }).editable).toBe(true);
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

test("a Done column shows its newest 5 and 'Show N more'; other columns show all", () => {
  const issues = [1, 2, 3, 4, 5, 6, 7].map((n) => hubIssue(n, { fields: { Status: "Done" }, statusChangedAt: `2026-11-19T10:0${n}:00Z` }));
  const c = columnView({ status: "Done", color: "ORANGE", count: 7, issues }, { expanded: false });
  expect(c.issues.map((i) => i.id)).toEqual(["7", "6", "5", "4", "3"]);
  expect(c.more).toBe("Show 2 more");
  expect(columnView({ status: "Done", color: "ORANGE", count: 7, issues }, { expanded: true }).issues).toHaveLength(7);
  const r = columnView({ status: "Ready", color: "BLUE", count: 7, issues }, { expanded: false });
  expect(r.issues).toHaveLength(7);
  expect(r.more).toBeNull();
  expect(columnView({ status: "Ready", color: "BLUE", count: 0, issues: [] }, {})).toMatchObject({ empty: "No issues", newLabel: "+ New in Ready" });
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
  const g = filterGroups(META, [hubIssue(1, { fields: { Worker: "mbp/claude-1" } }), hubIssue(2, { fields: { Worker: "mbp/claude-1" } }), hubIssue(3, { fields: { Worker: "vps/codex" } })], { label: "bug" });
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

import { commentView, conflictText, issueMeta } from "../../mod/lib/view.js";

const comment = (o = {}) => ({ id: 4, ghId: 9, author: "Tiago-0liveira", hubUser: null, viaHub: false, state: "posted", deleted: false, body: "hi", createdAt: "2026-11-19T12:39:00Z", updatedAt: "2026-11-19T12:39:00Z", ...o });

test("comment tags: via hub, pending, and the Overwritten by hub comment", () => {
  expect(commentView(comment(), { me: "tiago", now: NOW, conflictIds: [] })).toMatchObject({ author: "Tiago-0liveira", initials: "TI", tags: [], own: false, overwritten: false, time: "4 min ago" });
  expect(commentView(comment({ hubUser: "tiago", viaHub: true, state: "pending", ghId: null }), { me: "tiago", now: NOW, conflictIds: [] })).toMatchObject({ author: "tiago", tags: ["via hub", "pending"], own: true });
  const ow = commentView(comment({ id: 7, body: "Overwritten by hub; GitHub had:\n- Status: In review" }), { me: "tiago", now: NOW, conflictIds: [7] });
  expect(ow).toMatchObject({ author: "hub", overwritten: true, tags: ["Overwritten by hub"] });
  expect(commentView(comment({ deleted: true }), { me: "tiago", now: NOW, conflictIds: [] })).toMatchObject({ deleted: true, body: "Deleted on GitHub" });
});

test("conflict text names GitHub's value and the hub's", () => {
  const i = hubIssue(13, { fields: { Status: "Ready" } });
  expect(conflictText({ field: "Status", ghValue: "In review", detectedAt: "2026-11-19T12:38:00Z" }, i)).toMatch(/^Changed on both sides in one cycle\. GitHub had In review \(\d\d:\d\d\); the hub pushed Ready\.$/);
  expect(conflictText({ field: "labels", ghValue: [], detectedAt: "2026-11-19T12:38:00Z" }, hubIssue(1, { fields: { labels: ["bug"] } }))).toMatch(/GitHub had \(empty\) .*the hub pushed bug\./);
});

test("issue meta line: author and age, sync age, and the parent at wide", () => {
  const i = hubIssue(12, { author: "alex", createdAt: "2026-11-17T12:00:00Z" });
  expect(issueMeta(i, { bp: "default", now: NOW, parent: { id: "#101", title: "Epic" } })).toEqual({ status: "Backlog", opened: "@alex opened 2 d ago", sync: "synced 43 min ago", crumb: null });
  expect(issueMeta(i, { bp: "wide", now: NOW, parent: { id: "#101", title: "Epic" } }).crumb).toBe("sub-issue of #101 Epic");
});

test("a row's id is the issue's key, never its display text, at every width (opening it must find the issue)", () => {
  for (const [bp, width] of [["narrow", 240], ["default", 340], ["wide", 600]]) {
    const r = rowView(claimed(), ctx({ bp, width }));
    expect(r.id).toBe("108");
    expect(r.idText).toBe("#108");
  }
  expect(rowView(hubIssue("L-3", { number: null }), ctx()).id).toBe("L-3");
});

test("a card's id is the issue's key too", () => {
  expect(cardView(claimed(), ctx({ bp: "board", progress: null })).id).toBe("108");
});

import { parseSort, BOARD_SORT } from "../../mod/lib/sort.js";

test("columnView Done ignores sort", () => {
  const issues = [1, 2, 3, 4, 5, 6, 7].map((n) => hubIssue(n, { fields: { Status: "Done", Priority: n % 2 ? "P2" : "P0" }, statusChangedAt: `2026-11-19T10:0${n}:00Z` }));
  const done = { status: "Done", color: "ORANGE", count: 7, issues };
  const sort = parseSort("priority:asc");
  const c = columnView(done, { sort });
  expect(c.issues.map((i) => i.id)).toEqual(["7", "6", "5", "4", "3"]);
  expect(c.more).toBe("Show 2 more");
  expect(c.keep).toBe("newest finished");
  expect(columnView(done, { sort: BOARD_SORT }).keep).toBeNull();
  expect(columnView({ status: "Ready", color: "BLUE", count: 0, issues: [] }, { sort }).keep).toBeNull();
});

test("cardView labels the age by the time sort", () => {
  const now = Date.parse("2026-11-19T08:04:00Z");
  const age = (sort) => cardView(hubIssue(1), { now, sort: parseSort(sort) }).meta.find((p) => p.key === "age");
  expect(age("updated:desc")).toMatchObject({ text: "updated 4m", sorted: true });
  expect(age("created:asc")).toMatchObject({ text: "created 4m", sorted: true });
  expect(age("priority:asc").text.startsWith("⟶ ")).toBe(true);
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
  const i = hubIssue(7, { fields: { Status: "Ready", Worker: "tiago/lead-7" } });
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

test("filterBarHeight: the Needs you first row adds 34 only while someone needs you", () => {
  expect(filterBarHeight(500, 0)).toBe(72);
  expect(filterBarHeight(500, 1)).toBe(106);
  expect(filterBarHeight(340, 0)).toBe(102);
  expect(filterBarHeight(340, 2)).toBe(136);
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
