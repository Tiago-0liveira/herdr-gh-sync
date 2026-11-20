// The Board tab copy (props.board): header rows, the main view (columns, or the table of §6a), the
// in-tab detail pane at ≥ 1100, and the issue in place below that (pane-design.md §6, §6a, §7).
// Mixed into the Pane class; the decisions are in ./lib/board-tab.js and ./lib/layout.js.
import { settings, shared, setShared, layout, checking } from "herdr";
import { boardBody, boardHeaderView, boardHeadsUpdate, titleBarShown, HEADS_KEY } from "./lib/board-tab.js";
import { tableView, tableKey, toggleFold, boardViewOf, nextBoardView } from "./lib/table.js";
import { syncTooltip } from "./lib/format.js";
import { table, viewSwitch } from "./ui/table.js";
import { screenFor, bannerView, isEmptyResult } from "./lib/view.js";
import { boardRows } from "./lib/nav.js";
import { screenBreakpoint, heightMode, logicalSize, columns as columnWidth } from "./lib/layout.js";
import { issueId } from "./lib/format.js";
import { style, v_flex, h_flex, div } from "./ui/kit.js";
import { boardHeader, boardBackHeader, detailHeader } from "./ui/header.js";
import { banners } from "./ui/banner.js";
import { columns } from "./ui/columns.js";
import * as states from "./ui/states.js";

const personal = (name, cfg, me) => `herdr-gh-sync.${name}/${cfg?.hubUrl ?? ""}/${me ?? ""}`;

export const boardTab = {
  // ---------------------------------------------------------------- Table view (§6a)

  boardViewKind() { return boardViewOf(this.viewOverride ?? shared(personal("boardView", this.cfg, this.model.me)) ?? this.localView); },
  toggleBoardView() { this.setBoardView(nextBoardView(this.boardViewKind())); },
  setBoardView(v) { if (this.model.me) setShared(personal("boardView", this.cfg, this.model.me), v); else this.localView = v; },
  tableFolds() { return shared(personal("tableFolds", this.cfg, this.model.me)) ?? this.localFolds ?? {}; },
  setTableFolds(f) { if (this.model.me) setShared(personal("tableFolds", this.cfg, this.model.me), f); else this.localFolds = f; },

  viewSwitchEl() {
    return viewSwitch(this.styleNow, this.boardViewKind(), (v, cx) => { this.setBoardView(v); cx.notify(); });
  },

  tableEl(s, M, cx) {
    const tv = tableView(this.model.all(), this.model.meta, { width: M.w, folds: this.tableFolds(), filters: this.filters ?? {}, selected: this.nav.board.selection, isFresh: (id) => this.model.isFresh(id), sort: this.sortNow(), now: this.now });
    this.tableRows = tv.rows;
    return table(s, tv, {
      width: M.w, height: Math.max(80, M.h),
      onOpen: (id, e, cx) => this.openFromTab(id, e, cx),
      onFold: (r, cx) => { this.setTableFolds(toggleFold(this.tableFolds(), r)); cx.notify(); },
      onPick: (id, field, e, cx) => { const i = this.model.issue(id); if (i) this.editField?.(i, field, false, cx); },
      onMenu: (id, e, cx) => this.rowMenu?.(id, e, cx), onNew: (e, cx) => this.newIssue?.(null, cx),
      syncTip: (r) => { const i = this.model.issue(r.key); return i ? syncTooltip(i, this.now, this.model.sync?.nextCycleAt) : ""; },
    });
  },

  /** ↑↓ ←→ Home End and Space in the table; true when handled. */
  tableKeyAction(a) {
    const rows = this.tableRows ?? [];
    const sel = this.nav.board.selection;
    const act = a === "fold" ? (rows.find((r) => r.key === sel)?.chevron === "open" ? "left" : "right") : a;
    if (!["down", "up", "left", "right", "first", "last"].includes(act)) return false;
    const k = tableKey(rows, sel, act);
    if (k?.select) { this.nav.board.selection = k.select; this.model.clearFresh(k.select); this.followSelection(); }
    const target = k?.fold ?? k?.unfold;
    if (target) { const r = rows.find((x) => x.key === target); if (r) this.setTableFolds(toggleFold(this.tableFolds(), r)); }
    return true;
  },

  renderBoardTab(cx) {
    const s = style(this.styleOverride);
    this.styleNow = s;
    this.takePicks(cx);
    const L = this.layoutInfo();
    const view = this.nav.top();
    const screen = screenFor({ connection: this.connection, hasSnapshot: this.model.hasSnapshot, view });
    const sync = this.model.sync;
    const title = this.model.meta?.project?.title || "herdr-gh-sync";
    const titleBar = titleBarShown(layout());
    if (!checking()) this.registerBoardTab();
    this.reportHead({ title: this.model.meta?.project?.title ?? null, count: this.model.hasSnapshot ? this.model.all().length : null, connection: this.connection });
    let root = v_flex().id("root").size_full().min_h(0).overflow_hidden().bg(s.t.background).text_color(s.r.text).text_size(s.ts(13))
      .on_size_change((size, cx) => { this.size = logicalSize(size, settings()?.zoom); cx.notify(); })
      .track_focus(this.handle)
      .on_mouse_down("left", () => this.handle.focus())
      .on_key_down((e, cx) => this.onKey(e, cx));
    const bannerList = this.model.hasSnapshot ? bannerView(sync, this.connection, L.h, { copyAt: this.copyAt, retryIn: this.retryIn }) : [];
    const bannersH = bannerList.reduce((n, b) => n + (b.oneLine ? 28 : 52), 0);
    if (view.kind === "settings") {
      return root.child(boardBackHeader(s, "Settings", { onBack: (e, cx) => { this.nav.back(); cx.notify(); } })).child(this.settingsEl(s, L, cx));
    }
    if (screen !== "board" && screen !== "issue") return root.child(boardHeader(s, boardHeaderView({ w: L.w, title, count: 0, sync: null, now: this.now, titleBar }), this.boardHeaderOpts())).child(this.body(s, screen, L, { used: 48 }, cx));
    const b = boardBody({ w: L.w, view, detailId: this.detailId ?? null });
    if (b.kind === "issue") {
      const i = this.model.issue(b.id);
      const text = i ? `${issueId(i)} ${i.fields.title ?? ""}` : b.id;
      const IL = { ...L, h: L.h - 40 - bannersH, bp: screenBreakpoint(L.w, "board", "issue") };
      return root.child(boardBackHeader(s, text, { onBack: (e, cx) => { this.nav.back(); cx.notify(); } }))
        .child(banners(s, bannerList))
        .child(v_flex().flex_1().min_h(0).child(this.issueEl(s, IL, cx, b.id)));
    }
    const hv = boardHeaderView({ w: L.w, title, count: this.model.all().length, sync, now: this.now, titleBar });
    const used = 48 + (hv.wrap ? 76 : 40) + bannersH;
    // The main area measures itself: columns and the table's T come from what it actually gets.
    const measured = this.mainSize && this.mainSize.detail === !!b.detail ? this.mainSize : null;
    const MW = measured?.width ?? b.mainWidth, MH = measured?.height ?? L.h - used;
    const main = this.boardMainEl(s, { ...L, w: MW, h: MH, detail: !!b.detail }, cx);
    let bodyRow = h_flex().flex_1().min_h(0).w_full().items_start()
      .child(v_flex().id("bt-main").h_full().flex_1().min_w(0).overflow_hidden()
        .on_size_change((size, cx) => { this.mainSize = { ...logicalSize(size, settings()?.zoom), detail: !!b.detail }; cx.notify(); })
        .child(main));
    if (b.detail) bodyRow = bodyRow.child(this.detailEl(s, b.detail, L.h - used, cx));
    return root.child(boardHeader(s, hv, this.boardHeaderOpts()))
      .child(this.filterBarEl(s, { ...L, bp: "board" }, { tab: true, searchW: hv.searchW, wrap: hv.wrap }))
      .child(banners(s, bannerList))
      .child(bodyRow);
  },

  /** What the hgs-pane title bar above this tab shows (mod-header/lib/kind.js); written only on change. */
  reportHead(head) {
    const next = boardHeadsUpdate(shared(HEADS_KEY), this.boardTabId, head);
    if (next) setShared(HEADS_KEY, next);
  },

  boardHeaderOpts() {
    return {
      agentsCount: this.model.myClaims().length, switcher: this.viewSwitchEl?.(),
      onAgents: () => this.openAgents(), onNew: (e, cx) => this.newIssue?.(null, cx), onSettings: (e, cx) => this.openSettings(cx),
    };
  },

  /** Columns (or the table, Task 6a) at the main area's width. */
  boardMainEl(s, M, cx) {
    if (isEmptyResult(this.model.sections(this.filters, this.sortNow()), this.filters)) {
      return states.emptySearch(s, this.filters.q, (_e, cx) => { this.search.set_value(""); this.setFilters({ ...this.filters, q: "" }); cx.notify(); }, (_e, cx) => { this.search.set_value(""); this.setFilters({}); cx.notify(); });
    }
    if (this.tableEl && this.boardViewKind?.() === "table") return this.tableEl(s, M, cx);
    this.rows = boardRows(this.model.sections(this.filters ?? {}, this.sortNow()), new Set());
    const cols = this.columnItems(), cw = columnWidth(M.w, cols.length, { min: M.detail ? 200 : 220 });
    return columns(s, cols, {
      widths: cw.widths, lead: cw.lead, scroll: cw.scroll, width: M.w, height: Math.max(80, M.h),
      onOpen: (id, e, cx) => this.openFromTab(id, e, cx), onMenu: (id, e, cx) => this.rowMenu?.(id, e, cx),
      onHover: (id, cx) => { if (this.model.clearFresh(id)) cx.notify(); },
      onNew: (status, cx) => this.newIssue?.(status, cx), onMore: (status, cx) => { this.expanded.add(status); cx.notify(); },
    });
  },

  detailEl(s, d, h, cx) {
    const w = d.width;
    const IL = { w, h: h - 40, bp: screenBreakpoint(w, "split", "issue"), hm: heightMode(h - 40) };
    return v_flex().id("detail").w(w).h(h).flex_none().border_l(1).border_color(s.r.divider)
      .child(detailHeader(s, this.issueHeader(d.id, IL), {
        onPanel: () => this.openInPanel(d.id), onMore: (e, cx) => this.rowMenu?.(d.id, e, cx),
        onClose: (e, cx) => { this.detailId = null; cx.notify(); },
      }))
      .child(v_flex().flex_1().min_h(0).child(this.issueEl(s, IL, cx, d.id)));
  },

  /** A click on a card or row: the detail pane at ≥ 1100, else the issue in place; ⇧ opens it beside. */
  openFromTab(id, e, cx) {
    if (e?.modifiers?.shift) { this.open(id, cx, true); return; }
    this.nav.board.selection = id;
    this.model.clearFresh(id);
    if (this.layoutInfo().w >= 1100) { this.detailId = id; cx.notify(); return; }
    this.open(id, cx);
  },

  /** Board tab keys handled before the shared board keys; false lets them through. */
  boardTabKey(view, a, cx) {
    if (view.kind !== "board") return false;
    const sel = this.nav.board.selection;
    if (a === "open" && sel && !sel.startsWith("§")) { this.openFromTab(sel, null, cx); return true; }
    if (a === "escape" && this.detailId) { this.detailId = null; return true; }
    if (a === "toggleView") { this.toggleBoardView(); return true; }
    if (this.boardViewKind() === "table" && this.tableKeyAction(a)) return true;
    return false;
  },

  /** After a move: the detail pane follows the selection. */
  followSelection() {
    const sel = this.nav.board.selection;
    if (this.detailId && sel && !sel.startsWith("§")) this.detailId = sel;
  },
};

