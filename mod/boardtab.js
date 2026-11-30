// The Board tab copy (props.board): header rows, the main view (columns, or the table of §6a), the
// in-tab detail pane at ≥ 1100, and the issue in place below that (pane-design.md §6, §6a, §7).
// Mixed into the Pane class; the decisions are in ./lib/board-tab.js and ./lib/layout.js.
import { settings, shared, setShared, layout, checking, exec } from "herdr";
import { boardBody, boardHeaderView, boardHeadsUpdate, titleBarShown, HEADS_KEY } from "./lib/board-tab.js";
import { tableView, tableKey, tableRowAt, toggleFold, boardViewOf, nextBoardView, hotAfter, ARCHIVE_ROW } from "./lib/table.js";
import { localTooltip, baseTip } from "./lib/local.js";
import { stackTooltip } from "./lib/issue-agents.js";
import { table, viewSwitch, HANDLE_W } from "./ui/table.js";
import { parseLayout, beginDrag, dragTo, endDrag, resetWidth } from "./lib/columns.js";
import { screenFor, bannerView, isEmptyResult, ARCHIVE_PAGE, boardTitleView } from "./lib/view.js";
import { screenBreakpoint, heightMode, logicalSize } from "./lib/layout.js";
import { issueId, githubLink } from "./lib/format.js";
import { style, v_flex, h_flex, div } from "./ui/kit.js";
import { boardHeader, boardBackHeader, detailHeader } from "./ui/header.js";
import { banners } from "./ui/banner.js";
import * as states from "./ui/states.js";
import { personalKey } from "./lib/registry.js";

/** Per-person keys by repo (owner/name), not hub URL (v4): a hub's port can change. */
const personal = (name, cfg, me, meta = null) => personalKey(name, cfg?.repo ?? meta?.repo ?? null, me);

export const boardTab = {
  // ---------------------------------------------------------------- Table view (§6a)

  boardViewKind() { return boardViewOf(this.viewOverride ?? shared(personal("boardView", this.cfg, this.model.me, this.model.meta)) ?? this.localView); },
  toggleBoardView() { this.setBoardView(nextBoardView(this.boardViewKind())); },
  setBoardView(v) { if (this.model.me) setShared(personal("boardView", this.cfg, this.model.me, this.model.meta), v); else this.localView = v; },
  tableFolds() { return shared(personal("tableFolds", this.cfg, this.model.me, this.model.meta)) ?? this.localFolds ?? {}; },
  setTableFolds(f) { if (this.model.me) setShared(personal("tableFolds", this.cfg, this.model.me, this.model.meta), f); else this.localFolds = f; },

  /** The saved column layout, or the gallery's sample; malformed values read as the default. */
  tableLayout() { return this.layoutOverride ?? parseLayout(shared(personal("tableLayout", this.cfg, this.model.me, this.model.meta)) ?? this.localLayout); },
  setTableLayout(l) { if (this.model.me) setShared(personal("tableLayout", this.cfg, this.model.me, this.model.meta), l); else this.localLayout = l; },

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
    const cc = this.columnCtx(this.sectionsNow(runs), runs);
    const tv = tableView(this.model.all(), this.model.meta, { project: this.model.project(), width: W, folds: this.tableFolds(), filters: this.filters ?? {}, selected: this.nav.board.selection, isFresh: (id) => this.model.isFresh(id), sort: this.sortNow(), now: Date.now(), layout: this.colPreview ?? this.tableLayout(), runOf: runs.runOf, localOf: runs.localOf, agentsOf: runs.agentsOf,
      blocked: runs.blocked, askOf: cc.askOf, goneOf: cc.goneOf, archiveFolded: this.archiveFolded(), archiveShown: this.archiveShown ?? ARCHIVE_PAGE });
    for (const r of tv.rows) if (r.kind === "issue" && r.startable && this.startingOf(this.model.issue(r.id ?? r.key) ?? { id: r.id ?? r.key })) r.startable = false; // no second Start while starting
    this.tableRows = tv.rows;
    this.tableCols = tv.columns;
    return table(s, tv, {
      width: W, height: Math.max(80, M.h), drag: this.colDrag ?? null, hot: this.colHot ?? null, selected: this.nav.board.selection,
      onHot: (id, cx) => { if (this.colHot !== id && (!this.colDrag || id == null)) { this.colHot = id; cx.notify(); } }, // a leave always counts
      onHeadDown: (kind, id, e, cx) => this.onHeadDown(kind, id, e, cx),
      onDragMove: (e, cx) => this.onDragMove(e, cx), onDragUp: (e, cx) => this.onDragUp(e, cx),
      onDragCancel: (cx) => { this.cancelColDrag(); cx.notify(); },
      onOpen: (id, e, cx, key) => { this.tableCursor = key ?? id; this.openFromTab(id, e, cx); },
      onUrl: (url, key, cx) => { this.nav.board.selection = key; this.tableCursor = key; this.openUrl(url); cx.notify(); },
      onFold: (r, cx) => { this.tableFold(r); cx.notify(); },
      onArchiveMore: (cx) => this.showMore("Archive", cx),
      onMenu: (id, e, cx) => this.rowMenu?.(id, e, cx),
      reviews: (id) => { const i = this.model.issue(id); return i ? runs.reviewsOf(i) : []; },
      rowHot: this.rowHot ?? null, onRowHot: (id, on, cx) => { const next = hotAfter(this.rowHot ?? null, id, on); if (next !== (this.rowHot ?? null)) { this.rowHot = next; cx.notify(); } },
      onStart: (id, e, cx) => this.startAgent?.(id, e, cx),
      onGithub: (id, cx) => { void this.openOnGithub?.(this.model.issue(id)); },
      // A Needs you row's actions: reply opens the issue with the box focused; the others act on the row.
      onAsk: (id, a, cx) => {
        if (a === "reply") { this.openFromTab(id, null, cx); this.focusReply = id; cx.notify(); }
        else if (a === "terminal") this.askJump(id, cx);
        else if (a === "peek") this.askPeek(id, cx);
        else if (a === "done") this.askDone(id, cx);
      },
      onAgents: (id, e, cx) => this.openIssueAgents?.(this.model.issue(id)),
      agentsTip: (r) => stackTooltip(r.agents), localTip: (r) => localTooltip(r.local, runs.local, Date.now()),
      headTip: (id) => (id !== "local" ? null : runs.local?.noCheckout ? `Open ${String(this.model.meta?.repo ?? "").split("/").pop() || "the project"} in Herdr to see local changes` : baseTip(runs.local)),
    });
  },

  /** A row's chevron: a parent's fold, or the Archive row's saved choice (the same one the Board uses). */
  tableFold(r) {
    if (r.key === ARCHIVE_ROW) this.setArchiveFold(r.chevron === "open");
    else this.setTableFolds(toggleFold(this.tableFolds(), r));
  },

  /** ↑↓ ←→ Home End and Space in the table; true when handled. */
  tableKeyAction(a) {
    const rows = this.tableRows ?? [];
    const sel = this.nav.board.selection;
    const act = a === "fold" ? (rows[tableRowAt(rows, sel, this.tableCursor)]?.chevron === "open" ? "left" : "right") : a;
    if (!["down", "up", "left", "right", "first", "last"].includes(act)) return false;
    const k = tableKey(rows, sel, act, this.tableCursor);
    if (k?.select) {
      // A row key; a sub-issue shown under its parent too selects its issue, and the cursor remembers which row.
      const r = rows.find((x) => x.key === k.select);
      const id = r?.id ?? k.select;
      this.tableCursor = k.select;
      this.nav.board.selection = id; this.model.clearFresh(id); this.followSelection();
    }
    const target = k?.fold ?? k?.unfold;
    if (target) { const r = rows.find((x) => x.key === target); if (r) this.tableFold(r); }
    return true;
  },

  renderBoardTab(cx) {
    const s = style(this.styleOverride);
    this.runs = null;
    this.afterRuns(cx);
    this.styleNow = s;
    this.takePicks(cx);
    if (!checking()) this.registerBoardTab();
    this.watchSpaces?.(cx);
    this.watchShared?.(cx);
    const L = this.layoutInfo();
    const view = this.nav.top();
    // v4: a Board tab belongs to its Space's repo; titled by the repo (legacy: the Project's title).
    const hub = this.hubNow?.() ?? { mode: "legacy" };
    const hubBody = view.kind !== "settings" && (hub.mode === "state" || hub.mode === "loading");
    const screen = hubBody ? "hub" : screenFor({ connection: this.connection, hasSnapshot: this.model.hasSnapshot, view });
    const sync = this.model.sync;
    const title = hub.mode === "legacy" ? this.model.meta?.project?.title || "herdr-gh-sync" : hub.repo ?? "Issues";
    const titleBar = titleBarShown(layout());
    this.reportHead({ title: hub.mode === "legacy" ? this.model.meta?.project?.title ?? null : hub.repo ?? null, count: this.model.hasSnapshot && !hubBody ? this.model.all().length : null, connection: this.connection });
    let root = v_flex().id("root").size_full().min_h(0).overflow_hidden().bg(s.t.background).text_color(s.r.text).text_size(s.ts(13))
      .on_size_change((size, cx) => { this.size = logicalSize(size, settings()?.zoom); cx.notify(); })
      .track_focus(this.handle)
      .on_mouse_down("left", (_e, cx) => { this.handle.focus(); this.noteUse?.(cx); })
      .on_key_down((e, cx) => { this.noteUse?.(cx); this.onKey(e, cx); });
    const bannerList = this.model.hasSnapshot && !hubBody ? this.bannersOf(sync, L.h, hub) : [];
    const bannersH = bannerList.reduce((n, b) => n + (b.oneLine ? 28 : 52), 0);
    if (view.kind === "settings") {
      return root.child(boardBackHeader(s, "Settings", { onBack: (e, cx) => { this.nav.back(); cx.notify(); } })).child(this.settingsEl(s, L, cx));
    }
    if (screen === "hub") {
      return root.child(boardHeader(s, this.boardHv(hub, { w: L.w, title, count: 0, sync: null, now: this.now, titleBar }), this.boardHeaderOpts()))
        .child(hub.mode === "loading" ? states.skeleton(s) : this.hubStateEl(s, hub, cx));
    }
    if (screen !== "board" && screen !== "issue") return root.child(boardHeader(s, boardHeaderView({ w: L.w, title, count: 0, sync: null, now: this.now, titleBar }), this.boardHeaderOpts())).child(this.body(s, screen, L, { used: 48 }, cx));
    const b = boardBody({ w: L.w, view, detailId: this.detailId ?? null });
    if (b.kind === "issue") {
      const i = this.model.issue(b.id);
      const text = i ? `${issueId(i)} ${i.fields.title ?? ""}` : b.id;
      const IL = { ...L, h: L.h - 40 - bannersH, bp: screenBreakpoint(L.w, "board", "issue") };
      return root.child(boardBackHeader(s, text, { onBack: (e, cx) => { this.nav.back(); cx.notify(); } }))
        .child(banners(s, bannerList, this.bannersOn(hub)))
        .child(v_flex().flex_1().min_h(0).child(this.issueEl(s, IL, cx, b.id)));
    }
    const hv = this.boardHv(hub, { w: L.w, title, count: this.model.all().length, sync, now: this.now, titleBar });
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
    const picker = hub.mode === "board" ? this.pickerEl?.(s, hub, { strip: true }) : null;
    return root.child(boardHeader(s, hv, this.boardHeaderOpts()))
      .child(this.filterBarEl(s, { ...L, bp: "board" }, { tab: true, searchW: hv.searchW, wrap: hv.wrap }))
      .child(banners(s, bannerList, this.bannersOn(hub)))
      .when(!!picker, (x) => x.child(picker))
      .child(bodyRow);
  },

  /** Row 1 of the header. v4: the repo (owner in sec), "<Project> · 14 open", the hub's summary for its state, and
   *  "Project on GitHub" or "Issues on GitHub" (view.js boardTitleView, hubstate.js paneState). */
  boardHv(hub, args) {
    const hv = boardHeaderView(args);
    if (hub.mode === "legacy") return hv;
    if (!hub.repo) return { ...hv, title: args.titleBar ? null : "Issues", count: null, cycle: null };
    const open = this.model.all().filter((i) => i.fields?.state !== "CLOSED").length;
    const picking = hub.entry?.project == null && (this.model.sync?.projects?.length ?? 0) >= 2;
    const bt = boardTitleView({ repo: hub.repo, project: hub.entry?.project ?? null, openCount: open, picking, state: hub.state });
    return { ...hv, title: args.titleBar ? null : bt.title, count: args.titleBar ? null : bt.count, cycle: hub.ps?.summary ?? null, github: bt.github };
  },

  /** What the hgs-pane title bar above this tab shows (mod-header/lib/kind.js); written only on change. */
  reportHead(head) {
    const next = boardHeadsUpdate(shared(HEADS_KEY), this.boardTabId, head);
    if (next) setShared(HEADS_KEY, next);
  },

  boardHeaderOpts() {
    return {
      agentsCount: this.model.myClaims().length, switcher: this.viewSwitchEl?.(),
      onAgents: () => this.openAgents(), onSettings: (e, cx) => this.openSettings(cx),
      // "Project on GitHub" where "New issue" was (pane-design v3 "Board tab"); only for a github.com Project URL.
      // v4 with no Project: "Issues on GitHub" opens the repo's issues assigned to you.
      onProject: githubLink(this.model.meta?.project?.url) ? () => { const u = githubLink(this.model.meta?.project?.url); if (u) exec("open", [u]).catch(() => {}); }
        : this.cfg?.repo ? () => { const u = githubLink(`https://github.com/${this.cfg.repo}/issues/assigned/@me`); if (u) exec("open", [u]).catch(() => {}); } : null,
    };
  },

  /** Columns (or the table, Task 6a) at the main area's width. */
  boardMainEl(s, M, cx) {
    if (isEmptyResult(this.model.sections(this.filters, this.sortNow()), this.filters)) {
      return states.emptySearch(s, this.filters.q, (_e, cx) => { this.search.set_value(""); this.setFilters({ ...this.filters, q: "" }); cx.notify(); }, (_e, cx) => { this.search.set_value(""); this.setFilters({}); cx.notify(); });
    }
    if (this.tableEl && this.boardViewKind?.() === "table") return this.tableEl(s, M, cx);
    return this.columnsEl(s, M, { onOpen: (id, e, cx) => this.openFromTab(id, e, cx) });
  },

  detailEl(s, d, h, cx) {
    const w = d.width;
    const IL = { w, h: h - 40, bp: screenBreakpoint(w, "split", "issue"), hm: heightMode(h - 40) };
    return v_flex().id("detail").w(w).h(h).flex_none().border_l(1).border_color(s.r.divider)
      .child(detailHeader(s, this.issueHeader(d.id, IL), {
        onPanel: () => this.openInPanel(d.id), onMore: (e, cx) => this.rowMenu?.(d.id, e, cx),
        onGithub: (e, cx) => { void this.openOnGithub?.(this.model.issue(d.id)); },
        onClose: (e, cx) => { this.detailId = null; cx.notify(); },
      }))
      .child(v_flex().flex_1().min_h(0).child(this.issueEl(s, IL, cx, d.id)));
  },

  /** A click on a card or row: the detail pane at ≥ 1100, else the issue in place; ⇧ opens it beside. */
  /** A github.com page (a sub-issue outside the scope), as the issue view's #n line opens it. */
  openUrl(url) { const u = githubLink(url); if (u) exec("open", [u]).catch(() => {}); },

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
    if (a === "open" && sel?.startsWith("§ref ") && this.boardViewKind() === "table") { const r = this.tableRows?.find((x) => x.key === sel); if (r?.url) this.openUrl(r.url); return true; }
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

