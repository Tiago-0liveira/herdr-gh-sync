import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// GPUI reads a bare number in line_height() as a multiple of the font size, not pixels (shipped mods
// write "18px"). A bare 21 made the issue title 21 lines tall. UI files can't render under bun, so scan them.
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".js") ? [join(dir, e.name)] : []);

test("line_height is always given in px, never as a bare number", () => {
  const root = join(import.meta.dir, "../..");
  const bad = ["mod", "mod-agents", "mod-header"].flatMap((d) => files(join(root, d))).flatMap((f) => readFileSync(f, "utf8").split("\n")
    .map((line, i) => (/\.line_height\(\s*\d/.test(line) ? `${f.slice(root.length + 1)}:${i + 1}` : null)).filter(Boolean));
  expect(bad).toEqual([]);
});

// settingsEl and issueEl start timers and fetches with cx; a call without it renders a view that never
// loads (the Board tab's Settings, 19 Nov).
test("views that start timers or fetches always get cx", () => {
  const root = join(import.meta.dir, "../../mod");
  const bad = files(root).flatMap((f) => readFileSync(f, "utf8").split("\n")
    .map((line, i) => (/this\.(settingsEl|issueEl)\(\s*s\s*,\s*[A-Za-z]+\s*\)/.test(line) ? `${f.slice(root.length + 1)}:${i + 1}` : null)).filter(Boolean));
  expect(bad).toEqual([]);
});

// openSettings() pushed the Settings view without cx.notify(), so the Board tab's gear opened Settings
// only after some other action redrew the pane (author, 19 Nov). It must take cx and redraw.
test("openSettings redraws: it takes cx, notifies, and every caller passes cx", () => {
  const root = join(import.meta.dir, "../../mod");
  const src = files(root).map((f) => [f.slice(root.length + 1), readFileSync(f, "utf8")]);
  const def = src.map(([, t]) => /\n  openSettings\((\w*)\)\s*\{([\s\S]*?)\n  \}/.exec(t)).find(Boolean);
  expect(def?.[1]).toBe("cx");
  expect(def?.[2]).toContain("cx?.notify()");
  const bare = src.flatMap(([f, t]) => t.split("\n").map((l, i) => (/this\.openSettings\(\s*\)/.test(l) ? `${f}:${i + 1}` : null)).filter(Boolean));
  expect(bare).toEqual([]);
});

// A copy learns of a pick only when it re-renders, so takePicks runs in render. A cx.spawn body runs at
// once in the render phase, and write()'s cx.notify() threw there before its PATCH: the pickers never
// applied and "Saving…" stuck (docs/bugs/2026-11-19-pickers-dont-apply.md). Picks go through afterRender.
test("picks are applied out of render: takePicks hands them to afterRender, never a bare cx.spawn", () => {
  const src = readFileSync(join(import.meta.dir, "../../mod/main.js"), "utf8");
  const body = /\n  takePicks\(cx\)\s*\{([\s\S]*?)\n  \}/.exec(src)?.[1];
  expect(body).toBeDefined();
  expect(body).toContain("afterRender(cx,");
  expect(body).not.toContain("cx.spawn(");
});

// The Needs you pulse fades an overlay with gpui's own loop; render must not notify (cx.notify throws there).
test("kit.js pulse uses loop(\"opacity\") with period 1200 and no cx.notify", () => {
  const src = readFileSync(join(import.meta.dir, "../../mod/ui/kit.js"), "utf8");
  const body = /export function pulse\(([\s\S]*?)\n\}/.exec(src)?.[0];
  expect(body).toBeDefined();
  expect(body).toMatch(/\.loop\(\s*"opacity"\s*,\s*\{[^}]*period:\s*1200/);
  expect(body).not.toContain("notify");
});

// Review chips were drawn with a null click handler (final review, 20 Nov): a chip must always be wired.
test("reviewChip is never given a null click handler", () => {
  const root = join(import.meta.dir, "../../mod");
  const bad = files(root).flatMap((f) => readFileSync(f, "utf8").split("\n")
    .map((line, i) => (/reviewChip\(\s*s\s*,\s*\w+\s*,\s*null\b/.test(line) ? `${f.slice(root.length + 1)}:${i + 1}` : null)).filter(Boolean));
  expect(bad).toEqual([]);
});

// v4 per-repo hubs (spec 2026-11-30 §5): the wiring rules main.js must keep.
test("every hub WebSocket says hello as the pane, so the hub counts Herdr as open", () => {
  for (const f of ["main.js", "keeper.js"]) {
    const src = readFileSync(join(import.meta.dir, "../../mod", f), "utf8");
    const connects = src.match(/WebSocket\.connect\(/g) ?? [];
    const pane = src.match(/helloAs\(await WebSocket\.connect\(url\), "pane"\)/g) ?? [];
    expect(connects.length).toBeGreaterThan(0);
    expect(pane.length).toBe(connects.length);
  }
});
test("the 10 s timer reads the registry (hubs.json), not config.json alone", () => {
  const src = readFileSync(join(import.meta.dir, "../../mod/main.js"), "utf8");
  expect(src).toMatch(/cx\.timer\.every\(10_000, \(cx\) => this\.loadRegistry\(cx\)\)/);
  expect(src).not.toMatch(/loadConfig\(/);
});

test("hub commands run only in the keeper (the Issues button copy), inside cx.spawn, one per repo (final review I2)", () => {
  const keeper = readFileSync(join(import.meta.dir, "../../mod/keeper.js"), "utf8");
  const main = readFileSync(join(import.meta.dir, "../../mod/main.js"), "utf8");
  const cmd = /\n  hubCommand\(kind, repo, cx[^)]*\)\s*\{([\s\S]*?)\n  \}/.exec(keeper)?.[1];
  expect(cmd).toMatch(/cx\.spawn\(async \(cx\) => \{[\s\S]*exec\("hgs", hgsArgs\[kind\]/);
  expect(cmd).toContain("this.busy.has(repo)");
  expect(main).not.toMatch(/hgsArgs\.(start|stop|restart)\(/);
  expect(main).not.toMatch(/hgsArgs\[kind\]/);
});
test("once per Herdr session lives in memory, never in persisted shared() keys (review I7)", () => {
  for (const f of ["main.js", "keeper.js", "tabs.js"]) expect(readFileSync(join(import.meta.dir, "../../mod", f), "utf8")).not.toMatch(/herdr-gh-sync\.prompted|herdr-gh-sync\.reposDialog/);
  expect(readFileSync(join(import.meta.dir, "../../mod/keeper.js"), "utf8")).toMatch(/this\.prompted = new Set\(\)/);
});
test("no timer faster than 10 s in the pane or the keeper (final review I3)", () => {
  for (const f of ["main.js", "keeper.js", "tabs.js", "boardtab.js"]) {
    const src = readFileSync(join(import.meta.dir, "../../mod", f), "utf8");
    for (const m of src.matchAll(/timer\.every\(([\d_]+)/g)) expect(Number(m[1].replace(/_/g, ""))).toBeGreaterThanOrEqual(1000);
    for (const m of src.matchAll(/timer\.every\(([\d_]+)/g)) if (f !== "main.js" && f !== "boardtab.js") expect(Number(m[1].replace(/_/g, ""))).toBeGreaterThanOrEqual(10_000);
  }
  expect(readFileSync(join(import.meta.dir, "../../mod/main.js"), "utf8")).not.toMatch(/timer\.every\(2000/);
});
test("a snapshot for another repo's hub is dropped when it lands (review I4)", () => {
  const src = readFileSync(join(import.meta.dir, "../../mod/main.js"), "utf8");
  const body = /\n  async loadSnapshot\(cx, seq\)\s*\{([\s\S]*?)\n  \}/.exec(src)?.[1];
  expect(body).toMatch(/if \(this\.cfg !== cfg\) return;\s*\n\s*this\.model\.applySnapshot/);
});
