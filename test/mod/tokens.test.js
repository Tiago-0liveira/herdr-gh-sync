import { expect, test } from "bun:test";
import themesJson from "../../docs/herdr-themes.json";
import { agentStateColor, alpha, contrast, isWin98, mix, roles, statusColor, syncStyle } from "../../mod/lib/tokens.js";

const themes = themesJson.themes;
const by = (n) => themes.find((t) => t.name === n).colors;
const graphite = by("graphite"), win98 = by("win98"), paper = by("paper");

test("the six shipped themes are all here", () => {
  expect(themes.map((t) => t.name).sort()).toEqual(["atom-one-dark", "graphite", "ink", "moss", "paper", "win98"]);
});

for (const th of themes) {
  test(`${th.name}: every role is a hex color`, () => {
    const r = roles(th.colors, th.name === "win98");
    expect(Object.keys(r).length).toBe(24);
    for (const c of Object.values(r)) expect(c).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
  });
  test(`${th.name}: foreground on paneBg is at least 4.5:1`, () => {
    const r = roles(th.colors, th.name === "win98");
    expect(contrast(r.text, r.paneBg)).toBeGreaterThanOrEqual(4.5);
  });
}

test("win98 pane background is surface, never background", () => {
  expect(roles(win98, true).paneBg).toBe(win98.surface);
  expect(roles(win98, true).paneBg).not.toBe(win98.background);
  expect(roles(graphite, false).paneBg).toBe(graphite.background);
});

test("win98 secondary text is muted; P0 is ansi1; working text is ansi3; selection is accent", () => {
  const r = roles(win98, true);
  expect(r.sec).toBe(win98.muted);
  expect(r.p0).toBe(win98.ansi1);
  expect(r.errorText).toBe(win98.ansi1);
  expect(r.workingText).toBe(win98.ansi3);
  expect(r.selectedBg).toBe(win98.accent);
  expect(r.selectedFg).toBe(win98.accent_foreground);
  expect(r.listWell).toBe(win98.input);
  const g = roles(graphite, false);
  expect(g.sec).toBe(graphite.dim);
  expect(g.p0).toBe(graphite.blocked);
  expect(g.selectedBg).toBe(graphite.selected);
});

test("ORANGE is the RGB average of ansi1 and ansi3", () => {
  expect(statusColor(graphite, "ORANGE")).toBe(mix(graphite.ansi1, graphite.ansi3));
  expect(mix("#000000", "#ffffff")).toBe("#808080");
  expect(mix("#dc8c95", "#d8be87")).toBe("#daa58e");
});

test("status colors follow the GitHub color, unknown is ansi8", () => {
  expect(statusColor(graphite, "GREEN")).toBe(graphite.ansi2);
  expect(statusColor(graphite, "BLUE")).toBe(graphite.ansi4);
  expect(statusColor(graphite, "YELLOW")).toBe(graphite.ansi3);
  expect(statusColor(graphite, "PURPLE")).toBe(graphite.ansi5);
  expect(statusColor(graphite, "RED")).toBe(graphite.ansi1);
  expect(statusColor(graphite, "PINK")).toBe(graphite.ansi9);
  expect(statusColor(graphite, "GRAY")).toBe(graphite.ansi8);
  expect(statusColor(graphite, "TEAL")).toBe(graphite.ansi8);
  expect(statusColor(graphite, undefined)).toBe(graphite.ansi8);
});

test("alpha appends two digits and never doubles a 9-digit token", () => {
  expect(alpha("#e5c07b", 16)).toBe("#e5c07b29");
  expect(alpha("#ffffff26", 16)).toHaveLength(9);
  expect(alpha("#ffffff26", 50)).toBe("#ffffff13");
  expect(alpha("#E5C07B", 100)).toBe("#E5C07Bff");
});

test("sync styles: synced dim check, pending accent clock, conflict working compare, error blocked pill", () => {
  expect(syncStyle(graphite, "synced")).toEqual({ glyph: "check", pill: false, color: graphite.dim, badgeBg: graphite.hover, badgeFg: graphite.muted, label: "Synced" });
  expect(syncStyle(graphite, "pending")).toEqual({ glyph: "clock", pill: false, color: graphite.accent, badgeBg: alpha(graphite.accent, 16), badgeFg: graphite.accent, label: "Pending" });
  expect(syncStyle(graphite, "conflict")).toEqual({ glyph: "git-compare", pill: false, color: graphite.working, badgeBg: alpha(graphite.working, 16), badgeFg: graphite.working, label: "Conflict" });
  expect(syncStyle(graphite, "error")).toEqual({ glyph: "!", pill: true, color: graphite.blocked, badgeBg: alpha(graphite.blocked, 16), badgeFg: graphite.blocked, label: "! Error" });
});

test("win98 sync text uses ansi1 / ansi3 / muted", () => {
  expect(syncStyle(win98, "error", true).badgeFg).toBe(win98.ansi1);
  expect(syncStyle(win98, "conflict", true).color).toBe(win98.ansi3);
  expect(syncStyle(win98, "synced", true).color).toBe(win98.muted);
});

test("isWin98 by layout name or theme name", () => {
  expect(isWin98({ layoutName: "win98", themeName: "graphite" })).toBe(true);
  expect(isWin98({ layoutName: "main", themeName: "win98" })).toBe(true);
  expect(isWin98({ layoutName: "main", themeName: "paper" })).toBe(false);
  expect(isWin98({})).toBe(false);
});

test("agent state colors are Herdr's own; a bare claim is working", () => {
  expect(agentStateColor(paper, "working")).toBe(paper.working);
  expect(agentStateColor(paper, "blocked")).toBe(paper.blocked);
  expect(agentStateColor(paper, "done")).toBe(paper.done);
  expect(agentStateColor(paper, "idle")).toBe(paper.idle);
  expect(agentStateColor(paper, "claim")).toBe(paper.working);
});
