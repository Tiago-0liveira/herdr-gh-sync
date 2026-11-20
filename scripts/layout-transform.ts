// Pure: puts the pane into a Herdr layout (pane-design.md §2). Used by scripts/install-layout.ts.
export type LayoutNode = { id?: string; type?: string; children?: LayoutNode[]; size?: unknown; content?: unknown; [k: string]: unknown };

export const REQUIRED_IDS = ["work", "tabs", "panel", "panel-body"] as const;
export const PANE_ID = "issues";
export const BUTTON_ID = "issues-button";
export const TABS_ROW_ID = "tabs-row";

/** The layout doesn't have the shape this script knows (a Herdr update may have changed `main`). */
export class LayoutShapeError extends Error {
  constructor(readonly missing: string[]) {
    super(`the layout has no ${missing.join(", ")}: it isn't shaped like Herdr's main layout, so nothing was changed`);
    this.name = "LayoutShapeError";
  }
}

function find(n: LayoutNode, id: string): LayoutNode | null {
  if (n.id === id) return n;
  for (const c of n.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}
function parentOf(n: LayoutNode, id: string): LayoutNode | null {
  for (const c of n.children ?? []) { if (c.id === id) return n; const f = parentOf(c, id); if (f) return f; }
  return null;
}

/**
 * Returns a new layout with: the v1 `issues` column removed from `work-body`; the pane as the last child
 * of the `panel-body` stack; and `tabs` wrapped in a row with the Issues button. Idempotent.
 */
export function installPane(layout: LayoutNode): LayoutNode {
  const out = structuredClone(layout);
  const missing = REQUIRED_IDS.filter((id) => !find(out, id));
  if (missing.length) throw new LayoutShapeError([...missing]);

  const workBody = find(out, "work-body");
  if (workBody?.children) workBody.children = workBody.children.filter((c) => c.id !== PANE_ID);

  const body = find(out, "panel-body")!;
  body.children = (body.children ?? []).filter((c) => c.id !== PANE_ID);
  body.children.push({ id: PANE_ID, type: "block", content: { mod: "herdr-gh-sync" } });

  const tabs = find(out, "tabs")!;
  const parent = parentOf(out, "tabs")!;
  if (parent.id !== TABS_ROW_ID) {
    const row: LayoutNode = { id: TABS_ROW_ID, type: "row", size: tabs.size, resizable: false, children: [] };
    parent.children = parent.children!.map((c) => (c === tabs ? row : c));
    row.children = [{ ...tabs, size: { weight: 1 } }];
  }
  const row = parentOf(out, "tabs")!;
  row.children = row.children!.filter((c) => c.id !== BUTTON_ID);
  // 80 = the button as measured (70) + the tab bar's 10 px right padding; the mod re-fits it (buttonBlockPx).
  row.children.push({ id: BUTTON_ID, type: "block", size: { px: 80 }, window_drag: true, content: { mod: "herdr-gh-sync", props: { button: true } } });
  return out;
}

/** herdr-gh-sync's copy of Herdr's `pane` header (mod-header/, installed by scripts/link-mod.sh). */
export const HEADER_MOD = "hgs-pane";
const HEADER_MODS = ["pane", HEADER_MOD];

/**
 * Returns a new layout whose tab blocks frame panes with `mod` (HEADER_MOD, or "pane" to restore Herdr's).
 * Only headers drawn by `pane` or `hgs-pane` change; any other header mod is the person's and is kept. Idempotent.
 */
export function setHeaderMod(layout: LayoutNode, mod: string): LayoutNode {
  const out = structuredClone(layout);
  const walk = (n: LayoutNode) => {
    const c = n.content as { tab?: unknown; pane?: { header?: { content?: { mod?: string } } } } | undefined;
    const hc = c?.tab ? c.pane?.header?.content : undefined;
    if (hc && HEADER_MODS.includes(hc.mod ?? "")) hc.mod = mod;
    for (const k of n.children ?? []) walk(k);
  };
  walk(out);
  return out;
}

/** herdr-gh-sync's copy of Herdr's `agents` sidebar (mod-agents/, installed by scripts/link-mod.sh). */
export const AGENTS_MOD = "hgs-agents";
const AGENTS_MODS = ["agents", AGENTS_MOD];

/**
 * Returns a new layout whose block nodes drawn by `agents` or `hgs-agents` use `mod` (AGENTS_MOD, or "agents"
 * to restore Herdr's). Any other mod is the person's and is kept. Idempotent.
 */
export function setAgentsMod(layout: LayoutNode, mod: string): LayoutNode {
  const out = structuredClone(layout);
  const walk = (n: LayoutNode) => {
    const c = n.content as { mod?: string } | undefined;
    if (n.type === "block" && c && AGENTS_MODS.includes(c.mod ?? "")) c.mod = mod;
    for (const k of n.children ?? []) walk(k);
  };
  walk(out);
  return out;
}

/**
 * What install-layout.ts writes for its flags. No flags: install the pane, the hgs-pane header and the hgs-agents
 * sidebar. With --restore-header and/or --restore-agents: only put back what is named, and install nothing.
 */
export function layoutFor(layout: LayoutNode, flags: { restoreHeader?: boolean; restoreAgents?: boolean }): LayoutNode {
  const { restoreHeader, restoreAgents } = flags;
  if (!restoreHeader && !restoreAgents) return setAgentsMod(setHeaderMod(installPane(layout), HEADER_MOD), AGENTS_MOD);
  let out = layout;
  if (restoreHeader) out = setHeaderMod(out, "pane");
  if (restoreAgents) out = setAgentsMod(out, "agents");
  return out;
}
