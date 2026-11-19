import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// GPUI reads a bare number in line_height() as a multiple of the font size, not pixels (shipped mods
// write "18px"). A bare 21 made the issue title 21 lines tall. UI files can't render under bun, so scan them.
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".js") ? [join(dir, e.name)] : []);

test("line_height is always given in px, never as a bare number", () => {
  const root = join(import.meta.dir, "../../mod");
  const bad = files(root).flatMap((f) => readFileSync(f, "utf8").split("\n")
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
