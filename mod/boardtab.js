// The Board tab copy (props.board): header rows, the main view (columns, or the table of §6a), the
// in-tab detail pane at ≥ 1100, and the issue in place below that (pane-design.md §6, §6a, §7).
// Mixed into the Pane class; the decisions are in ./lib/board-tab.js and ./lib/layout.js.
import { settings, shared, setShared, layout, checking } from "herdr";
import { boardBody, boardHeaderView, boardHeadsUpdate, titleBarShown, HEADS_KEY } from "./lib/board-tab.js";
import { tableView, tableKey, toggleFold, boardViewOf, nextBoardView, hotAfter } from "./lib/table.js";
import { syncTooltip } from "./lib/format.js";
import { localTooltip, baseTip } from "./lib/local.js";
import { prTooltip } from "./lib/pr.js";
import { stackTooltip } from "./lib/issue-agents.js";
import { table, viewSwitch, HANDLE_W } from "./ui/table.js";
import { parseLayout, beginDrag, dragTo, endDrag, resetWidth } from "./lib/columns.js";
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

  /** The saved column layout, or the gallery's sample; malformed values read as the default. */
  tableLayout() { return this.layoutOverride ?? parseLayout(shared(personal("tableLayout", this.cfg, this.model.me)) ?? this.localLayout); },
  setTableLayout(l) { if (this.model.me) setShared(personal("tableLayout", this.cfg, this.model.me), l); else this.localLayout = l; },

  /** Where the pointer is in the table's content (x from its left edge, sideways scroll included). */
  contentX(e) { return e.position.x - (e.bounds ? e.bounds.x : this.colOrigin ?? 0); },
  cancelColDrag() { this.colDrag = null; this.colPreview = null; this.colHot = null; },

  /** A press on a header (move: a click sorts, 4 px drags) or its handle (resize). Nothing is saved until mouse-up. */
  onHeadDown(kind, id, e, cx) {
    if (this.colDrag) { this.cancelColDrag(); cx.notify(); return; } // the last mouse-up was lost: this press only ends that drag
    const col = (this.tableCols ?? []).find((c) => c.id === id);
    if (!col) return;
    const left = kind === "resize" ? col.x + col.width - HANDLE_W : col.x; // the pressed element's left edge, in content x
    const x = left + (e.local_position?.x ?? 0);
    this.colOrigin = e.position.x - x;
    const d = beginDrag(kind, id, x, this.tableCols, e.click_count);
    if (d.reset) { this.setTableLayout(resetWidth(this.tableLayout(), d.reset)); cx.notify(); return; }
    this.colDrag = d;
    cx.notify();
  },
  onDragMove(e, cx) {
    if (!this.colDrag) return;
    const r = dragTo(this.colDrag, this.contentX(e), this.tableLayout(), this.tableCols);
    this.colDrag = r.drag;
    this.colPreview = r.drag.live && r.drag.kind === "resize" ? r.layout : null;
    cx.notify();
  },
  onDragUp(e, cx) {
    const d = this.colDrag;
    if (!d) return;
    const base = this.tableLayout();
    const r = endDrag(d, this.contentX(e), base, this.tableCols, this.sortNow());
    this.cancelColDrag();
    if (r.sort) this.setSort(r.sort);
    if (r.layout && JSON.stringify(r.layout) !== JSON.stringify(base)) this.setTableLayout(r.layout);
    cx.notify();
  },

  viewSwitchEl() {
    return viewSwitch(this.styleNow, this.boardViewKind(), (v, cx) => { this.setBoardView(v); cx.notify(); });
  },

  tableEl(s, M, cx) {
    const W = M.w - (s.win98 ? 2 : 0); // win98's sunken edge is a 1 px border on each side
    const runs = this.runsNow();
    const tv = tableView(this.model.all(), this.model.meta, { width: W, folds: this.tableFolds(), filters: this.filters ?? {}, selected: this.nav.board.selection, isFresh: (id) => this.model.isFresh(id), sort: this.sortNow(), now: this.now, layout: this.colPreview ?? this.tableLayout(), runOf: runs.runOf, first: runs.prefs.needsFirst ? runs.blocked : null, localOf: runs.localOf, agentsOf: runs.agentsOf });
    for (const r of tv.rows) if (r.startable && this.startingOf(this.model.issue(r.key) ?? { id: r.key })) r.startable = false; // no second Start while starting
    this.tableRows = tv.rows;
    this.tableCols = tv.columns;
    return table(s, tv, {
      width: W, height: Math.max(80, M.h), drag: this.colDrag ?? null, hot: this.colHot ?? null,
      onHot: (id, cx) => { if (this.colHot !== id && (!this.colDrag || id == null)) { this.colHot = id; cx.notify(); } }, // a leave always counts
      onHeadDown: (kind, id, e, cx) => this.onHeadDown(kind, id, e, cx),
      onDragMove: (e, cx) => this.onDragMove(e, cx), onDragUp: (e, cx) => this.onDragUp(e, cx),
      onDragCancel: (cx) => { this.cancelColDrag(); cx.notify(); },
      onOpen: (id, e, cx) => this.openFromTab(id, e, cx),
      onFold: (r, cx) => { this.setTableFolds(toggleFold(this.tableFolds(), r)); cx.notify(); },
      onPick: (id, field, e, cx) => { const i = this.model.issue(id); if (i) this.editField?.(i, field, false, cx); },
      onMenu: (id, e, cx) => this.rowMenu?.(id, e, cx), onNew: (e, cx) => this.newIssue?.(null, cx),
      reviews: (id) => { const i = this.model.issue(id); return i ? runs.reviewsOf(i) : []; },
      rowHot: this.rowHot ?? null, onRowHot: (id, on, cx) => { const next = hotAfter(this.rowHot ?? null, id, on); if (next !== (this.rowHot ?? null)) { this.rowHot = next; cx.notify(); } },
      onStart: (id, e, cx) => this.startAgent?.(id, e, cx), onChip: (chip, e, cx) => this.openChip?.(chip, cx),
      syncTip: (r) => { const i = this.model.issue(r.key); return i ? syncTooltip(i, this.now, this.model.sync?.nextCycleAt) : ""; },
      onGithub: (id, kind, cx) => { void this.openOnGithub?.(this.model.issue(id), kind); },
      onAgents: (id, e, cx) => this.openIssueAgents?.(this.model.issue(id)),
      agentsTip: (r) => stackTooltip(r.agents), localTip: (r) => localTooltip(r.local, runs.local, Date.now()),
      prTip: (r) => { const i = this.model.issue(r.key); return i?.prs?.[0] ? prTooltip(i.prs[0], Date.now()) : ""; },
      headTip: (id) => (id !== "local" ? null : runs.local?.noCheckout ? `Open ${String(this.model.meta?.repo ?? "").split("/").pop() || "the project"} in Herdr to see local changes` : baseTip(runs.local)),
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
    this.runs = null;
    this.afterRuns(cx);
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
    this.rows = boardRows(this.sectionsNow("top"), new Set());
    const cols = this.columnItems(), cw = columnWidth(M.w, cols.length, { min: M.detail ? 200 : 220 });
    return columns(s, cols, {
      widths: cw.widths, lead: cw.lead, scroll: cw.scroll, width: M.w, height: Math.max(80, M.h),
      onOpen: (id, e, cx) => this.openFromTab(id, e, cx), onMenu: (id, e, cx) => this.rowMenu?.(id, e, cx),
      onHover: (id, cx) => { if (this.model.clearFresh(id)) cx.notify(); }, onChip: (chip, e, cx) => this.openChip?.(chip, cx),
      onHoverState: (id, on, cx) => this.hoverRow(id, on, cx), onStart: (id, e, cx) => this.startAgent?.(id, e, cx), 
      onNew: (status, cx) => this.newIssue?.(status, cx), onMore: (status, cx) => { this.expanded.add(status); cx.notify(); },
      onAgents: (id, e, cx) => this.openIssueAgents?.(this.model.issue(id)),
    });
  },

  detailEl(s, d, h, cx) {
    const w = d.width;
    const IL = { w, h: h - 40, bp: screenBreakpoint(w, "split", "issue"), hm: heightMode(h - 40) };
    return v_flex().id("detail").w(w).h(h).flex_none().border_l(1).border_color(s.r.divider)
      .child(detailHeader(s, this.issueHeader(d.id, IL), {
        onPanel: () => this.openInPanel(d.id), onMore: (e, cx) => this.rowMenu?.(d.id, e, cx),
        onGithub: (e, cx) => { void this.openOnGithub?.(this.model.issue(d.id), "issue"); },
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
    if (a === "escape" && this.colDrag) { this.cancelColDrag(); return true; }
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

