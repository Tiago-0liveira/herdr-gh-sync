// The Issues button copy (props.button) and the Board tab plumbing (pane-design.md §2, §7).
// Decisions are in ./lib/board-tab.js; this file only calls Herdr.
import { checking, readTextFile, home, layout, run, shared, setShared, spaces, panes, focused } from "herdr";
import { createApi, parseConfig, AuthError } from "./lib/api.js";
import { buttonView, buttonStatus, buttonClick, panelState, boardTabAction, newBoardTab, panelsWithIssues, BOARDS_KEY, PANEL_CHILD } from "./lib/board-tab.js";
import { style } from "./ui/kit.js";
import { issuesButton } from "./ui/button.js";

const CONFIG = () => `${home()}/.config/herdr-gh-sync/config.json`;
export const OPEN_KEY = "herdr-gh-sync.open";

/** The 92 px block beside the tab bar. It polls the local hub gently for the badge (no GitHub cost). */
export class ButtonCopy {
  constructor(cx) {
    this.last = { cfg: null };
    if (checking()) return;
    const panels = panelsWithIssues(shared("workspace.panels"));
    if (panels) setShared("workspace.panels", panels);
    this.poll(cx);
    cx.timer.every(20_000, (cx) => this.poll(cx));
  }

  poll(cx) {
    cx.spawn(async (cx) => {
      const cfg = parseConfig(await readTextFile(CONFIG()).catch(() => null));
      if (!cfg) { this.last = { cfg: null }; cx.notify(); return; }
      const api = createApi({ fetch: (url, o) => fetch(url, o), baseUrl: cfg.hubUrl, token: cfg.token });
      try {
        const [meta, sync] = await Promise.all([api.meta(), api.sync()]);
        this.last = { cfg, meta, sync };
      } catch (e) { this.last = { cfg, error: e instanceof AuthError ? "refused" : "unreachable" }; }
      cx.notify();
    });
  }

  render() {
    const bv = buttonView({ ...panelState(layout()), ...buttonStatus(this.last) });
    return issuesButton(style(), bv, () => { for (const [name, args] of buttonClick(bv.on)) run(name, args); });
  }
}

/** Mixed into the Pane class. */
export const tabs = {
  /** B or the header's Board button: focus this space's Board tab, or make one (one per space). */
  openBoardTab() {
    const space = spaces().find((s) => s.active);
    if (!space) return;
    const reg = shared(BOARDS_KEY) ?? {};
    const a = boardTabAction(reg, space.id, space.tabs.map((t) => t.id));
    if (a.kind === "focus") { run("tab.select", { id: a.tab }); return; }
    const before = space.tabs.map((t) => t.id);
    run("tab.new", { ...a.spec, space: space.id });
    const tab = newBoardTab(before, space.id, spaces(), panes());
    if (tab) setShared(BOARDS_KEY, { ...reg, [space.id]: tab });
  },

  /** The board copy records its own tab too (it starts focused), in case tab.new hadn't landed yet. */
  registerBoardTab() {
    const f = focused();
    if (!f?.space || !f?.tab || !panes().some((p) => p.tab === f.tab && p.mod === "herdr-gh-sync" && p.terminal == null)) return;
    this.boardTabId = f.tab; // the hgs-pane gear's settings:<tab> command names it (commandAction)
    const reg = shared(BOARDS_KEY) ?? {};
    if (reg[f.space] !== f.tab) setShared(BOARDS_KEY, { ...reg, [f.space]: f.tab });
  },

  /** "Open in panel" from the Board tab: show the Issues panel and push the issue there. */
  openInPanel(id) {
    setShared(OPEN_KEY, { issue: id, at: Date.now(), nonce: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });
    run("layout.select", { stack: "panel-body", child: PANEL_CHILD });
    run("layout.show", { id: "panel" });
  },
};
