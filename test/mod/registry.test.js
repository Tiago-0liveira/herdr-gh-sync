import { expect, test } from "bun:test";
import { parseRegistry, registryPath, hubOf, hubsToShow, legacyHub, personalKey, sameHub, DEFAULT_SLEEP_MIN } from "../../mod/lib/registry.js";

const REG = JSON.stringify({
  version: 1, sleepAfterMin: 20,
  repos: {
    "tiago/app": { answer: "on", repoId: "R_1", port: 7420, dbPath: "/x", token: "hgs_a", project: null, answeredAt: "2026-11-30T10:00:00Z" },
    "tiago/old": { answer: "off", repoId: null, port: 7421, dbPath: "/y", token: "hgs_b", project: "none" },
    "tiago/nope": { answer: "never", port: 7422, token: "hgs_c", project: { id: "PVT_1", number: 4, title: "Road" } },
    "bad": { answer: "on", port: 7423, token: "t" },
    "tiago/weird": { answer: "maybe", port: "x", token: 3 },
  },
});

test("the registry path is under ~/.config/herdr-gh-sync", () => {
  expect(registryPath("/Users/me")).toBe("/Users/me/.config/herdr-gh-sync/hubs.json");
});

test("no file means no registry (first run)", () => {
  expect(parseRegistry(null)).toEqual({ exists: false, sleepAfterMin: DEFAULT_SLEEP_MIN, repos: {} });
  expect(parseRegistry("")).toEqual({ exists: false, sleepAfterMin: DEFAULT_SLEEP_MIN, repos: {} });
});

test("a file that doesn't parse still exists (no first-run dialog over it), with no repos", () => {
  expect(parseRegistry("{oops")).toEqual({ exists: true, sleepAfterMin: DEFAULT_SLEEP_MIN, repos: {}, broken: true });
});

test("repos keep answer, port, token, project and repoId; malformed entries are cleaned", () => {
  const r = parseRegistry(REG);
  expect(r.exists).toBe(true);
  expect(r.sleepAfterMin).toBe(20);
  expect(r.repos["tiago/app"]).toEqual({ answer: "on", port: 7420, token: "hgs_a", project: null, repoId: "R_1" });
  expect(r.repos["tiago/old"].project).toBe("none");
  expect(r.repos["tiago/nope"].project).toEqual({ id: "PVT_1", number: 4, title: "Road" });
  expect(r.repos.bad).toBeUndefined(); // not owner/name
  expect(r.repos["tiago/weird"]).toEqual({ answer: null, port: null, token: null, project: null, repoId: null });
});

test("sleepAfterMin falls back to 30 when missing or odd; 0 means never", () => {
  expect(parseRegistry(JSON.stringify({ repos: {} })).sleepAfterMin).toBe(30);
  expect(parseRegistry(JSON.stringify({ sleepAfterMin: -1, repos: {} })).sleepAfterMin).toBe(30);
  expect(parseRegistry(JSON.stringify({ sleepAfterMin: 0, repos: {} })).sleepAfterMin).toBe(0);
});

test("hubOf: an on repo with a port and token gives its local URL; anything else is null", () => {
  const r = parseRegistry(REG);
  expect(hubOf(r, "tiago/app")).toEqual({ repo: "tiago/app", hubUrl: "http://127.0.0.1:7420", token: "hgs_a" });
  expect(hubOf(r, "Tiago/App")).toEqual({ repo: "tiago/app", hubUrl: "http://127.0.0.1:7420", token: "hgs_a" }); // case-insensitive
  expect(hubOf(r, "tiago/old")).toBeNull();
  expect(hubOf(r, "tiago/weird")).toBeNull();
  expect(hubOf(r, "x/y")).toBeNull();
  expect(hubOf(r, null)).toBeNull();
});

test("hubsToShow: on repos with a Space open, in the order given", () => {
  const r = parseRegistry(REG);
  expect(hubsToShow(r, ["tiago/old", "tiago/app", "x/y"]).map((h) => h.repo)).toEqual(["tiago/app"]);
});

test("legacy: no registry but config.json → one hub without a repo; with a registry, never", () => {
  const cfg = { hubUrl: "http://127.0.0.1:7417", token: "t" };
  expect(legacyHub(parseRegistry(null), cfg)).toEqual({ repo: null, hubUrl: "http://127.0.0.1:7417", token: "t", legacy: true });
  expect(legacyHub(parseRegistry(REG), cfg)).toBeNull();
  expect(legacyHub(parseRegistry(null), null)).toBeNull();
});

test("shared keys are per repo and person, not per hub URL", () => {
  expect(personalKey("filters", "tiago/app", "tiago")).toBe("herdr-gh-sync.filters/tiago/app/tiago");
  expect(personalKey("sort", null, null)).toBe("herdr-gh-sync.sort//");
});

test("sameHub compares URL and token", () => {
  const a = { repo: "a/b", hubUrl: "http://127.0.0.1:7420", token: "t" };
  expect(sameHub(a, { ...a })).toBe(true);
  expect(sameHub(a, { ...a, token: "u" })).toBe(false);
  expect(sameHub(a, null)).toBe(false);
  expect(sameHub(null, null)).toBe(true);
});

import { dialogSwitches, dialogAnswers } from "../../mod/lib/registry.js";

const ROWS = [
  { repo: "a/on", readable: true, answer: "on" }, { repo: "a/new", readable: true, answer: null },
  { repo: "a/never", readable: true, answer: "never" }, { repo: "a/off", readable: true, answer: "off" },
  { repo: "a/denied", readable: false, answer: null },
];

test("Choose repos: switches start from each repo's answer; a flip by hand wins (review I3)", () => {
  expect(dialogSwitches(ROWS, {})).toEqual({ "a/on": true });
  expect(dialogSwitches(ROWS, { "a/on": false, "a/new": true })).toEqual({ "a/new": true });
});

test("Skip / Not now / Esc save off only for repos with no answer yet", () => {
  expect(dialogAnswers({ rows: ROWS, switches: dialogSwitches(ROWS, {}), turnOn: false })).toEqual([
    { repo: "a/new", answer: "off", project: null }, { repo: "a/denied", answer: "off", project: null },
  ]);
});

test("Turn on writes only what changed: new repos (on or off), flipped ones, and a picked Project", () => {
  const sw = dialogSwitches(ROWS, { "a/new": true, "a/off": true });
  expect(dialogAnswers({ rows: ROWS, switches: sw, turnOn: true, picks: { "a/new": "PVT_1" } })).toEqual([
    { repo: "a/new", answer: "on", project: "PVT_1" }, { repo: "a/off", answer: "on", project: null }, { repo: "a/denied", answer: "off", project: null },
  ]);
  const off = dialogSwitches(ROWS, { "a/on": false });
  expect(dialogAnswers({ rows: ROWS, switches: off, turnOn: true })).toContainEqual({ repo: "a/on", answer: "off", project: null });
  expect(dialogAnswers({ rows: ROWS, switches: dialogSwitches(ROWS, {}), turnOn: true, picks: { "a/on": "PVT_2" } })).toContainEqual({ repo: "a/on", answer: "on", project: "PVT_2" });
});

import { legacyKeyMoves, PERSONAL_KEYS } from "../../mod/lib/registry.js";
test("saved per-person settings move from the old hub-URL keys to the repo keys, once, never over new ones (final review M13)", () => {
  const store = { "herdr-gh-sync.filters/http://127.0.0.1:7417/tiago": { label: ["bug"] }, "herdr-gh-sync.sort/http://127.0.0.1:7417/tiago": "updated:desc", "herdr-gh-sync.sort/a/b/tiago": "board" };
  const moves = legacyKeyMoves({ names: ["filters", "sort", "boardView"], legacyUrl: "http://127.0.0.1:7417", repo: "a/b", me: "tiago", read: (k) => store[k] });
  expect(moves).toEqual([{ key: "herdr-gh-sync.filters/a/b/tiago", value: { label: ["bug"] } }]);
  expect(PERSONAL_KEYS).toContain("tableLayout");
});
