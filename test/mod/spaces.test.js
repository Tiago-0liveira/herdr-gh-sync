import { expect, test } from "bun:test";
import { spaceRepos, reposOf, foldersToRead, shownRow, hubPlan, spacesKey, parseHubCommand, promptAction, askAction, spaceOfRepo, scanFolders } from "../../mod/lib/spaces.js";
import { parseRegistry } from "../../mod/lib/registry.js";

const sp = (id, folder, o = {}) => ({ id, name: o.name ?? id, folder, machine: o.machine ?? null, active: !!o.active, tabs: [] });
const SPACES = [
  sp("s1", "/w/app", { name: "app", active: true }),
  sp("s2", "/w/app-wt", { name: "app 2" }),
  sp("s3", "/w/notes", { name: "notes" }),
  sp("s4", "/srv/infra", { name: "vps-infra", machine: "vps" }),
  sp("s5", "/w/lib", { name: "lib" }),
];
const REMOTES = { "/w/app": "git@github.com:tiago/app.git", "/w/app-wt": "https://github.com/tiago/app", "/w/notes": null };

test("each Space gets its repo, notRepo, otherMachine, or pending while its remote isn't read", () => {
  const rows = spaceRepos(SPACES, REMOTES);
  expect(rows[0]).toEqual({ spaceId: "s1", name: "app", kind: "repo", repo: "tiago/app", folder: "/w/app", machine: null, active: true });
  expect(rows[1]).toMatchObject({ spaceId: "s2", kind: "repo", repo: "tiago/app" });
  expect(rows[2]).toMatchObject({ spaceId: "s3", kind: "notRepo", folder: "/w/notes" });
  expect(rows[2].repo).toBeUndefined();
  expect(rows[3]).toMatchObject({ spaceId: "s4", kind: "otherMachine", machine: "vps" });
  expect(rows[4]).toMatchObject({ spaceId: "s5", kind: "pending" });
});

test("a Space with an empty folder is at home", () => {
  const rows = spaceRepos([sp("h", "")], { "/Users/me": null }, { home: "/Users/me" });
  expect(rows[0]).toMatchObject({ folder: "/Users/me", kind: "notRepo" });
});

test("a remote that isn't GitHub is not a repo", () => {
  expect(spaceRepos([sp("g", "/w/g")], { "/w/g": "git@gitlab.com:a/b.git" })[0].kind).toBe("notRepo");
});

test("foldersToRead: this Mac's folders not read yet, once each", () => {
  expect(foldersToRead([...SPACES, sp("s6", "/w/lib")], REMOTES)).toEqual(["/w/lib"]);
});

test("reposOf groups Spaces by repo, in order", () => {
  const g = reposOf(spaceRepos(SPACES, { ...REMOTES, "/w/lib": "git@github.com:tiago/lib.git" }));
  expect(g).toEqual([
    { repo: "tiago/app", spaces: [{ spaceId: "s1", name: "app", active: true }, { spaceId: "s2", name: "app 2", active: false }], folders: ["/w/app", "/w/app-wt"] },
    { repo: "tiago/lib", spaces: [{ spaceId: "s5", name: "lib", active: false }], folders: ["/w/lib"] },
  ]);
});

test("reposOf joins one repo whatever the case of its remote", () => {
  const g = reposOf(spaceRepos([sp("a", "/a"), sp("b", "/b")], { "/a": "git@github.com:Tiago/App.git", "/b": "git@github.com:tiago/app.git" }));
  expect(g.length).toBe(1);
  expect(g[0].spaces.length).toBe(2);
});

test("shownRow is the active Space's row", () => {
  expect(shownRow(spaceRepos(SPACES, REMOTES)).spaceId).toBe("s1");
  expect(shownRow([])).toBeNull();
});

test("spacesKey changes only when the Spaces, folders, machines or the shown one change", () => {
  const k = spacesKey(SPACES);
  expect(spacesKey(SPACES.map((s) => ({ ...s, tabs: [{ id: "t" }] })))).toBe(k);
  expect(spacesKey(SPACES.map((s, i) => ({ ...s, active: i === 1 })))).not.toBe(k);
  expect(spacesKey(SPACES.slice(1))).not.toBe(k);
});

const REG = parseRegistry(JSON.stringify({ repos: {
  "tiago/app": { answer: "on", port: 7420, token: "a" }, "tiago/lib": { answer: "on", port: 7421, token: "b" },
  "tiago/off": { answer: "off", port: 7422, token: "c" }, "tiago/gone": { answer: "on", port: 7423, token: "d" },
} }));

test("hubPlan starts on repos with a Space open whose hub doesn't answer", () => {
  const p = hubPlan({ open: ["tiago/app", "tiago/lib", "tiago/off", "x/new"], prevOpen: null, registry: REG, answering: { "tiago/app": true } });
  expect(p).toMatchObject({ start: ["tiago/lib"], stop: [] });
});

test("hubPlan stops an on repo when its last Space closes; nothing on first load", () => {
  const p = hubPlan({ open: ["tiago/app"], prevOpen: ["tiago/app", "tiago/gone", "tiago/off"], registry: REG, answering: { "tiago/app": true } });
  expect(p).toMatchObject({ start: [], stop: ["tiago/gone"] });
});

test("hubPlan never sends a second command for a repo with one in flight", () => {
  const p = hubPlan({ open: ["tiago/lib"], prevOpen: ["tiago/gone"], registry: REG, answering: {}, busy: new Set(["tiago/lib", "tiago/gone"]) });
  expect(p).toMatchObject({ start: [], stop: [] });
});

test("hubPlan matches repos without case", () => {
  const p = hubPlan({ open: ["Tiago/Lib"], prevOpen: ["tiago/lib"], registry: REG, answering: {} });
  expect(p).toMatchObject({ start: ["tiago/lib"], stop: [] });
});

test("toast actions travel in the command name and parse back", () => {
  expect(promptAction("tiago/app")).toEqual({ name: "herdr-gh-sync.prompt:tiago/app" });
  expect(askAction("tiago/app", "12")).toEqual({ name: "herdr-gh-sync.ask:tiago/app#12" });
  expect(parseHubCommand("prompt:tiago/app")).toEqual({ kind: "prompt", repo: "tiago/app" });
  expect(parseHubCommand("ask:tiago/app#12")).toEqual({ kind: "ask", repo: "tiago/app", issue: "12" });
  expect(parseHubCommand("open:12")).toBeNull();
  expect(parseHubCommand("prompt:")).toBeNull();
  expect(parseHubCommand(null)).toBeNull();
});

test("spaceOfRepo prefers the shown Space, else the first", () => {
  const rows = spaceRepos(SPACES, REMOTES);
  expect(spaceOfRepo(rows, "tiago/app")).toBe("s1");
  expect(spaceOfRepo(rows.map((r) => ({ ...r, active: r.spaceId === "s2" })), "TIAGO/app")).toBe("s2");
  expect(spaceOfRepo(rows, "x/y")).toBeNull();
});

test("scanFolders: one folder per Space on this Mac, for hgs repos scan", () => {
  expect(scanFolders(spaceRepos(SPACES, REMOTES))).toEqual(["/w/app", "/w/app-wt", "/w/notes", "/w/lib"]);
});

import { needsMap, applyNeedsEvent, questionToast, elsewhere } from "../../mod/lib/spaces.js";

const flag = (at, by = "claude-12") => ({ at, by, host: null, terminal: null });
const iss = (id, needsYou, comments = []) => ({ id, number: Number(id), needsYou, comments, fields: { title: `t${id}` } });

test("needsMap: flagged issues of a listing, id → flag time", () => {
  expect(needsMap([iss("1", flag("2026-11-30T10:00:00Z")), iss("2", null)])).toEqual({ "1": "2026-11-30T10:00:00Z" });
});

test("applyNeedsEvent: a new or newer flag is a new question; a cleared one leaves", () => {
  const m0 = {};
  const a = applyNeedsEvent(m0, { type: "needs_you", data: { issue: iss("1", flag("T1")) } });
  expect(a).toEqual({ map: { "1": "T1" }, asked: iss("1", flag("T1")) });
  expect(applyNeedsEvent(a.map, { type: "needs_you", data: { issue: iss("1", flag("T1")) } }).asked).toBeNull();
  expect(applyNeedsEvent(a.map, { type: "needs_you", data: { issue: iss("1", flag("T2")) } }).asked).not.toBeNull();
  expect(applyNeedsEvent(a.map, { type: "needs_you", data: { issue: iss("1", null) } })).toEqual({ map: {}, asked: null });
  expect(applyNeedsEvent(a.map, { type: "issue.updated", data: { issue: iss("1", null) } })).toEqual({ map: a.map, asked: null });
});

test("questionToast: '<session> asks in <repo>', the question's first line, and the ask action", () => {
  const q = { id: "c1", local: true, kind: "question", body: "Which DB?\nmore", createdAt: "2026-11-30T10:00:01Z" };
  const t = questionToast("tiago/lib", iss("7", flag("2026-11-30T10:00:00Z", "claude-7"), [q]));
  expect(t).toEqual({ title: "claude-7 asks in tiago/lib", body: "Which DB?", level: "warning", action: { name: "herdr-gh-sync.ask:tiago/lib#7" } });
  expect(questionToast("tiago/lib", iss("8", flag("2026-11-30T10:00:00Z"))).body).toBe("#8 t8");
});

test("elsewhere: other repos' open questions with the Space they are in", () => {
  const rows = spaceRepos(SPACES, { ...REMOTES, "/w/lib": "git@github.com:tiago/lib.git" });
  expect(elsewhere({ "tiago/app": 2, "tiago/lib": 1, "x/y": 0 }, "tiago/app", rows)).toEqual([{ repo: "tiago/lib", count: 1, space: "lib" }]);
});

test("hubPlan keeps a busy repo's last Space as open, so its stop is planned once the command ends (review I2)", () => {
  const p = hubPlan({ open: [], prevOpen: ["tiago/lib"], registry: REG, answering: {}, busy: new Set(["tiago/lib"]) });
  expect(p).toEqual({ start: [], stop: [], keep: ["tiago/lib"] });
  const after = hubPlan({ open: [], prevOpen: p.keep, registry: REG, answering: {} });
  expect(after.stop).toEqual(["tiago/lib"]);
});
