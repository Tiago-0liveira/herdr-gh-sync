import { expect, test } from "bun:test";
import themesJson from "../../docs/herdr-themes.json";
import { labelStyle, labelColors, blend } from "../../mod/lib/labels.js";
import { contrast } from "../../mod/lib/tokens.js";

const themes = themesJson.themes;
const COLORS = ["d73a4a", "0e8a16", "fbca04", "ffffff", "000000"];

for (const th of themes) {
  const t = th.colors, win98 = th.name === "win98";
  const B = win98 ? t.input : t.background;
  const colors = [...COLORS, B.slice(1, 7)];
  test(`${th.name}: label text reads at 4.5:1 or better over its fill, for every test color`, () => {
    for (const c of colors) {
      const st = labelStyle(t, c, { win98 });
      expect(st.text).toBe(t.foreground);
      const under = st.bg ? blend(st.bg, B) : B;
      expect(contrast(st.text, under)).toBeGreaterThanOrEqual(4.5);
    }
  });
  if (!win98) test(`${th.name}: a ring shows exactly when the color's contrast with the background is below 1.8`, () => {
    for (const c of colors) {
      const st = labelStyle(t, c, {});
      const low = contrast(`#${c}`, B) < 1.8;
      expect(st.ring).toBe(low ? t.input : null);
      expect(st.square).toBe(false);
    }
  });
}

test("dark themes tint 22 %, light ones 16 %, and the dot is the solid color", () => {
  const g = themes.find((x) => x.name === "graphite").colors, p = themes.find((x) => x.name === "paper").colors;
  expect(labelStyle(g, "d73a4a").bg).toBe("#d73a4a38");
  expect(labelStyle(p, "d73a4a").bg).toBe("#d73a4a29");
  expect(labelStyle(g, "#D73A4A").dot).toBe("#d73a4a");
  expect(labelStyle(p, "d73a4a", { dark: true }).bg).toBe("#d73a4a38");
});

test("the background itself, white on paper and black on a dark theme get the ring", () => {
  const g = themes.find((x) => x.name === "graphite").colors, p = themes.find((x) => x.name === "paper").colors;
  const atom = themes.find((x) => x.name === "atom-one-dark").colors;
  expect(labelStyle(p, "ffffff").ring).toBe(p.input);
  expect(labelStyle(g, "000000").ring).toBe(g.input);
  expect(labelStyle(atom, atom.background.slice(1)).ring).toBe(atom.input);
  expect(labelStyle(g, "d73a4a").ring).toBeNull();
});

test("win98: outlined in border, square, no fill; the navy selected row uses accent_foreground", () => {
  const w = themes.find((x) => x.name === "win98").colors;
  expect(labelStyle(w, "d73a4a", { win98: true })).toEqual({ bg: null, dot: "#d73a4a", text: w.foreground, ring: w.border, square: true });
  const sel = labelStyle(w, "d73a4a", { win98: true, selected: true });
  expect(sel.text).toBe(w.accent_foreground);
  expect(sel.ring).toBe(w.accent_foreground);
});

test("an unknown or missing color falls back to the dim token", () => {
  const g = themes.find((x) => x.name === "graphite").colors;
  expect(labelStyle(g, null).dot).toBe(g.dim);
  expect(labelStyle(g, "zz").dot).toBe(g.dim);
});

test("labelColors maps GET /labels (or /meta's labelColors) to name → hex", () => {
  expect(labelColors([{ name: "bug", color: "d73a4a", description: null }])).toEqual({ bug: "d73a4a" });
  expect(labelColors({ bug: "d73a4a" })).toEqual({ bug: "d73a4a" });
  expect(labelColors(null)).toEqual({});
});
