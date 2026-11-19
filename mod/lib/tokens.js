// Semantic roles → theme() tokens (pane-design.md §3, §12). Pure: takes the theme object.

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** A token plus an alpha percentage. A 9-digit token keeps its own alpha, multiplied. */
export function alpha(color, pct) {
  if (color.length === 9) return color.slice(0, 7) + hex2(parseInt(color.slice(7), 16) * pct / 100);
  return color + hex2(255 * pct / 100);
}

const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

/** The 50/50 RGB average of two tokens (their alpha is ignored). */
export function mix(a, b) {
  const x = rgb(a), y = rgb(b);
  return "#" + x.map((v, i) => hex2((v + y[i]) / 2)).join("");
}

/** WCAG contrast ratio of two opaque colors. */
export function contrast(a, b) {
  const lum = (c) => {
    const [r, g, bl] = rgb(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

export function isWin98({ layoutName, themeName } = {}) {
  return layoutName === "win98" || themeName === "win98";
}

export function roles(t, win98) {
  return {
    paneBg: win98 ? t.surface : t.background,
    listWell: win98 ? t.input : t.background,
    rowHover: t.hover,
    selectedBg: win98 ? t.accent : t.selected,
    selectedFg: win98 ? t.accent_foreground : t.foreground,
    divider: t.border,
    inputBorder: t.input,
    inputFocus: t.accent,
    text: t.foreground,
    textMuted: t.muted,
    sec: win98 ? t.muted : t.dim,
    popoverBg: t.popover,
    columnWell: win98 ? t.input : t.canvas,
    cardBg: win98 ? t.input : t.background,
    cardBorder: t.border,
    cardSelected: t.accent,
    avatarBg: t.raised,
    avatarFg: t.muted,
    primaryBg: t.solid,
    primaryFg: t.solid_foreground,
    secondaryBg: win98 ? t.surface : t.background,
    p0: win98 ? t.ansi1 : t.blocked,
    workingText: win98 ? t.ansi3 : t.working,
    errorText: win98 ? t.ansi1 : t.blocked,
  };
}

const STATUS = { GREEN: "ansi2", BLUE: "ansi4", YELLOW: "ansi3", PURPLE: "ansi5", RED: "ansi1", PINK: "ansi9", GRAY: "ansi8" };

/** A Status option's color from its GitHub color name. */
export function statusColor(t, ghColor) {
  if (ghColor === "ORANGE") return mix(t.ansi1, t.ansi3);
  return t[STATUS[ghColor] ?? "ansi8"];
}

/** Glyph and badge colors for an issue's sync state (§3 "Sync state"). */
export function syncStyle(t, state, win98 = false) {
  const working = win98 ? t.ansi3 : t.working, blocked = win98 ? t.ansi1 : t.blocked;
  switch (state) {
    case "pending": return { glyph: "clock", pill: false, color: t.accent, badgeBg: alpha(t.accent, 16), badgeFg: t.accent, label: "Pending" };
    case "conflict": return { glyph: "git-compare", pill: false, color: working, badgeBg: alpha(t.working, 16), badgeFg: working, label: "Conflict" };
    case "error": return { glyph: "!", pill: true, color: blocked, badgeBg: alpha(t.blocked, 16), badgeFg: blocked, label: "! Error" };
    default: return { glyph: "check", pill: false, color: win98 ? t.muted : t.dim, badgeBg: t.hover, badgeFg: t.muted, label: "Synced" };
  }
}

/** Herdr's own agent colors; a claim with no live agent shows as working. */
export function agentStateColor(t, status) {
  return t[status === "claim" ? "working" : status] ?? t.working;
}
