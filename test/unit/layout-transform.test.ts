import { test, expect } from "bun:test";
import { installPane, LayoutShapeError } from "../../scripts/layout-transform.ts";
import fixture from "../fixtures/layouts/main-issues.json";

type Node = { id?: string; type?: string; children?: Node[]; content?: any; size?: any; [k: string]: unknown };
const copy = () => structuredClone(fixture) as unknown as Node;
function find(n: Node, id: string): Node | null {
  if (n.id === id) return n;
  for (const c of n.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}
const parentOf = (n: Node, id: string): Node | null => {
  for (const c of n.children ?? []) { if (c.id === id) return n; const f = parentOf(c, id); if (f) return f; }
  return null;
};

test("adds the pane as the last child of the panel-body stack", () => {
  const out = installPane(copy()) as Node;
  const kids = find(out, "panel-body")!.children!;
  expect(kids.map((k) => k.id)).toEqual(["files", "changes", "issues"]);
  expect(kids.at(-1)).toEqual({ id: "issues", type: "block", content: { mod: "herdr-gh-sync" } });
});

test("wraps tabs in a row with the Issues button, keeping tabs' size on the row", () => {
  const out = installPane(copy()) as Node;
  const row = parentOf(out, "tabs")!;
  expect(row.type).toBe("row");
  expect(row.size).toEqual({ px: 42 });
  expect(row.children!.map((k) => k.id)).toEqual(["tabs", "issues-button"]);
  expect(find(out, "tabs")!.size).toEqual({ weight: 1 });
  // 80: the button measured 70 px in the live app (Issues, no badge) + Herdr's 10 px right padding; the mod re-fits it.
  expect(find(out, "issues-button")).toMatchObject({ type: "block", size: { px: 80 }, content: { mod: "herdr-gh-sync", props: { button: true } } });
  expect(parentOf(out, row.id!)!.id).toBe("work");
});

test("removes the v1 issues column beside the panel", () => {
  const out = installPane(copy()) as Node;
  expect(find(out, "work-body")!.children!.map((k) => k.id)).toEqual(["main", "panel"]);
});

test("running it twice changes nothing", () => {
  const once = installPane(copy());
  expect(installPane(structuredClone(once))).toEqual(once);
});

test("does not change its input", () => {
  const input = copy();
  installPane(input);
  expect(input).toEqual(copy());
});

test("a layout without panel-body throws LayoutShapeError naming it, and writes nothing", () => {
  const l = copy();
  const panel = find(l, "panel")!;
  panel.children = [];
  expect(() => installPane(l)).toThrow(LayoutShapeError);
  expect(() => installPane(l)).toThrow(/panel-body/);
});

test("names every missing id", () => {
  try { installPane({ id: "root", type: "row", children: [] }); throw new Error("no throw"); }
  catch (e) {
    expect(e).toBeInstanceOf(LayoutShapeError);
    expect((e as LayoutShapeError).missing).toEqual(["work", "tabs", "panel", "panel-body"]);
  }
});

import { setHeaderMod, HEADER_MOD } from "../../scripts/layout-transform.ts";
const headerMods = (n: Node): string[] => {
  const own = n.content?.tab && n.content?.pane?.header ? [n.content.pane.header.content?.mod] : [];
  return [...own, ...(n.children ?? []).flatMap(headerMods)];
};

test("frames the tab's panes with hgs-pane, keeping the rest of the header", () => {
  const out = setHeaderMod(copy(), HEADER_MOD) as Node;
  expect(HEADER_MOD).toBe("hgs-pane");
  expect(headerMods(out).length).toBeGreaterThan(0);
  expect(headerMods(out).every((m) => m === "hgs-pane")).toBe(true);
  expect(find(out, "main")!.content.pane.header).toEqual({ content: { mod: "hgs-pane" }, reveal: "always", height: 30, position: "top" });
  expect(find(out, "main")!.content.pane.lone).toBe(true);
});

test("setting the header twice changes nothing, and does not change its input", () => {
  const input = copy();
  const once = setHeaderMod(input, HEADER_MOD);
  expect(setHeaderMod(structuredClone(once), HEADER_MOD)).toEqual(once);
  expect(input).toEqual(copy());
});

test("--restore-header puts Herdr's pane back, and leaves any other header mod alone", () => {
  const back = setHeaderMod(setHeaderMod(copy(), HEADER_MOD), "pane");
  expect(back).toEqual(copy());
  const other = copy();
  find(other, "main")!.content.pane.header.content.mod = "my-header";
  expect(find(setHeaderMod(other, HEADER_MOD) as Node, "main")!.content.pane.header.content.mod).toBe("my-header");
});

import { setAgentsMod, AGENTS_MOD } from "../../scripts/layout-transform.ts";
const agentsLayout = (mod: string, other = "files") => ({ id: "root", type: "row", children: [
  { id: "agents", type: "block", content: { mod } },
  { id: "other", type: "block", content: { mod: other } },
] });

test("setAgentsMod swaps agents for hgs-agents and back, and is idempotent", () => {
  expect(AGENTS_MOD).toBe("hgs-agents");
  const input = agentsLayout("agents");
  const once = setAgentsMod(input, AGENTS_MOD);
  expect((once.children![0].content as any).mod).toBe("hgs-agents");
  expect(setAgentsMod(structuredClone(once), AGENTS_MOD)).toEqual(once);
  expect(input).toEqual(agentsLayout("agents"));
  expect(setAgentsMod(once, "agents")).toEqual(agentsLayout("agents"));
});
test("setAgentsMod leaves other mods alone", () => {
  expect(setAgentsMod(agentsLayout("agents", "files"), AGENTS_MOD).children![1]).toEqual({ id: "other", type: "block", content: { mod: "files" } });
  expect(setAgentsMod(agentsLayout("my-agents"), AGENTS_MOD)).toEqual(agentsLayout("my-agents"));
});

import { layoutFor, installPane as _ip, setHeaderMod as _sh, setAgentsMod as _sa } from "../../scripts/layout-transform.ts";
const blockMods = (n: Node): string[] => [...(n.type === "block" && n.content?.mod ? [n.content.mod] : []), ...(n.children ?? []).flatMap(blockMods)];
const installed = () => _sa(_sh(_ip(copy()), "hgs-pane"), "hgs-agents");
test("layoutFor with no flags installs the pane, the header and the agents sidebar", () => {
  expect(layoutFor(copy(), {})).toEqual(installed());
  expect(blockMods(layoutFor(copy(), {}) as Node)).toContain("hgs-agents");
});
test("layoutFor --restore-header only puts the pane header back", () => {
  const start = installed();
  expect(layoutFor(start, { restoreHeader: true })).toEqual(_sh(start, "pane"));
  expect(blockMods(layoutFor(copy(), { restoreHeader: true }) as Node)).not.toContain("hgs-agents");
  expect(layoutFor(copy(), { restoreHeader: true })).toEqual(copy());
});
test("layoutFor --restore-agents only puts the agents sidebar back", () => {
  const start = installed();
  expect(layoutFor(start, { restoreAgents: true })).toEqual(_sa(start, "agents"));
  expect(layoutFor(copy(), { restoreAgents: true })).toEqual(copy());
});
test("layoutFor with both flags restores both and installs nothing", () => {
  expect(layoutFor(installed(), { restoreHeader: true, restoreAgents: true })).toEqual(_sa(_sh(installed(), "pane"), "agents"));
  expect(layoutFor(copy(), { restoreHeader: true, restoreAgents: true })).toEqual(copy());
});
