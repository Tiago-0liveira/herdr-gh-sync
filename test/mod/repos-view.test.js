// v4 view models in view.js: the Choose repos dialog, the hub-state bodies, titles, the Project picker, and their keys.
import { expect, test } from "bun:test";
import {
  reposDialogView, reposDialogKey, reposDialogHeight, hubStateView, promptKey, repoTitle, panelTitle, boardTitleView,
  projectPickerView, pickerKey, projectChangeView, bannerView,
} from "../../mod/lib/view.js";

const at = (h, m = 0) => new Date(2026, 10, 30, h, m).getTime();
const iso = (t) => new Date(t).toISOString();
const P = (n, title, held = 0) => ({ id: `PVT_${n}`, number: n, title, statusOptions: [{ name: "Todo", color: "GRAY" }, { name: "Done", color: "PURPLE" }], held });

const SPACES = [
  { spaceId: "1", name: "api", kind: "repo", repo: "tiago/api", folder: "/c/api" },
  { spaceId: "2", name: "api-2", kind: "repo", repo: "tiago/api", folder: "/c/api2" },
  { spaceId: "3", name: "web", kind: "repo", repo: "tiago/web", folder: "/c/web" },
  { spaceId: "4", name: "lib", kind: "repo", repo: "tiago/lib", folder: "/c/lib" },
  { spaceId: "5", name: "secret", kind: "repo", repo: "corp/secret", folder: "/c/s" },
  { spaceId: "6", name: "notes", kind: "notRepo", folder: "~/notes" },
  { spaceId: "7", name: "vps-infra", kind: "otherMachine", machine: "vps", folder: "/srv" },
];
const SCAN = {
  login: "tiago", hasProjectScope: true, points: 5,
  repos: [
    { repo: "tiago/api", folders: ["/c/api", "/c/api2"], readable: true, projects: [P(4, "Roadmap", 8)], measuredPerHour: null },
    { repo: "tiago/web", folders: ["/c/web"], readable: true, projects: [P(1, "Web", 2), P(2, "Design", 5)], measuredPerHour: 120 },
    { repo: "tiago/lib", folders: ["/c/lib"], readable: true, projects: [], measuredPerHour: null },
    { repo: "corp/secret", folders: ["/c/s"], readable: false, projects: [], error: { cause: "no_access", message: "x" } },
  ],
  notRepos: ["~/notes"],
};

test("reposDialogView: rows, chips, the Project line, estimates; every repo starts off", () => {
  const v = reposDialogView({ scan: SCAN, spaces: SPACES });
  expect(v.title).toBe("Choose repos to sync");
  expect(v.subtitle).toBe("from your open Spaces");
  expect(v.lead).toBe("hgs sync shows the GitHub issues assigned to you, here in Herdr. It found 4 repos in 5 Spaces: switch on the ones you want. Spaces in the same repo share one board.");
  const [api, web, lib, secret] = v.rows;
  expect(api).toMatchObject({ repo: "tiago/api", owner: "tiago/", name: "api", chips: ["api", "api-2"], on: false, disabled: false, cursor: true });
  expect(api.project).toEqual({ kind: "one", pre: "Status columns from ", name: "Roadmap", number: "#4" });
  expect(api.estimate).toMatchObject({ text: "≈ 60–120", sub: "if turned on", muted: true });
  expect(web.project).toMatchObject({ kind: "pick", pre: "2 Projects:", post: "or pick later in the pane" });
  expect(web.project.buttons).toEqual([{ key: "1", id: "PVT_1", title: "Web", number: "#1", picked: false }, { key: "2", id: "PVT_2", title: "Design", number: "#2", picked: false }]);
  expect(web.estimate).toMatchObject({ text: "120", sub: "if turned on" });
  expect(lib.project).toEqual({ kind: "none", text: "No Project: the board shows Open, Done and Archive" });
  expect(secret).toMatchObject({ disabled: true, denied: true, estimate: { text: "–", sub: "" } });
  expect(secret.project).toEqual({ kind: "denied", text: "@tiago can't read this repo on GitHub. Ask its owner for access." });
  expect(v.cantSync).toEqual({ kicker: "Spaces that can't sync", lines: [
    { chip: "notes", text: "isn't a GitHub repo: ~/notes has no GitHub remote" },
    { chip: "vps-infra", text: "runs on another machine (vps), so this Mac can't read its folder" },
  ] });
  expect(v.total).toMatchObject({ label: "No repos on", figure: "0", pct: "0 % of your 5,000 an hour" });
  expect(v.hint).toEqual(["Change this any time in Settings.", "The lookup used 5 points."]);
  expect(v.buttons).toEqual([{ id: "rd-skip", text: "Skip for now", kind: "secondary", act: "skip", enter: true, escape: true }]);
  expect(v.scopeBanner).toBe(null);
  expect(v.note.map((p) => p.text).join("")).toBe("Each repo that is on reads your assigned issues from GitHub every 5 minutes. That spends GitHub points: about 60–120 an hour per repo, out of the 5,000 an hour your account gets. A repo nobody uses for 30 minutes goes to sleep and spends nothing. See what is used in Settings › GitHub usage");
  expect(v.note.find((p) => p.strong).text).toBe("GitHub points");
  expect(v.note.find((p) => p.link).link).toBe("usage");
  expect(v.listScrolls).toBe(false);
});

test("reposDialogView: switches and picks change the rows, the total and the buttons", () => {
  const v = reposDialogView({ scan: SCAN, spaces: SPACES, switches: { "tiago/api": true, "tiago/web": true, "corp/secret": true }, picks: { "tiago/web": "PVT_2" }, cursor: 1 });
  expect(v.rows.map((r) => r.on)).toEqual([true, true, false, false]);
  expect(v.rows[1].cursor).toBe(true);
  expect(v.rows[1].project.buttons[1].picked).toBe(true);
  expect(v.rows[0].estimate).toMatchObject({ text: "≈ 60–120", sub: "points an hour", muted: false });
  expect(v.total).toMatchObject({ label: "2 repos on", figure: "≈ 180–240", pct: "4–5 % of your 5,000 an hour" });
  expect(v.buttons).toEqual([
    { id: "rd-not-now", text: "Not now", kind: "plain", act: "skip", enter: false, escape: true },
    { id: "rd-turn-on", text: "Turn on 2 repos", kind: "primary", act: "turnOn", enter: true, escape: false },
  ]);
  expect(reposDialogView({ scan: SCAN, spaces: SPACES, switches: { "tiago/lib": true } }).buttons[1].text).toBe("Turn on 1 repo");
});

test("reposDialogView: while GitHub is asked, rows wait; five Projects or more are picked in the pane; a missing scope banner", () => {
  const asking = { login: null, hasProjectScope: null, points: null, pending: true, repos: [{ repo: "tiago/api", folders: ["/c/api"] }], notRepos: [] };
  const v = reposDialogView({ scan: asking, spaces: SPACES.slice(0, 1), switches: { "tiago/api": true } });
  expect(v.rows[0]).toMatchObject({ asking: true, disabled: true, on: false, project: { kind: "asking", text: "Asking GitHub about this repo…" }, estimate: { text: "…" } });
  expect(v.hint).toEqual(["Change this any time in Settings.", "Asking GitHub about each repo…"]);
  const many = reposDialogView({ scan: { ...SCAN, repos: [{ ...SCAN.repos[0], projects: [1, 2, 3, 4, 5].map((n) => P(n, `P${n}`)) }] }, spaces: SPACES });
  expect(many.rows[0].project).toEqual({ kind: "many", text: "5 Projects: pick in the pane" });
  const ns = reposDialogView({ scan: { ...SCAN, hasProjectScope: false }, spaces: SPACES });
  expect(ns.scopeBanner).toEqual({ line1: "Your GitHub login is missing the project scope", line2: "hgs sync needs it to read each issue's Status. Repos you turn on wait in Error until it is added.", button: { text: "Add the scope", icon: "square-terminal", argv: ["gh", "auth", "refresh", "-s", "project"] } });
  const six = reposDialogView({ scan: { ...SCAN, repos: [...SCAN.repos, ...SCAN.repos.slice(0, 2).map((r) => ({ ...r, repo: `${r.repo}2` }))] }, spaces: SPACES });
  expect(six.listScrolls).toBe(true);
  expect(reposDialogHeight(six)).toBeLessThanOrEqual(720);
  expect(reposDialogHeight(v)).toBeGreaterThan(300);
});

test("reposDialogKey: ↑↓ move, Space flips, 1–4 pick, ↵ the right button, Esc skips", () => {
  const vm = reposDialogView({ scan: SCAN, spaces: SPACES, cursor: 0 });
  expect(reposDialogKey(vm, "down")).toEqual({ cursor: 1 });
  expect(reposDialogKey(vm, "up")).toEqual({ cursor: 0 });
  expect(reposDialogKey({ ...vm, rows: vm.rows.map((r, i) => ({ ...r, cursor: i === 3 })) }, "down")).toEqual({ cursor: 3 });
  expect(reposDialogKey(vm, "space")).toEqual({ call: "toggle", args: ["tiago/api"] });
  const onSecret = reposDialogView({ scan: SCAN, spaces: SPACES, cursor: 3 });
  expect(reposDialogKey(onSecret, "space")).toBe(null); // disabled row
  const onWeb = reposDialogView({ scan: SCAN, spaces: SPACES, cursor: 1 });
  expect(reposDialogKey(onWeb, "2")).toEqual({ call: "pickProject", args: ["tiago/web", "PVT_2"] });
  expect(reposDialogKey(onWeb, "3")).toBe(null);
  expect(reposDialogKey(vm, "1")).toBe(null); // one linked: nothing to pick
  expect(reposDialogKey(vm, "enter")).toEqual({ call: "skip", args: [] });
  expect(reposDialogKey(vm, "escape")).toEqual({ call: "skip", args: [] });
  const two = reposDialogView({ scan: SCAN, spaces: SPACES, switches: { "tiago/api": true } });
  expect(reposDialogKey(two, "enter")).toEqual({ call: "turnOn", args: [] });
  expect(reposDialogKey(two, "escape")).toEqual({ call: "skip", args: [] });
  expect(reposDialogKey(vm, "x")).toBe(null);
});

test("repoTitle and panelTitle", () => {
  expect(repoTitle("tiago/api")).toEqual({ owner: "tiago/", name: "api", full: "tiago/api" });
  expect(panelTitle({ state: "live", repo: "tiago/api", openCount: 14 })).toEqual({ title: { owner: "tiago/", name: "api", full: "tiago/api" }, subtitle: "· 14 open", boardButton: true });
  expect(panelTitle({ state: "new", repo: "tiago/api" })).toMatchObject({ subtitle: "· not synced", boardButton: false });
  expect(panelTitle({ state: "off", repo: "tiago/api" }).subtitle).toBe("· off");
  expect(panelTitle({ state: "never", repo: "tiago/api" }).subtitle).toBe("· off");
  expect(panelTitle({ state: "error", repo: "tiago/api", hasStored: false }).subtitle).toBe("· error");
  expect(panelTitle({ state: "error", repo: "tiago/api", hasStored: true, openCount: 3 })).toMatchObject({ subtitle: "· 3 open", boardButton: true });
  expect(panelTitle({ state: "notRepo" })).toEqual({ title: "Issues", subtitle: null, boardButton: false });
  expect(panelTitle({ state: "otherMachine" }).title).toBe("Issues");
});

test("boardTitleView: the Project or none, and the GitHub button", () => {
  expect(boardTitleView({ repo: "tiago/api", project: { id: "P", number: 4, title: "Roadmap" }, openCount: 14 })).toEqual({ title: { owner: "tiago/", name: "api", full: "tiago/api" }, count: "Roadmap · 14 open", github: "Project on GitHub" });
  expect(boardTitleView({ repo: "tiago/api", project: "none", openCount: 9 })).toMatchObject({ count: "No Project · 9 open", github: "Issues on GitHub" });
  expect(boardTitleView({ repo: "tiago/api", project: null, openCount: 9, picking: true })).toMatchObject({ count: "no Project yet · 9 open", github: "Issues on GitHub" });
  expect(boardTitleView({ repo: "tiago/api", state: "off" })).toMatchObject({ count: "off", github: null });
});

test("hubStateView: the New repo prompt", () => {
  const v = hubStateView({ state: "new", repo: "tiago/api", spaces: ["api", "api-2"], project: [P(4, "Roadmap")] });
  expect(v).toMatchObject({ kind: "prompt", icon: "issues", heading: "Turn on hgs sync for tiago/api?", text: "This Space is in a repo that isn't synced yet. Turn it on to see the issues assigned to you, here and in a Board tab." });
  expect(v.facts).toEqual([{ label: "Spaces", chips: ["api", "api-2"] }, { label: "Project", text: "Roadmap" }]);
  expect(v.note.map((p) => p.text).join("")).toBe("Syncing reads GitHub every 5 minutes and spends GitHub points: about 60–120 an hour, of the 5,000 an hour your account gets. See usage in Settings");
  expect(v.buttons).toEqual([{ id: "hs-on", text: "Turn on", kind: "primary", act: "turnOn", hint: "↵" }, { id: "hs-not-now", text: "Not now", kind: "secondary", act: "notNow" }]);
  expect(v.under).toEqual({ id: "hs-never", text: "Never for this repo", kind: "plain", act: "never" });
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: undefined }).facts[1]).toEqual({ label: "Project", asking: true, text: "asking GitHub…" });
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: [P(1, "A"), P(2, "B")] }).facts[1].text).toBe("2 linked, you pick after the first fetch");
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: [] }).facts[1].text).toBe("none: Open, Done and Archive");
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: { id: "x", number: 2, title: "Saved" } }).facts[1].text).toBe("Saved");
});

test("hubStateView: off, never, not a repo, another machine", () => {
  expect(hubStateView({ state: "off", repo: "tiago/api" })).toMatchObject({ kind: "off", icon: "power", heading: "hgs sync is off for this repo",
    text: "Turn it on to see the issues assigned to you. It reads GitHub every 5 minutes: about 60–120 points an hour, of your 5,000.", buttons: [{ id: "hs-on", text: "Turn on", kind: "secondary", act: "turnOn" }] });
  expect(hubStateView({ state: "never", repo: "tiago/api" })).toMatchObject({ kind: "never", icon: "power", heading: "hgs sync is off for this repo",
    text: "You chose never to be asked about tiago/api. It can be turned on in Settings › GitHub usage.", buttons: [{ id: "hs-settings", text: "Open Settings", kind: "plain", act: "openSettings", tab: "usage" }] });
  expect(hubStateView({ state: "notRepo", folder: "~/notes" })).toEqual({ kind: "notRepo", icon: "circle-slash", heading: "This Space isn't a GitHub repo",
    text: "hgs sync follows the Space's folder, and ~/notes has no GitHub remote. There are no issues to show here.", buttons: [] });
  expect(hubStateView({ state: "otherMachine", machine: "vps" })).toEqual({ kind: "otherMachine", icon: "server", heading: "This Space runs on vps",
    text: "hgs sync reads Spaces on this Mac only. Open the repo in a Space here to see its issues.", buttons: [] });
});

test("hubStateView: error and starting are centered only with nothing stored; else the board shows", () => {
  const e = hubStateView({ state: "error", repo: "tiago/api", error: { cause: "no_access" }, login: "tiago" });
  expect(e).toMatchObject({ kind: "error", icon: "key", iconTone: "blocked", heading: "Can't read tiago/api" });
  expect(e.buttons.map((b) => b.act)).toEqual(["retry", "terminal"]);
  expect(hubStateView({ state: "error", repo: "r", error: { cause: "no_access" }, hasStored: true })).toEqual({ kind: null });
  expect(hubStateView({ state: "starting", repo: "r" })).toEqual({ kind: "starting" });
  expect(hubStateView({ state: "starting", repo: "r", hasStored: true })).toEqual({ kind: null });
  for (const s of ["live", "asleep", "waking", "paused"]) expect(hubStateView({ state: s, repo: "r" })).toEqual({ kind: null });
});

test("promptKey: ↵ turns on, Esc is Not now in the prompt; ↵ turns on when Off", () => {
  expect(promptKey("new", "enter")).toBe("turnOn");
  expect(promptKey("new", "escape")).toBe("notNow");
  expect(promptKey("off", "enter")).toBe("turnOn");
  expect(promptKey("off", "escape")).toBe(null);
  expect(promptKey("never", "enter")).toBe(null);
  expect(promptKey("live", "enter")).toBe(null);
});

test("projectPickerView: most of your issues first, numbers, the selection and saving", () => {
  const ps = [P(1, "Web", 2), P(4, "Roadmap", 8)];
  const v = projectPickerView({ repo: "tiago/api", projects: ps, total: 9, cursor: 0 });
  expect(v.head).toBe("tiago/api has 2 Projects");
  expect(v.text).toBe("Pick the one whose Status gives this board its columns. You are asked once; change it later in Settings › This repo.");
  expect(v.buttons.map((b) => [b.key, b.title, b.number, b.count, b.selected])).toEqual([["1", "Roadmap", "#4", "8 of your 9 issues", true], ["2", "Web", "#1", "2 of your 9 issues", false]]);
  expect(v.buttons[0].options).toEqual([{ name: "Todo", color: "GRAY" }, { name: "Done", color: "PURPLE" }]);
  expect(v.buttons[0].value).toEqual({ id: "PVT_4", number: 4, title: "Roadmap" });
  expect(v.none).toEqual({ text: "Use no Project: Open, Done and Archive", selected: false });
  expect(v.scroll).toBe(false);
  expect(projectPickerView({ repo: "r", projects: ps, saving: "PVT_1" }).buttons[1].saving).toBe(true);
  expect(projectPickerView({ repo: "r", projects: ps, gone: true }).head).toBe("The Project this board used is gone");
  expect(projectPickerView({ repo: "r", projects: [1, 2, 3, 4, 5].map((n) => P(n, `P${n}`)) }).scroll).toBe(true);
});

test("pickerKey: 1–9 pick, ↑↓ move over the Projects and Use no Project, ↵ picks", () => {
  const v = projectPickerView({ repo: "r", projects: [P(1, "A", 3), P(2, "B", 1)], cursor: 0 });
  expect(pickerKey(v, "2")).toEqual({ pick: { id: "PVT_2", number: 2, title: "B" } });
  expect(pickerKey(v, "3")).toBe(null);
  expect(pickerKey(v, "down")).toEqual({ cursor: 1 });
  expect(pickerKey(projectPickerView({ repo: "r", projects: [P(1, "A")], cursor: 1 }), "down")).toEqual({ cursor: 1 });
  expect(pickerKey(v, "up")).toEqual({ cursor: 0 });
  expect(pickerKey(v, "enter")).toEqual({ pick: { id: "PVT_1", number: 1, title: "A" } });
  expect(pickerKey(projectPickerView({ repo: "r", projects: [P(1, "A")], cursor: 1 }), "enter")).toEqual({ pick: "none" });
  expect(pickerKey(projectPickerView({ repo: "r", projects: [P(1, "A")], cursor: -1 }), "enter")).toBe(null);
  expect(pickerKey(v, "x")).toBe(null);
});

test("projectChangeView: the Settings › This repo popup", () => {
  const v = projectChangeView({ repo: "tiago/api", projects: [P(4, "Roadmap", 8)], current: { id: "PVT_4" }, total: 9 });
  expect(v.title).toBe("Project for tiago/api");
  expect(v.rows).toEqual([{ id: "PVT_4", title: "Roadmap", sub: "#4 · 8 of your 9 issues", on: true, value: { id: "PVT_4", number: 4, title: "Roadmap" } }]);
  expect(v.none).toEqual({ title: "No Project", sub: "Open, Done and Archive", on: false, value: "none" });
  expect(v.width).toBe(300);
  expect(v.height).toBe(10 + 30 + 44 + 9 + 44);
  expect(projectChangeView({ repo: "r", projects: [], current: "none" }).none.on).toBe(true);
});

test("bannerView: v4 paused words with numbers and the GitHub usage link; an error banner over a stored board", () => {
  const sync = { state: "paused", pausedUntil: iso(at(16)), lastCycle: { finishedAt: iso(at(15, 42)) }, account: { limit: 5000, remaining: 480 }, paused: { since: iso(at(15, 42)), reason: "budget" } };
  const [p] = bannerView(sync, "live", 600, { hub: { state: "paused" }, login: "tiago" });
  expect(p).toMatchObject({ kind: "paused", oneLine: false, line1: "GitHub points are low: hubs paused until 16:00", line2: "@tiago has 480 of 5,000 left this hour. The board shows what it had at 15:42. Needs you and local notes still work.", link: { text: "GitHub usage", tab: "usage" } });
  const err = { state: "error", stateSince: iso(at(15, 17)), error: { cause: "no_project_scope" }, lastCycle: { finishedAt: iso(at(15, 12)) } };
  const [e] = bannerView(err, "live", 600, { hub: { state: "error", error: err.error }, repo: "tiago/api", hasStored: true });
  expect(e).toMatchObject({ kind: "error", icon: "key", line1: "The GitHub login lacks the project scope", line2: "The hub needs it to read each issue's Status. The board shows the copy from 15:12 until it is added.", button: { text: "Add the scope", act: "terminal" } });
  // v3 callers (no hub) are unchanged
  expect(bannerView({ paused: { since: iso(at(15)), reason: "budget" } }, "live", 600)[0].line1).toBe("GitHub fetch paused since 15:00");
});

test("reposDialogView: F1's inputs: no scan yet (local groups), a scan error, busy", () => {
  const local = [{ repo: "tiago/api", spaces: [{ name: "api" }, { name: "api-2" }] }];
  const v = reposDialogView({ scan: null, local, rows: SPACES });
  expect(v.rows[0]).toMatchObject({ repo: "tiago/api", chips: ["api", "api-2"], asking: true, disabled: true });
  expect(v.cantSync.lines).toHaveLength(2);
  const e = reposDialogView({ scan: null, local, rows: SPACES, error: "Couldn't run hgs" });
  expect(e.rows[0].project).toEqual({ kind: "failed", text: "Couldn't ask GitHub about this repo." });
  expect(e.hint[1]).toBe("Couldn't run hgs");
  expect(e.retry).toBe(true);
  const b = reposDialogView({ scan: SCAN, spaces: SPACES, switches: { "tiago/api": true }, busy: true });
  expect(b.buttons[1]).toMatchObject({ text: "Turning on…", disabled: true });
});

test("hubStateView: F1's lookup (null while asking) wins over the saved project; error cause start", () => {
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: null, lookup: null }).facts[1]).toMatchObject({ asking: true });
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: null, lookup: { readable: true, projects: [P(1, "A"), P(2, "B")] } }).facts[1].text).toBe("2 linked, you pick after the first fetch");
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: null, lookup: { error: { cause: "other" } } }).facts[1].text).toBe("couldn't ask GitHub");
  expect(hubStateView({ state: "new", repo: "r", spaces: [], project: null, lookup: { readable: false, projects: [] } }).facts[1].text).toBe("this login can't read it");
  expect(hubStateView({ state: "new", repo: "r", busy: true }).buttons[0]).toMatchObject({ text: "Turning on…", disabled: true });
  expect(hubStateView({ state: "error", repo: "r", error: { cause: "start", message: "port 7423 is already in use" } }).heading).toBe("The hub for this repo didn't start");
});

test("projectPickerView: saving true marks the button under the cursor", () => {
  const v = projectPickerView({ repo: "r", projects: [P(1, "A", 3), P(2, "B", 1)], cursor: 1, saving: true });
  expect(v.buttons.map((b) => b.saving)).toEqual([false, true]);
});
