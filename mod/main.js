// herdr-gh-sync pane: the hub's board, live. Roles: the docked copy (board), a split copy
// (props.issue: one issue), and popup copies (props.menu, opened as a popup or a dialog) that return
// results through setShared. Every decision is in ./lib (tested with bun); ./ui only draws.
import { View } from "gpui-kit";
import { checking, readTextFile, home, exec, machines, agents, props, shared, setShared, run, settings, openOverlay, nextCommand, notify, terminals, knownAgents, panes } from "herdr";
import { InputState, TextareaState, ScrollHandle } from "gpui-base";
import { WebSocket } from "websocket";
import { createApi, parseConfig, AuthError, UnreachableError, configAction } from "./lib/api.js";
import { createLive, wsUrl } from "./lib/live.js";
import { createModel } from "./lib/model.js";
import { createNav, createPicks, afterRender, shownRows, moveSelection, copyRole, commandAction, rowMenuSpec } from "./lib/nav.js";
import { keyAction } from "./lib/keys.js";
import { startAllowed, blockedIds, runView, reviewChips, parseLaunch, startingText, runsShared, runsValue, publishNeeded, RUNS_HEARTBEAT_MS, reviewsPending, reviewRows, exitCodesToRead, exitCodeOf, settingsSaves, canStart, reviewTerms, RUNS_KEY, DEFAULT_CLAIM_NAME, DEFAULT_START_PROMPT, DEFAULT_REVIEW_PROMPT } from "./lib/runs.js";
import { matchAgent, agentTooltip, myAgentsView } from "./lib/agents.js";
import { breakpoint, heightMode, logicalSize, columns as columnWidth, screenBreakpoint } from "./lib/layout.js";
import { filterBarHeight, bannerView, headerView, screenFor, rowView, sectionView, cardView, columnView, ARCHIVE_PAGE, activeFilters, filterButtons, filterMenu, filterMenuHeight, filterButtonText, menuLabels, FILTER_KINDS, setFilter, isEmptyResult, popupHeight, issueView, issueMeta, commentView, settingsView } from "./lib/view.js";
import { cycleStrip as cycleText, issueId, clock, githubLink, webLink } from "./lib/format.js";
import { timelineItems } from "./lib/timeline.js";
import { NEEDS_YOU, ARCHIVE, needsByStatus, inNeedsYou, columnOf, beginCardDrag, moveCardDrag, endCardDrag } from "./lib/placement.js";
import { askTarget, askView, askCard, openQuestions, typedValid, typedDropTitle } from "./lib/asks.js";
import { issueUrl } from "./lib/issue-page.js";
import { statusColor } from "./lib/tokens.js";
import { SAMPLE_ISSUES, SAMPLE_META, SAMPLE_SYNC, SAMPLE_TIMELINE, SAMPLE_LOCAL, SAMPLE_AGENTS, SAMPLE_TERMINALS } from "./lib/sample.js";
import { LOCAL_KEY, localFor, localFromShared, localRoots } from "./lib/local.js";
import { issueAgents, agentsPopup } from "./lib/issue-agents.js";
import { localReader } from "./local-reader.js";
import { style, v_flex, div } from "./ui/kit.js";
import { header } from "./ui/header.js";
import { cycleStrip } from "./ui/cycle.js";
import { banners } from "./ui/banner.js";
import * as states from "./ui/states.js";
import { board } from "./ui/board.js";
import { columns } from "./ui/columns.js";
import { filterBar } from "./ui/filters.js";
import { PopupCopy, FilterPopup, SortPopup, AgentsPopup, OutputPopup, PICK_KEY } from "./ui/popup.js";
import { issueBody } from "./ui/issue.js";
import { commentEl, noteBox } from "./ui/comments.js";
import { askBlock } from "./ui/ask.js";
import { setLabelColors } from "./ui/label.js";
import { actions } from "./actions.js";
import { myAgents, myAgentsHeight } from "./ui/agents.js";
import { settingsPane } from "./ui/settings.js";
import { BOARD_SORT, SORT_MENU_MAX_HEIGHT, formatSort, parseSort, sortButton } from "./lib/sort.js";
import { PREFS_KEY, parsePrefs, setPref, timed } from "./lib/settings.js";
import { VERSION } from "./lib/version.js";
import { ButtonCopy, tabs, OPEN_KEY } from "./tabs.js";
import { boardTab } from "./boardtab.js";
import { issuesButton } from "./ui/button.js";
import { buttonView, takeOpen } from "./lib/board-tab.js";

const CONFIG = () => `${home()}/.config/herdr-gh-sync/config.json`;
const parseRaw = (text) => { try { return JSON.parse(text); } catch { return null; } };
const perPerson = (name, cfg, me) => `herdr-gh-sync.${name}/${cfg?.hubUrl ?? ""}/${me ?? ""}`;

class Pane extends View {
  init(p, cx) {
    ({ role: this.role, props: this.props } = copyRole(p, props));
    this.handle = cx.focus_handle();
    this.size = { width: 340, height: 800 };
    if (this.role === "menu") { this.popup = this.props.menu === "output" ? new OutputPopup(this.handle) : this.props.menu === "filter" ? new FilterPopup(this.handle) : this.props.menu === "sort" ? new SortPopup(this.handle) : this.props.menu === "issueAgents" ? new AgentsPopup(this.handle) : new PopupCopy(cx, this.handle); return; }
    if (this.role === "button") { this.button = new ButtonCopy(cx); return; }
    this.owner = `${this.role}-${Math.random().toString(36).slice(2, 10)}`;
    this.nav = createNav();
    if (this.role === "split") this.nav.push({ kind: "issue", id: String(this.props.issue) });
    this.picks = createPicks(this.owner);
    this.model = createModel({});
    this.connection = "connecting";
    this.hostnames = new Map();
    this.now = Date.now();
    this.filters = {};
    this.ivScroll = ScrollHandle.new();
    this.ivState = { fieldsOpen: false };
    this.urlInput = InputState.new({ placeholder: "http://127.0.0.1:7417" });
    this.starting = new Map(); // issue id -> Date.now() of the Start click ("starting…" for two minutes)
    this.launch = parseLaunch(null);
    this.knownKeys = []; this.knownRun = new Map();
    this.exitCodes = new Map(); this.revRows = null; // reviewer terminals: cached exit codes by address; rows from the last hc ls
    this.startName = InputState.new({ placeholder: DEFAULT_CLAIM_NAME });
    this.startPrompt = TextareaState.new({ placeholder: "Start prompt", rows: 6 });
    this.reviewPrompt = TextareaState.new({ placeholder: "Review prompt", rows: 4 });
    this.search = InputState.new({ placeholder: "Search issues" });
    this.search.on("change", (_e, cx) => { this.setFilters({ ...this.filters, q: this.search.value() }); cx.notify(); });
    this.search.on("focus", (_e, cx) => { this.searchFocused = true; cx.notify(); });
    this.search.on("blur", (_e, cx) => { this.searchFocused = false; cx.notify(); });
    // The ask block's reply box (one paragraph) and the Local note box. One of each per copy: the issue shown swaps
    // its draft in (issueEl), and every keystroke keeps the draft per issue, in memory.
    this.replyInput = InputState.new({ placeholder: "Reply to the agent" });
    this.replyInput.on("change", (_e, cx) => { if (this.replyFor) this.nav.setDraft(this.replyFor, "reply", this.replyInput.value()); cx.notify(); });
    this.replyInput.on("submit", (_e, cx) => { if (this.replyFor) this.replyFromBox(this.replyFor, cx); });
    this.replyInput.on("focus", (_e, cx) => { this.replyFocused = true; cx.notify(); });
    this.replyInput.on("blur", (_e, cx) => { this.replyFocused = false; cx.notify(); });
    this.noteInput = TextareaState.new({ placeholder: "Add a local note…", rows: 2 });
    this.noteInput.on("change", (_e, cx) => { if (this.replyFor) this.nav.setDraft(this.replyFor, "note", this.noteInput.value()); this.noteError = null; cx.notify(); });
    this.noteInput.on("submit", (e, cx) => { if (e?.secondary) this.addNote(cx); });
    this.noteInput.on("focus", (_e, cx) => { this.noteFocused = true; cx.notify(); });
    this.noteInput.on("blur", (_e, cx) => { this.noteFocused = false; cx.notify(); });
    this.askBusy = new Map(); // issue id → { sending, phase, choice } while a reply goes, or { hint, error } after one failed
    this.typed = new Map(); // issue id → { post, text, session, before }: typed into the terminal, not yet saved. Never typed again.
    this.jumped = new Map(); // issue id → when Go to terminal was used (the hint asks "Answered there?")
    this.saving = new Set(); // issue ids with a save or a clear in flight: a second Mark done or d waits for it
    if (checking()) { this.loadSample(); return; }
    cx.timer.every(60_000, (cx) => { this.model.tick(); this.washComment = null; this.now = Date.now(); cx.notify(); });
    cx.timer.every(10_000, (cx) => this.loadConfig(cx)); // a local file; follows `hgs login` to another hub
    this.loadConfig(cx);
    if (this.role === "board") this.registerBoardTab();
    this.resolveHosts(cx);
    this.commands(cx);
  }

  /** Key commands and toast actions for this mod ("focus", "open"). */
  commands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const a = commandAction(await nextCommand(), this.role);
        if (a?.kind === "focus") this.handle?.focus();
        else if (a?.kind === "boardTab") this.openBoardTab();
        else if (a?.kind === "filterMenu") this.openFilterMenu(a.menu);
        else if (a?.kind === "boardView") this.setBoardView(a.view);
        else if (a?.kind === "open" && this.role === "board" && this.layoutInfo().w >= 1100) { this.nav.board.selection = a.id; this.detailId = a.id; this.handle.focus(); }
        else if (a?.kind === "open") { this.nav.push({ kind: "issue", id: a.id }); this.handle.focus(); }
        cx.notify();
      }
    });
  }

  loadSample() {
    this.model.applySnapshot(SAMPLE_ISSUES, SAMPLE_META);
    setLabelColors(SAMPLE_META.labelColors);
    this.model.setMe(SAMPLE_META.me);
    this.model.sync = SAMPLE_SYNC;
    this.model.connection("live");
    this.connection = "live";
    this.cfg = { hubUrl: "http://127.0.0.1:7418", token: "sample" };
    // Popup states the gallery draws (they must be made here, not in render).
    this.samplePopups = [
      new PopupCopy(null, this.handle, { menu: "row", ...rowMenuSpec(this.model.issue("12"), SAMPLE_META.repo, { subtitle: "claude" }) }),
      new PopupCopy(null, this.handle, { menu: "cycle", title: "Sync cycle", lines: [["Next", "12:46"]], groups: [] }),
      new OutputPopup(this.handle, { menu: "output", title: "review-codex-108 review · finished", text: "All checks pass." }),
      new SortPopup(this.handle, { menu: "sort", current: "updated:desc" }),
      new AgentsPopup(this.handle, { menu: "issueAgents", ...agentsPopup(this.model.issue("108"), SAMPLE_AGENTS["108"]) }),
      ...FILTER_KINDS.map((kind) => new FilterPopup(this.handle, { menu: "filter", kind, data: this.filterData(), current: { label: ["bug"], assignee: "alex" } })),
    ];
  }

  // ------------------------------------------------------------------ connection

  loadConfig(cx) {
    cx.spawn(async (cx) => {
      const text = await readTextFile(CONFIG()).catch(() => null);
      const cfg = parseConfig(text);
      this.launch = parseLaunch(parseRaw(text));
      const action = configAction(this.cfg, cfg, this.connection);
      if (action === "none") return;
      if (action === "signOut") { this.stopLive(); this.cfg = null; this.setConn("signedOut"); cx.notify(); return; }
      this.connect(cx, cfg);
      cx.notify();
    });
  }

  connect(cx, cfg) {
    this.stopLive();
    if (this.cfg && this.cfg.hubUrl !== cfg.hubUrl) this.model.connection("signedOut"); // another hub: drop its copy
    this.cfg = cfg;
    this.api = createApi({ fetch: (url, o) => fetch(url, o), baseUrl: cfg.hubUrl, token: cfg.token });
    this.setConn("connecting");
    cx.spawn(async (cx) => {
      const live = createLive({
        connect: (url) => WebSocket.connect(url), url: wsUrl(cfg.hubUrl), token: cfg.token,
        onState: (st, info) => { this.setConn(st, info); cx.notify(); },
        onSnapshotRequired: (seq) => { void this.loadSnapshot(cx, seq); },
        onEvent: (e) => { this.onEvent(e); cx.notify(); },
        sleep: (ms) => cx.sleep(ms),
      });
      this.live = live;
      await live.done;
    });
  }

  stopLive() { this.live?.stop(); this.live = null; }

  setConn(st, info) {
    if (st === "live" && this.connection !== "live") this.liveSince = Date.now();
    this.connection = st;
    this.retryIn = info?.retryIn ?? null;
    this.model.connection(st);
  }

  async loadSnapshot(cx, seq) {
    this.model.beginSnapshot(seq);
    try {
      const [meta, issues, sync] = await Promise.all([this.api.meta(), this.api.list({}), this.api.sync()]);
      this.model.applySnapshot(issues, meta, seq);
      setLabelColors(meta.labelColors);
      this.model.setMe(meta.me);
      this.model.sync = sync;
      this.copyAt = Date.now();
      const saved = shared(this.filtersKey());
      if (saved && typeof saved === "object") { this.filters = { ...saved }; if (saved.q) this.search.set_value(saved.q); }
      void this.loadFilterData().then(() => cx.notify());
    } catch (e) {
      this.model.cancelSnapshot();
      if (e instanceof AuthError) this.setConn("refused");
      else if (!(e instanceof UnreachableError)) console.log(`herdr-gh-sync: snapshot failed: ${e.message}`);
    }
    cx.notify();
  }

  onEvent(e) {
    const { changedIds } = this.model.applyEvent(e);
    // A typed reply waiting for Mark done belongs to its flag: once that flag is cleared or replaced, drop it.
    for (const id of changedIds ?? []) {
      const t = this.typed?.get(id), cur = this.model.issue(id);
      if (!t || typedValid(t, cur)) continue;
      this.typed.delete(id);
      this.askBusy.delete(id);
      const title = typedDropTitle(t, cur);
      if (title) this.toast(title, `Your earlier reply to ${t.session} won't be saved.`, "info", id);
    }
    this.lastEventAt = Date.now();
    if (e.type.startsWith("issue.") || e.type.startsWith("comment.")) this.copyAt = Date.now();
  }

  resolveHosts(cx) {
    cx.spawn(async (cx) => {
      try { this.hostnames.set(null, (await exec("hostname")).stdout.trim()); } catch { /* no hostname: no local matches */ }
      for (const m of machines()) {
        if (m.name == null || m.layout !== "ready") continue;
        try { this.hostnames.set(m.name, (await exec("hostname", [], { on: m.name, timeout: 5000 })).stdout.trim()); } catch { /* offline */ }
      }
      cx.notify();
    });
  }

  /** Archive folds by default (Settings › Fold Archive by default); a click saves the choice per person, shared by the
   *  panel, the Board and the Table (pane-design v3). Signed out it lives in memory. */
  archiveFolded() {
    const saved = this.model.me ? shared(perPerson("archiveFold", this.cfg, this.model.me)) : this.localArchiveFold;
    return typeof saved === "boolean" ? saved : parsePrefs(shared(PREFS_KEY)).foldArchive;
  }
  setArchiveFold(v) { if (this.model.me) setShared(perPerson("archiveFold", this.cfg, this.model.me), v); else this.localArchiveFold = v; }
  filtersKey() { return perPerson("filters", this.cfg, this.model.me); }
  sortKey() { return perPerson("sort", this.cfg, this.model.me); }

  /** The one sort, per person like the filters; signed out it lives in memory. Unknown values read as board order. */
  sortNow() { return parseSort(this.model.me ? shared(this.sortKey()) : this.localSort); }
  setSort(sort) {
    if (this.model.me) setShared(this.sortKey(), formatSort(sort)); else this.localSort = formatSort(sort);
  }

  /** ⇧S or the Sort button: the sort menu; its picks come back through applyPick. */
  openSortMenu(viaKey = false) {
    const sort = this.sortNow();
    const nonce = this.picks.request("sort", null, null, null, { multi: true });
    openOverlay({ mod: "herdr-gh-sync", ...(viaKey ? { kind: "dialog", modal: false } : { kind: "popup", at: "pointer" }), width: 240, height: SORT_MENU_MAX_HEIGHT,
      props: { menu: "sort", current: formatSort(sort), nonce, owner: this.owner } });
  }

  /** Filters are per person, shared by the docked copy and splits (never localStorage). */
  setFilters(f) {
    this.filters = f;
    if (this.model.me) setShared(this.filtersKey(), f);
  }

  // ------------------------------------------------------------------ popups (one writer: results come back here)

  openPick(kind, spec, { issue = null, field = null, viaKey = false, width = 260 } = {}) {
    const nonce = this.picks.request(kind, issue?.id ?? null, issue?.version ?? null, field, { multi: !!spec.multi });
    const size = { width, height: popupHeight(spec) };
    openOverlay({ mod: "herdr-gh-sync", ...(viaKey ? { kind: "dialog", modal: false } : { kind: "popup", at: "pointer" }), ...size, props: { menu: kind, nonce, owner: this.owner, ...spec } });
  }

  takePicks(cx) {
    const pick = this.picks.accept(shared(PICK_KEY));
    if (pick) afterRender(cx, (cx) => this.applyPick(pick, cx));
  }

  async applyPick(pick, cx) {
    if (pick.kind === "filter") { this.setFilters(setFilter(this.filters, pick.value.key, pick.value.value)); return; }
    if (pick.kind === "sort") { this.setSort(parseSort(pick.value)); return; }
    if (pick.kind === "filters") { this.openFilterMenu(pick.value); return; }
    await this.applyPickAction(pick, cx);
  }

  /** f or the header's filter icon (narrow panes): pick which filter, then its menu. */
  openFilters(viaKey) {
    const NAME = { assignee: "Assignee", label: "Label", worker: "Worker", state: "State" };
    const options = FILTER_KINDS.map((k) => { const t = filterButtonText(k, this.filters); return { value: k, text: t === NAME[k] ? NAME[k] : `${NAME[k]}: ${t}` }; });
    this.openPick("filters", { title: "Filter by", groups: [{ options }], footnote: "Saved for you on this hub" }, { viaKey, width: 240 });
  }

  /** A GitHub-style filter menu at the button (design §8, §10): it writes the filter back through a pick. */
  openFilterMenu(kind, viaKey = false) {
    const go = () => {
      const data = this.filterData();
      const menu = filterMenu(kind, data, this.filters, "");
      const nonce = this.picks.request("filter", null, null, null, { multi: kind === "label" });
      openOverlay({ mod: "herdr-gh-sync", ...(viaKey ? { kind: "dialog", modal: false } : { kind: "popup", at: "pointer" }), width: 300, height: filterMenuHeight(menu),
        props: { menu: "filter", kind, data, current: this.filters, nonce, owner: this.owner } });
    };
    if (kind === "worker" && this.api) { this.refreshWorkers().finally(go); return; }
    go();
  }

  /** The menus' rows: users, labels (with colors) and workers from the hub, loaded with the snapshot. */
  filterData() {
    const meta = this.model.meta;
    const labels = menuLabels(this.hubLabels, meta?.labels);
    const users = this.hubUsers?.length ? this.hubUsers : (meta?.assignable ?? []).map((login) => ({ login, hubUser: null }));
    const workers = (this.hubWorkers ?? this.model.all().filter((i) => i.claim).map((i) => ({ worker: i.claim.worker, issue: i.number ?? i.id, since: i.claim.since, owner: i.claim.owner })))
      .map((w) => ({ ...w, title: w.title ?? this.model.issue(String(w.issue))?.fields.title ?? null }));
    return { me: this.model.me, users, labels, workers };
  }

  async loadFilterData() {
    const [labels, users] = await Promise.all([this.api.labels().catch(() => null), this.api.users().catch(() => null)]);
    if (Array.isArray(labels)) this.hubLabels = labels;
    if (Array.isArray(users)) this.hubUsers = users;
    await this.refreshWorkers();
  }

  async refreshWorkers() {
    const w = await this.api.workers().catch(() => null);
    if (Array.isArray(w)) this.hubWorkers = w;
  }

  login() { run("terminal.open", { argv: ["hgs", "login"], place: "down" }); }

  async close() { this.stopLive(); }

  // ------------------------------------------------------------------ render

  layoutInfo() {
    const { width: w, height: h } = this.size; // logical px (logicalSize in on_size_change)
    return { w, h, bp: breakpoint(w), hm: heightMode(h) };
  }

  render(cx) {
    if (this.role === "menu") return this.popup.render(style());
    if (this.role === "button") return this.button.render();
    if (checking() && this.role === "main") return this.gallery(cx);
    if (this.role === "board") return this.renderBoardTab(cx);
    return this.renderPane(cx);
  }

  /** `herdr-app check` renders once: draw every screen at several sizes so the check materializes them all. */
  gallery(cx) {
    const keep = { size: this.size, nav: this.nav, connection: this.connection };
    const shot = (width, height, view, connection = "live", extra = () => {}) => {
      this.size = { width, height };
      this.nav = createNav();
      if (view) this.nav.push(view);
      this.connection = connection;
      extra();
      const el = v_flex().w(width).h(height).flex_none().child(this.renderPane(cx));
      this.filters = {}; this.styleOverride = undefined;
      return el;
    };
    // Only the first shot draws every row (over 60: the virtual list); the others show four (#108, #12, #13, #3).
    const few = () => { this.filters = { q: "u" }; };
    // One shot per distinct screen/state: the check renders the whole gallery in one pass under Herdr's
    // time limit, and duplicates only made it flaky ("interrupted").
    const panes = [
      shot(340, 800), shot(240, 500, null, "live", few), shot(600, 380, null, "live", few),
      shot(340, 800, { kind: "issue", id: "108" }), shot(240, 600, { kind: "issue", id: "3" }),
      shot(960, 700, { kind: "issue", id: "108" }), shot(368, 720, { kind: "issue", id: "7" }),
      shot(340, 600, { kind: "settings" }),
      shot(340, 400, null, "unreachable", few),
      shot(340, 400, null, "signedOut"), shot(340, 400, null, "refused"), shot(340, 400, null, "live", () => { this.filters = { q: "zzz" }; }),
    ];
    const tab = (width, height, view, detailId = null, sel = detailId) => {
      this.size = { width, height }; this.nav = createNav(); if (view) this.nav.push(view); this.role = "board"; this.detailId = detailId;
      if (sel) this.nav.board.selection = sel; // the selected row draws its open buttons
      const el = v_flex().w(width).h(height).flex_none().child(this.renderBoardTab(cx));
      this.role = "main"; this.detailId = null;
      return el;
    };
    few(); panes.push(tab(720, 520, { kind: "issue", id: "13" }));
    this.viewOverride = "board"; panes.push(tab(760, 520, null)); this.viewOverride = undefined;
    // A customised table that overflows sideways, mid-move (the lifted header and drop marker mod/ui/table.js draws), with
    // #108's detail beside it: one shot, the check has a time limit. Its rows are few (a plain list, so the check
    // materializes every cell): #108 draws the v2.6 Local and Agent cells and, selected, its open button.
    this.layoutOverride = { v: 1, order: ["local", "status", "progress", "agent", "assignees", "sort"], widths: { progress: 260, assignees: 220 }, titleMin: 280, statusDir: "desc" };
    this.colDrag = { kind: "move", id: "progress", x0: 700, x: 560, start: 260, slot: 1, live: true };
    this.filters = { q: "u" }; // four rows (#108 dirty, #12 clean, #13, #3) keep the check inside its time limit
    panes.push(tab(1100, 460, null, "108"));
    this.filters = {}; this.layoutOverride = this.colDrag = this.colPreview = undefined;
    Object.assign(this, keep);
    const s = style();
    const buttons = [{ panelShown: true, active: "issues", connection: "live" }, { needsYou: 2, connection: "live" }, { connection: "unreachable" }]
      .map((o) => v_flex().w(92).h(42).flex_none().child(issuesButton(s, buttonView({ panelShown: false, active: null, sync: null, ...o }), () => {})));
    return v_flex().id("gallery").children(buttons).children(panes).children(this.samplePopups.map((p) => v_flex().w(280).h(300).child(p.render(s))));
  }

  /** "starting…" for two minutes after Start, until the claim shows. */
  startingOf(i) {
    const t = this.starting.get(i.id);
    return t != null && !i.claim ? startingText(t, this.now) : null;
  }

  /** The Start settings editors take the saved values (from an event handler or spawn, never render). */
  syncStartEditors() {
    this.startName.set_value(this.launch.name);
    this.startPrompt.set_value(this.launch.prompt);
    this.reviewPrompt.set_value(this.launch.reviewPrompt);
  }

  loadKnownAgents(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const list = (await knownAgents()).filter((a) => a.installed && Array.isArray(a.run) && a.run.length);
        this.knownKeys = list.map((a) => a.key);
        this.knownRun = new Map(list.map((a) => [a.key, a.run]));
      } catch { /* the picker just stays empty */ }
      cx.notify();
    });
  }

  /** Runs `hgs` for each command in turn, then re-reads config.json into this.launch and the editors. */
  saveCommands(cmds, cx, okNote = null) {
    if (!cmds.length || checking()) return;
    cx.spawn(async (cx) => {
      this.startNote = null;
      try {
        for (const args of cmds) {
          const r = await exec("hgs", args);
          if (r.code !== 0) { this.startNote = `hgs: ${r.stderr.trim() || r.stdout.trim()}`; break; }
        }
        this.launch = parseLaunch(parseRaw(await readTextFile(CONFIG()).catch(() => null)));
        this.syncStartEditors();
        if (!this.startNote) this.startNote = okNote;
      } catch (e) { this.startNote = `Couldn't run hgs (${e.message}). Is it on your PATH?`; }
      cx.notify();
    });
  }

  /** One Start setting through `hgs config set|unset`. value null: reset to default. */
  saveStart(key, value, cx) {
    this.saveCommands(settingsSaves(key, key === "agent" ? { key: value, run: this.knownRun.get(value) ?? [] } : value), cx);
  }

  /** Save the claim name and both prompts that differ from what's saved. */
  saveStartText(cx) {
    const l = this.launch, now = { name: this.startName.value().trim(), prompt: this.startPrompt.value(), reviewPrompt: this.reviewPrompt.value() };
    const cmds = [];
    for (const [k, def] of [["name", DEFAULT_CLAIM_NAME], ["prompt", DEFAULT_START_PROMPT], ["reviewPrompt", DEFAULT_REVIEW_PROMPT]]) {
      if (now[k] !== l[k]) cmds.push(...settingsSaves(k, now[k] === def || now[k] === "" ? null : now[k]));
    }
    this.saveCommands(cmds, cx, "Saved.");
  }

  /** After a render: publish my runs for Herdr's sidebar (only when they changed) and poll reviewers while any review is pending.
   *  Nothing here runs under `herdr-app check`, and nothing runs inside render itself (afterRender). */
  afterRuns(cx) {
    if (checking() || !cx || !this.model.hasSnapshot || !["main", "board", "split"].includes(this.role)) return;
    if (this.runsQueued) return;
    this.runsQueued = true;
    // afterRender's work, minus its trailing cx.notify(): that would re-render every time and loop.
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      this.runsQueued = false;
      const r = this.runsNow();
      const issues = this.model.all();
      this.publishRuns(r, issues);
      if (reviewsPending(issues)) this.pollReviewers(cx);
      this.heartbeat(cx);
      this.localTick(cx);
    });
  }

  /** Publish { at, runs } when the runs changed or the 30 s heartbeat is due. Called from spawns only, never from render. */
  publishRuns(r, issues) {
    const map = runsShared(issues.filter((i) => i.claim).map((i) => ({ issue: i, agent: r.agentFor(i) })), this.model.owner);
    this.lastRunsMap = map;
    const now = Date.now();
    if (publishNeeded(shared(RUNS_KEY), map, now)) setShared(RUNS_KEY, runsValue(map, new Date(now).toISOString()));
  }

  /** One timer per pane copy: while my runs are non-empty, republish every 30 s so readers see the key is alive. */
  heartbeat(cx) {
    if (this.hb || !this.lastRunsMap || Object.keys(this.lastRunsMap).length === 0) return;
    this.hb = true;
    cx.spawn(async (cx) => {
      try {
        while (this.lastRunsMap && Object.keys(this.lastRunsMap).length > 0) {
          await cx.sleep(RUNS_HEARTBEAT_MS);
          this.runs = null;
          this.publishRuns(this.runsNow(), this.model.all());
        }
      } finally { this.hb = false; }
    });
  }

  /** hc ls --all --json every 15 s while a review is pending; one hc get per newly finished reviewer for its exit code. */
  pollReviewers(cx) {
    if (this.reviewPoll) return;
    this.reviewPoll = true;
    cx.spawn(async (cx) => {
      try {
        while (reviewsPending(this.model.all())) {
          try {
            const ls = await exec("hc", ["ls", "--all", "--json"]);
            if (ls.code === 0) {
              const list = JSON.parse(ls.stdout);
              for (const address of exitCodesToRead(reviewRows(list, this.exitCodes), this.exitCodes)) {
                const g = await exec("hc", ["get", address]);
                this.exitCodes.set(address, g.code === 0 ? exitCodeOf(g.stdout) : null);
              }
              this.revRows = reviewRows(list, this.exitCodes);
              cx.notify();
            }
          } catch { /* hc missing or odd output: try again next round */ }
          await cx.sleep(15_000);
        }
      } finally { this.reviewPoll = false; this.revRows = null; cx.notify(); }
    });
  }

  renderPane(cx) {
    const s = style(this.styleOverride);
    this.styleNow = s;
    this.takePicks(cx);
    if (this.role === "main") this.takeOpenRequest();
    this.runs = null;
    this.afterRuns(cx);
    const L = this.layoutInfo();
    const view = this.nav.top();
    const screen = screenFor({ connection: this.connection, hasSnapshot: this.model.hasSnapshot, view });
    L.bp = screenBreakpoint(L.w, this.role, screen);
    const sync = this.model.sync;
    const h = headerView({ view, bp: L.bp, h: L.h, filtersActive: activeFilters(this.filters), sync: screen === "board" || screen === "issue" ? sync : null, connection: this.connection, split: this.role === "split", boardButton: this.role === "main" });
    const bannerList = this.model.hasSnapshot ? bannerView(sync, this.connection, L.h, { copyAt: this.copyAt, retryIn: this.retryIn }) : [];
    const title = this.model.meta?.project?.title || "herdr-gh-sync";
    const agentsV = this.agentsView(L);
    let root = v_flex().id("root").size_full().min_h(0).overflow_hidden().bg(s.r.paneBg).text_color(s.r.text).text_size(s.ts(13))
      .on_size_change((size, cx) => { this.size = logicalSize(size, settings()?.zoom); cx.notify(); })
      .track_focus(this.handle)
      .on_mouse_down("left", () => this.handle.focus())
      .on_key_down((e, cx) => this.onKey(e, cx));
    if (this.role === "main") root = root.rounded(s.rad(10)).border_1().border_color(s.r.divider);
    return root
      .child(header(s, h, { title, subtitle: view.kind === "settings" ? "· Settings" : L.bp === "wide" || L.bp === "board" ? `· ${this.model.all().length} issues` : "· Board", issue: screen === "issue" ? this.issueHeader(view.id, L) : null, agentsCount: this.model.myClaims().length,
        onIcon: (name, e, cx) => this.onIcon(name, e, cx), onCycle: (e, cx) => this.openCycle(), cycleTip: sync ? cycleText(sync, "board", this.now) : "" }))
      .when(h.cycle === "strip", (x) => x.child(cycleStrip(s, cycleText(sync, L.bp, this.now), this.connection)))
      .child(banners(s, bannerList))
      .when(screen === "board" && L.hm !== "tiny" && L.bp !== "narrow", (x) => x.child(this.filterBarEl(s, L)))
      .when(screen === "board" && (L.bp === "narrow" || L.hm === "tiny") && (this.searchOpen || this.filters.q), (x) => x.child(this.filterBarEl(s, L)))
      .child(this.body(s, screen, L, { used: 44 + (h.cycle === "strip" ? 28 : 0) + bannerList.reduce((n, b) => n + (b.oneLine ? 28 : 52), 0) + (screen === "board" ? this.filterBarH(L) : 0) + (screen === "board" ? myAgentsHeight(agentsV) : 0) }, cx))
      .when(screen === "board" && this.role === "main", (x) => { const el = myAgents(s, agentsV, { onOpen: (id, cx) => this.open(id, cx), onPopup: () => this.openAgents() }); return el ? x.child(el) : x; });
  }

  /** "Open in panel" from a Board tab: push that issue here (once per request). */
  takeOpenRequest() {
    const o = takeOpen(shared(OPEN_KEY), this.openSeen);
    if (!o) return;
    this.openSeen = o.nonce;
    if (this.nav.top().kind !== "issue" || this.nav.top().id !== o.id) this.nav.push({ kind: "issue", id: o.id });
  }

  agentsView(L) { return myAgentsView(this.model.myClaims(), agents(), this.hostnames, { now: this.now, bp: L.bp, hm: L.hm }); }

  openAgents() {
    const v = this.agentsView(this.layoutInfo());
    this.openPick("agents", { title: `My agents ${v.rows.length}`, groups: [{ options: v.rows.map((r) => ({ value: r.issue, text: `${r.worker} · ${r.idText} ${r.title}`, icon: "agent", hint: `${r.age} · ${r.label}` })) }] }, { width: 320 });
  }

  openSettings(cx) {
    this.urlInput.set_value(this.cfg?.hubUrl ?? "");
    this.urlNote = null;
    this.editingUrl = false;
    this.startNote = null;
    this.syncStartEditors();
    this.loadKnownAgents(cx);
    this.nav.push({ kind: "settings" });
    cx?.notify(); // without it a click opened Settings only on the next redraw
  }

  settingsEl(s, L, cx) {
    if (cx) this.settingsTicker(cx);
    const prefs = parsePrefs(shared(PREFS_KEY));
    return settingsPane(s, settingsView({ cfg: this.cfg, meta: this.model.meta, sync: this.model.sync, connection: this.connection, since: this.liveSince, lastEventAt: this.lastEventAt,
      latencyMs: this.latencyMs, filters: this.filters, prefs, configPath: CONFIG(), version: VERSION, now: this.now, launch: this.launch, knownAgents: this.knownKeys }), {
      startInputs: { name: this.startName, prompt: this.startPrompt, review: this.reviewPrompt }, startNote: this.startNote,
      onPickAgent: (key, cx) => this.saveStart("agent", key, cx), onSaveStart: (_e, cx) => this.saveStartText(cx),
      onResetStart: (key, cx) => this.saveStart(key, null, cx),
      urlInput: this.urlInput, saveNote: this.urlNote, editingUrl: this.editingUrl || !this.cfg,
      onEditUrl: (_e, cx) => { this.editingUrl = !this.editingUrl; this.urlNote = null; this.urlInput.set_value(this.cfg?.hubUrl ?? ""); cx.notify(); },
      onSaveUrl: (_e, cx) => this.saveUrl(cx), onLogin: () => this.login(),
      onPref: (key, value, cx) => this.onPref(key, value, cx),
      onResetFilters: (_e, cx) => { this.search.set_value(""); this.setFilters({}); cx.notify(); },
    });
  }

  /** While Settings shows: a 1 s data timer for the countdown, and a timed GET /sync (latency) every 15 s. */
  settingsTicker(cx) {
    if (this.settingsTimer || checking()) return;
    let n = 0;
    this.pollSync(cx);
    this.settingsTimer = cx.timer.every(1000, (cx) => {
      if (this.nav.top().kind !== "settings") { this.settingsTimer?.cancel(); this.settingsTimer = null; return; }
      this.now = Date.now();
      if (++n % 15 === 0) this.pollSync(cx);
      cx.notify();
    });
  }

  pollSync(cx) {
    if (!this.api || this.connection !== "live") return;
    cx.spawn(async (cx) => {
      try { const r = await timed(() => this.api.sync()); this.latencyMs = r.ms; this.model.sync = r.value; } catch { this.latencyMs = null; }
      cx.notify();
    });
  }

  saveUrl(cx) {
    const url = this.urlInput.value().trim();
    if (!/^https?:\/\/\S+$/.test(url)) { this.urlNote = "Enter the hub's http:// URL."; cx.notify(); return; }
    cx.spawn(async (cx) => {
      try {
        const r = await exec("hgs", ["config", "set", "hubUrl", url]);
        this.urlNote = r.code === 0 ? "Saved. The pane reconnects within 10 seconds." : `hgs: ${r.stderr.trim() || r.stdout.trim()}`;
        if (r.code === 0) this.loadConfig(cx);
      } catch (e) { this.urlNote = `Couldn't run hgs (${e.message}). Is it on your PATH?`; }
      cx.notify();
    });
  }

  /** Search row 42 + the buttons row 30 (two rows when a narrow pane wraps them). */
  filterBarH(L) {
    const shown = (L.hm !== "tiny" && L.bp !== "narrow") || this.searchOpen || this.filters.q;
    if (!shown) return 0;
    return filterBarHeight(L.w);
  }

  filterBarEl(s, L, extra = {}) {
    return filterBar(s, { ...extra,
      bp: L.bp, hm: L.hm, input: this.search, q: this.filters.q, searchFocused: this.searchFocused,
      buttons: filterButtons(this.filters, this.filterData()),
      onFocus: () => this.search.focus(),
      onClearQ: (cx) => { this.search.set_value(""); this.setFilters({ ...this.filters, q: "" }); cx.notify(); },
      onOpen: (kind) => this.openFilterMenu(kind),
      onClear: (kind, cx) => { this.setFilters(setFilter(this.filters, kind, null)); cx.notify(); },
      sort: sortButton(this.sortNow()), onSort: () => this.openSortMenu(), onSortClear: (cx) => { this.setSort(BOARD_SORT); cx.notify(); },
    });
  }

  /** Saves one pane option (shared by every copy). */
  onPref(key, value, cx) {
    setShared(PREFS_KEY, setPref(parsePrefs(shared(PREFS_KEY)), key, value));
    cx.notify();
  }

  /** The agent-run inputs for this render: prefs, run and review lookups, and my own blocked issues (they sit in Needs you).
   *  Built once per render (render() and renderBoardTab() clear it first); terminals() and the matching aren't free. */
  runsNow() {
    if (this.runs) return this.runs;
    const all = agents(), owner = this.model.owner;
    const matched = new Map(), runs = new Map();
    const agentFor = (i) => {
      if (!i.claim) return null;
      if (!matched.has(i.id)) matched.set(i.id, matchAgent(i.claim, all, this.hostnames));
      return matched.get(i.id);
    };
    // Live reviewers come from terminals(); once hc ls has been polled (while reviews are pending) its rows, finished ones too, take over.
    const terms = checking() ? [] : reviewTerms(this.revRows, reviewsPending(this.model.all()), terminals().filter((t) => String(t.name ?? "").startsWith("review-")).map((t) => ({ address: t.address, name: t.name, state: "live" })));
    const runOf = (i) => { if (!runs.has(i.id)) runs.set(i.id, runView(i, agentFor(i), owner)); return runs.get(i.id); };
    const reviewsOf = (i) => (terms.length ? reviewChips(i, terms) : []);
    // Local (the shared git snapshot, fresh for 90 s) and the agents running in each issue, once per render.
    const local = checking() ? SAMPLE_LOCAL : localFromShared(shared(LOCAL_KEY), Date.now());
    const roots = checking() ? [] : localRoots(shared(LOCAL_KEY)); // paths don't age: usable from a stale snapshot
    const livePanes = checking() ? [] : panes(), liveTerms = checking() ? [] : terminals();
    const crew = new Map();
    const agentsOf = (i) => {
      if (checking()) return SAMPLE_AGENTS[i.id] ?? [];
      if (!crew.has(i.id)) crew.set(i.id, issueAgents(i, { lead: agentFor(i), run: runOf(i), panes: livePanes, terminals: liveTerms, chips: reviewsOf(i), agents: all, roots }));
      return crew.get(i.id);
    };
    const blocked = blockedIds(this.model.all(), agentFor, owner);
    // The ask's terminal (the flag's, else the claim's) on this machine, and whether Herdr reports it blocked.
    const askLive = { terminals: checking() ? SAMPLE_TERMINALS : liveTerms, hostname: checking() ? "sample" : this.hostnames.get(null) ?? null };
    const asks = new Map();
    const askOf = (i) => {
      if (!asks.has(i.id)) {
        const target = askTarget(i.needsYou ?? i.claim, askLive);
        const at = target.here && target.exists ? all.find((a) => a.address === target.terminal) : null;
        // atPrompt: the target terminal itself is blocked (only then is Esc pressed). blocked: the issue is in Needs you
        // for a blocked agent (the claim's lead, from blockedIds), which may be another terminal than the asker's.
        const atPrompt = at?.status === "blocked";
        asks.set(i.id, { target, blocked: blocked.has(i.id) || atPrompt, atPrompt });
      }
      return asks.get(i.id);
    };
    const goneOf = (i) => !!i.needsYou && !askOf(i).target.exists;
    return (this.runs = { prefs: parsePrefs(shared(PREFS_KEY)), agentFor, blocked,
      runOf, reviewsOf, agentsOf, local, localOf: (i) => localFor(i, local), askOf, goneOf });
  }

  /** The columns as shown: Needs you, the Status columns (Done today's), Archive (placement.js). */
  sectionsNow(runs = this.runsNow()) {
    return this.model.sections(this.filters ?? {}, this.sortNow(), { local: runs.localOf, blocked: runs.blocked, now: Date.now(), goneOf: runs.goneOf });
  }

  /** Per render: the compact Needs you content of an issue (asks.js askCard), its Status's color, and each Status's "n in Needs you". */
  columnCtx(sections, runs = this.runsNow()) {
    const now = Date.now(), opts = this.model.statusOptions();
    const needs = sections.find((x) => x.key === NEEDS_YOU)?.issues ?? [];
    const askOf = (i) => askCard(i, { ...runs.askOf(i), now });
    return { askOf, goneOf: runs.goneOf, colorOf: (i) => opts.find((o) => o.name === i.fields.Status)?.color ?? "GRAY", inNeeds: needsByStatus(needs, { options: opts, now }),
      archiveCount: sections.find((x) => x.key === ARCHIVE)?.count ?? 0 };
  }

  // ------------------------------------------------------------------ board

  /** The panel's folds as drawn: the nav's, with Archive's saved choice (Needs you never folds). */
  boardFolds() {
    const f = new Set(this.nav.board.folds);
    if (this.archiveFolded()) f.add(ARCHIVE); else f.delete(ARCHIVE);
    f.delete(NEEDS_YOU);
    return f;
  }

  boardItems(L) {
    const runs = this.runsNow();
    const sections = this.sectionsNow(runs);
    const folds = this.boardFolds(), cc = this.columnCtx(sections, runs);
    const sel = this.nav.board.selection;
    this.rows = shownRows(sections, folds, this.archiveShown ?? ARCHIVE_PAGE);
    const me = this.model.me;
    const svs = new Map(sections.map((x) => [x.key, sectionView(x, { folded: folds.has(x.key), inNeeds: cc.inNeeds.get(x.key) ?? 0 })]));
    return this.rows.map((r) => {
      if (r.kind === "header") return { kind: "header", key: r.key, selected: sel === r.key, sv: svs.get(r.status) };
      if (r.kind === "empty") return { ...r, text: svs.get(r.status)?.empty ?? "No issues" };
      if (r.kind === "more") return r;
      const i = r.issue;
      const agent = runs.agentFor(i);
      const parent = this.model.parent(i);
      const rv = rowView(i, { bp: L.bp, width: L.w, me, agent, now: this.now, progress: this.model.progress(i), run: runs.runOf(i), reviews: runs.reviewsOf(i), agents: runs.agentsOf(i), starting: this.startingOf(i), startable: startAllowed(i, this.starting?.get(i.id), Date.now()), hovered: this.hoveredRow === i.id, parent: parent ? { id: `#${parent.number ?? parent.id}`, title: parent.fields.title } : null, fresh: this.model.isFresh(i.id), selected: sel === i.id,
        column: r.status, ask: r.status === NEEDS_YOU ? cc.askOf(i) : null, statusColor: cc.colorOf(i) });
      return { kind: "issue", key: i.id, rv, tips: { worker: i.claim ? agentTooltip(i.claim, me, agent) : null } };
    });
  }

  columnItems(sections = this.sectionsNow()) {
    const me = this.model.me, sel = this.nav.board.selection;
    const runs = this.runsNow(), cc = this.columnCtx(sections, runs), archiveFolded = this.archiveFolded();
    const sort = this.sortNow();
    return sections.map((sec) => {
      const cv = columnView(sec, { folded: sec.key === ARCHIVE && archiveFolded, shown: this.archiveShown ?? ARCHIVE_PAGE, inNeeds: cc.inNeeds.get(sec.key) ?? 0, archiveCount: cc.archiveCount, sort });
      return { cv, cards: cv.issues.map((i) => {
        const agent = runs.agentFor(i);
        return { cv: cardView(i, { bp: "board", sort, now: this.now, agent, progress: this.model.progress(i), run: runs.runOf(i), reviews: runs.reviewsOf(i), agents: runs.agentsOf(i), starting: this.startingOf(i), startable: startAllowed(i, this.starting?.get(i.id), Date.now()), hovered: this.hoveredRow === i.id, fresh: this.model.isFresh(i.id), selected: sel === i.id,
          column: sec.key, ask: sec.key === NEEDS_YOU ? cc.askOf(i) : null, statusColor: cc.colorOf(i) }),
          tips: { worker: i.claim ? agentTooltip(i.claim, me, agent) : null } };
      }) };
    });
  }

  /** The column board at M (the panel's board breakpoint and the Board tab): folded columns take 96 px. */
  columnsEl(s, M, o) {
    const sections = this.sectionsNow();
    this.rows = shownRows(sections, this.boardFolds(), this.archiveShown ?? ARCHIVE_PAGE); // j/k walk the cards as drawn
    const cols = this.columnItems(sections), folded = cols.filter((c) => c.cv.folded).length;
    const cw = columnWidth(M.w, cols.length - folded, { min: M.detail ? 200 : 220, folded });
    return columns(s, cols, {
      widths: cw.widths, lead: cw.lead, scroll: cw.scroll, width: M.w, height: Math.max(80, M.h),
      onMenu: (id, e, cx) => this.rowMenu?.(id, e, cx),
      onHover: (id, cx) => { if (this.model.clearFresh(id)) cx.notify(); }, onChip: (chip, e, cx) => this.openChip?.(chip, cx),
      onHoverState: (id, on, cx) => this.hoverRow(id, on, cx), onStart: (id, e, cx) => this.startAgent?.(id, e, cx),
      onMore: (status, cx) => this.showMore(status, cx),
      onFold: (cv, cx) => this.fold(cv.status, cx),
      onEarlier: (cx) => { this.setArchiveFold(false); cx.notify(); },
      onNeedsLine: (status, cx) => {
        const needs = sections.find((x) => x.key === NEEDS_YOU)?.issues ?? [], opts = this.model.statusOptions();
        const first = needs.find((i) => (needsByStatus([i], { options: opts, now: Date.now() }).has(status)));
        if (first) { this.nav.board.selection = first.id; cx.notify(); }
      },
      onAgents: (id, e, cx) => this.openIssueAgents?.(this.model.issue(id)),
      drag: this.cardDrag ? { ...this.cardDrag, home: this.dragHome(this.cardDrag.id) } : null,
      onCardDown: (id, e, cx) => this.cardDown(id, e, cx), onDragMove: (key, e, cx) => this.cardMove(key, e, cx),
      onDragUp: (key, e, cx) => this.cardUp(key, e, cx), onDragCancel: (cx) => { if (this.cardDrag) { this.cardDrag = null; cx.notify(); } },
      ...o,
      onOpen: (id, e, cx) => { if (!this.dragSwallowsClick()) o.onOpen(id, e, cx); },
    });
  }

  // ---------------------------------------------------------------- dragging a card out of Needs you (pane-design v3)

  /** A press on a Needs you card: a drag may start (a flagged one only). A press while one is open ends it instead. */
  cardDown(id, e, cx) {
    if (this.cardDrag) { this.cardDrag = null; cx.notify(); return; }
    this.cardDrag = beginCardDrag(this.model.issue(id), NEEDS_YOU, e.position.x, e.position.y);
  }
  cardMove(key, e, cx) {
    const d = this.cardDrag;
    if (!d) return;
    this.cardDrag = moveCardDrag(d, e.position.x, e.position.y, key);
    if (this.cardDrag.live !== d.live || this.cardDrag.over !== d.over) cx.notify();
  }
  /** The release over column `key`: out of Needs you clears the flag; back inside cancels; no movement is a click. */
  cardUp(key, e, cx) {
    const d = this.cardDrag;
    if (!d) return;
    this.cardDrag = null;
    const r = endCardDrag(d, key);
    if (d.live) this.dragEndedAt = Date.now();
    if (r.clear) this.askClear(r.clear, { version: r.version, key: r.key, how: "drag" }, cx);
    cx.notify();
  }
  /** A card's click right after a drag (its release) must not open the card. */
  dragSwallowsClick() { return !!this.cardDrag?.live || Date.now() - (this.dragEndedAt ?? 0) < 400; }
  /** Where the dragged card lands: its Status column without the flag. */
  dragHome(id) {
    const i = this.model.issue(id);
    return i ? columnOf({ ...i, needsYou: null }, { options: this.model.statusOptions(), now: Date.now() }) : null;
  }

  /** "Show N more" under Archive: 10 more at a time. */
  showMore(status, cx) {
    if (status === ARCHIVE) this.archiveShown = (this.archiveShown ?? ARCHIVE_PAGE) + ARCHIVE_PAGE;
    cx.notify();
  }

  /** Which row or card the pointer is over, for its ▶ Start button. Called from on_hover, never from render. */
  hoverRow(id, on, cx) {
    const next = on ? id : this.hoveredRow === id ? null : this.hoveredRow;
    if (next === this.hoveredRow) return;
    this.hoveredRow = next;
    cx.notify();
  }

  /** Folds or unfolds a section or column: Archive's choice is saved; Needs you never folds by hand. */
  fold(status, cx) {
    if (status === NEEDS_YOU) return;
    if (status === ARCHIVE) { this.setArchiveFold(!this.archiveFolded()); cx.notify(); return; }
    const key = status ?? "__none";
    const f = this.nav.board.folds;
    if (f.has(key)) f.delete(key); else f.add(key);
    cx.notify();
  }

  open(id, cx, beside = false) {
    if (beside) { run("pane.split", { direction: "right", mod: "herdr-gh-sync", props: { issue: id } }); return; }
    this.nav.board.selection = id;
    this.model.clearFresh(id);
    this.nav.push({ kind: "issue", id });
    cx.notify();
  }

  editing() { return this.isEditing(); }

  onKey(e, cx) {
    const view = this.nav.top();
    const a = keyAction(view, e, { editing: this.editing() });
    if (!a) return;
    // In the reply box or the note box: Esc leaves it and keeps the draft; ⌘↵ adds the note.
    if ((a === "cancel" || a === "save") && (this.replyFocused || this.noteFocused)) {
      if (a === "save" && this.noteFocused) this.addNote(cx);
      else if (a === "cancel") this.handle.focus();
      cx.stop_propagation(); cx.notify(); return;
    }
    if (a === "cancel" && this.searchFocused) {
      this.search.set_value(""); this.setFilters({ ...this.filters, q: "" }); this.searchOpen = false; this.searchFocused = false; this.handle.focus();
      cx.stop_propagation(); cx.notify(); return;
    }
    if (this.role === "board" && this.boardTabKey(view, a, cx)) { cx.stop_propagation(); cx.notify(); return; }
    if (this.boardKey(view, a, cx) === false) return;
    if (this.role === "board") this.followSelection();
    cx.stop_propagation();
    cx.notify();
  }

  /** Board actions; false when the key isn't handled here. */
  boardKey(view, a, cx) {
    if (view.kind !== "board") {
      if (a === "back") { if (this.role === "split" && view.kind === "issue") return false; this.nav.back(); this.ivState = { fieldsOpen: false }; return true; }
      if (a === "prev" || a === "next") { this.step(a === "prev" ? -1 : 1); return true; }
      if (a === "openBeside" && view.kind === "issue") { this.open(view.id, cx, true); return true; }
      if (this.issueKey?.(view, a, cx)) return true;
      if (a === "settings") { this.openSettings(cx); return true; }
      return false;
    }
    const b = this.nav.board;
    if (["down", "up", "first", "last", "left"].includes(a)) {
      const sel = b.selection;
      if (a === "left" && sel?.startsWith("§")) { const st = sel.slice(1) || null; if (!this.boardFolds().has(st ?? "__none")) this.fold(st, cx); return true; }
      b.selection = moveSelection(this.rows ?? [], sel, a);
      if (b.selection && !b.selection.startsWith("§")) this.model.clearFresh(b.selection);
      return true;
    }
    if (a === "right" || a === "fold") {
      const sel = b.selection;
      if (!sel?.startsWith("§")) return a === "fold" ? false : true;
      const status = sel.slice(1) || null;
      if (a === "right" && !this.boardFolds().has(status ?? "__none")) return true;
      this.fold(status, cx);
      return true;
    }
    if (a === "open" || a === "openBeside") { if (b.selection && !b.selection.startsWith("§")) this.open(b.selection, cx, a === "openBeside"); return true; }
    if (a === "escape") { if (this.filters?.q) { this.search.set_value(""); this.setFilters({ ...this.filters, q: "" }); } else b.selection = null; return true; }
    if (a === "search") { this.searchOpen = true; this.search.focus(); return true; }
    if (a === "filters") { this.openFilters(true); return true; }
    if (a === "sortMenu") { this.openSortMenu(true); return true; }
    if (a === "github" || a === "agents") {
      const i = b.selection && !b.selection.startsWith("§") ? this.model.issue(b.selection) : null;
      if (i && a === "agents") this.openIssueAgents?.(i, true);
      else if (i) void this.openOnGithub?.(i);
      return true;
    }
    if (a === "settings") { this.openSettings(cx); return true; }
    if (a === "boardTab") { if (this.role === "main") this.openBoardTab(); return true; }
    if (a.startsWith("ask:")) return this.boardAskKey(a, cx);
    return false;
  }

  /** r t d p on a selected Needs you card or row; elsewhere they do nothing (and go through). */
  boardAskKey(a, cx) {
    const sel = this.nav.board.selection;
    const i = sel && !sel.startsWith("§") ? this.model.issue(sel) : null;
    if (!i || !inNeedsYou(i, this.runsNow().blocked)) return false;
    if (a === "ask:reply") {
      if (this.role === "board" && this.openFromTab) this.openFromTab(i.id, null, cx); else this.open(i.id, cx);
      this.focusReply = i.id; // focused once its box is drawn (issueEl)
      return true;
    }
    if (a === "ask:terminal") this.askJump(i.id, cx);
    else if (a === "ask:done") this.askDone(i.id, cx);
    else if (a === "ask:peek") this.askPeek(i.id, cx);
    return true;
  }

  /** The issue view's ask block for i now (asks.js askView), or null. */
  askViewOf(i) {
    if (!i) return null;
    const a = this.runsNow().askOf(i);
    const t = this.typed.get(i.id);
    if (t && !typedValid(t, i)) this.typed.delete(i.id); // its flag went away or was replaced: that reply is done with
    const kept = this.typed.get(i.id);
    return askView(i, { ...a, now: Date.now(), typed: !!kept, unsure: !!kept?.unsure, jumpedAt: this.jumped.get(i.id) ?? null, offline: this.connection !== "live" && !checking() });
  }

  issueHeader(id, L) {
    const i = this.model.issue(id);
    if (!i) return { idText: id, url: null, crumb: null };
    const parent = this.model.parent(i);
    return { idText: issueId(i), url: issueUrl(this.model.meta?.repo, i), crumb: L.bp === "board" && parent ? `› ${issueId(parent)} ${parent.fields.title}` : null };
  }

  openCycle() {
    const y = this.model.sync;
    if (!y) return;
    const lines = [["Last fetch", y.lastCycle ? `${clock(y.lastCycle.finishedAt)} · ${Math.round(y.lastCycle.durationMs / 100) / 10} s · ${y.lastCycle.points} points` : "none yet"],
      ["Next", y.nextCycleAt ? clock(y.nextCycleAt) : "—"],
      ["Budget", y.budget ? `${y.budget.remaining} / ${y.budget.limit}` : "—"]];
    this.openPick("cycle", { title: "Fetch (read only)", lines, footnote: "An admin can fetch early with hgs sync run" }, { width: 280 });
  }

  /** The issue view's data; the view model decides, this only gathers. */
  issueData(i, L, s) {
    const parent = this.parentRef(i), pIssue = this.model.parent(i);
    const runs = this.runsNow();
    const repo = this.model.meta?.repo;
    const lead = runs.agentFor(i), run = runs.runOf(i), reviews = runs.reviewsOf(i);
    const iv = issueView(i, { bp: L.bp, h: L.h, meta: this.model.meta, parent, agents: runs.agentsOf(i), local: runs.localOf(i), now: this.now,
      fetchedAt: this.model.sync?.lastCycle?.finishedAt ?? null, agentState: lead?.status ?? null, run: !!(run || reviews.length) });
    const meta = issueMeta(i, { bp: L.bp, now: this.now, parent });
    const dotOf = (x) => this.model.statusOptions().find((o) => o.name === x.fields.Status)?.color ?? "GRAY";
    const all = agents();
    const line = (x, extra = {}) => ({ id: x.id, idText: issueId(x), title: x.fields.title, ...extra });
    // A linked issue outside the scope is its number only; it opens on github.com.
    const refLine = (ref, extra = {}) => ({ ref, url: repo ? `https://github.com/${repo}/issues/${ref.slice(1)}` : null, ...extra });
    const pp = pIssue ? this.model.progress(pIssue) : null;
    const relations = [
      ...(pIssue ? [line(pIssue, { kind: "parent", kindLabel: "Parent", dot: dotOf(pIssue), progress: pp?.total ? { ...pp, text: `${pp.done}/${pp.total}` } : null })] : []),
      ...this.model.linksOf(i).map((l) => (l.issue ? line(l.issue, { kind: l.kind, kindLabel: l.label, dot: dotOf(l.issue) }) : refLine(l.ref, { kind: l.kind, kindLabel: l.label }))),
    ];
    const tl = this.timelines?.get(i.id)?.events ?? [];
    const open = new Set(openQuestions(i).map((c) => c.id));
    const cvs = new Map(i.comments.map((c) => [c.id, commentView(c, { now: this.now, open })]));
    const prog = i.progress;
    const agent = run || reviews.length ? { run, reviews, set: prog ? `set ${clock(prog.at)} by ${prog.by}` : null,
      reviewMeta: reviews.length ? `round ${Math.max(...reviews.map((c) => c.round))}` : null } : null;
    const md = this.mdContext();
    const kidStatus = (k) => (k.claim ? { text: k.claim.worker, state: matchAgent(k.claim, all, this.hostnames)?.status ?? "claim" } : null);
    const progress = this.model.progress(i);
    return {
      iv, meta, issue: i, start: canStart(i) ? { starting: this.startingOf(i) } : null, bp: L.bp, fieldsOpen: this.ivState.fieldsOpen, washComment: this.washComment,
      statusColor: dotOf(i), agent, relations, md, localBase: runs.local?.base ?? null, agentTip: i.claim ? agentTooltip(i.claim, this.model.me, lead) : null,
      askEl: this.askEl(s, i, L), noteEl: this.noteEl(s, i),
      parentLine: (L.bp === "wide" || L.bp === "board") && pIssue ? { idText: issueId(pIssue), title: pIssue.fields.title } : null,
      subs: { done: progress?.done ?? 0, total: progress?.total ?? 0,
        items: this.model.subIssueRows(i).map((r) => (r.issue ? line(r.issue, { dot: dotOf(r.issue), worker: kidStatus(r.issue) }) : refLine(r.ref))) },
      comments: [...cvs.values()],
      timeline: timelineItems(i.comments, tl, { now: this.now, expanded: this.ivState.folds ?? new Set() }),
      comment: (id) => { const cv = cvs.get(id); return cv ? commentEl(s, cv, { md, washed: this.washComment === cv.id }) : null; },
    };
  }

  /** What markdown needs from the copy: who I am, and #refs that open in this copy (or on github.com). */
  mdContext() {
    const repo = this.model.meta?.repo;
    this.mdOpen ??= new Set();
    return {
      me: this.model.owner ?? this.model.me, repo,
      refTitle: (n) => this.model.issue(String(n))?.fields.title ?? null,
      isOpen: (k) => this.mdOpen.has(k),
      toggle: (k, cx) => { if (this.mdOpen.has(k)) this.mdOpen.delete(k); else this.mdOpen.add(k); cx.notify(); },
      onRef: (n, cx) => { if (this.model.issue(String(n))) this.open(String(n), cx); else if (repo) exec("open", [`https://github.com/${repo}/issues/${n}`]).catch(() => {}); },
      onLink: (url) => { const u = webLink(url); if (u) exec("open", [u]).catch(() => {}); },
    };
  }

  /** GET /issues/:id for the timeline, again whenever the issue changes. */
  loadTimeline(i, cx) {
    this.timelines ??= new Map();
    if (checking()) { this.timelines.set(i.id, { key: "sample", events: SAMPLE_TIMELINE[i.id] ?? [] }); return; }
    if (!this.api || !cx) return;
    const key = `${i.version}:${i.comments.length}:${i.updatedAt}`;
    const cur = this.timelines.get(i.id);
    if (cur?.key === key) return;
    this.timelines.set(i.id, { key, events: cur?.events ?? [] });
    cx.spawn(async (cx) => {
      try {
        const full = await this.api.get(i.id);
        this.timelines.set(i.id, { key, events: Array.isArray(full?.timeline) ? full.timeline : [] });
        cx.notify();
      } catch { /* keep what we had; the next change retries */ }
    });
  }

  parentRef(i) { const p = this.model.parent(i); return p ? { id: issueId(p), title: p.fields.title } : null; }

  /** The ask block at the top of the issue view (only when the issue is in Needs you). */
  askEl(s, i, L) {
    const av = this.askViewOf(i);
    if (!av) return null;
    return askBlock(s, av, {
      input: this.replyInput, focused: this.replyFocused, state: this.askBusy.get(i.id) ?? null, typedText: this.typed.get(i.id)?.text ?? null, wide: L.w >= 760,
      onOption: (n, cx) => this.askOption(i.id, n, cx), onSend: (cx) => this.replyFromBox(i.id, cx),
      onJump: (cx) => this.askJump(i.id, cx), onPeek: (cx) => this.askPeek(i.id, cx), onDone: (cx) => this.askDone(i.id, cx),
      onFocus: () => this.replyInput.focus(),
    });
  }

  /** The Local note box pinned under the timeline. */
  noteEl(s, i) {
    return noteBox(s, { input: this.noteInput, focused: this.noteFocused, empty: !String(this.noteInput.value() ?? "").trim(), flagged: !!i.needsYou,
      saving: this.noteSaving === i.id, note: this.noteError ?? null, onAdd: (cx) => this.addNote(cx), onFocus: () => this.noteInput.focus() });
  }

  /** The issue shown changed: its reply and note drafts go into the boxes (a task: never set state in render). */
  swapDrafts(id, cx) {
    if (this.replyFor === id) return;
    this.replyFor = id;
    this.noteError = null;
    if (checking() || !cx) return;
    afterRender(cx, () => {
      if (this.replyFor !== id) return;
      this.replyInput.set_value(this.nav.draft(id, "reply") ?? "");
      this.noteInput.set_value(this.nav.draft(id, "note") ?? "");
    });
  }

  issueEl(s, L, cx, id = this.nav.top().id) {
    const i = this.model.issue(id);
    if (!i) return states.stateBlock(s, { icon: "search", heading: `Issue ${id} isn't on the board`, text: "It may have left the Project or been deleted on GitHub." });
    this.loadTimeline(i, cx);
    this.swapDrafts(i.id, cx);
    // r on a card: the reply box takes the keyboard once it is drawn (only when there is a box to type in).
    if (this.focusReply === i.id && cx && !checking()) afterRender(cx, () => { if (this.focusReply === i.id) { this.focusReply = null; if (this.askViewOf(i)?.canReply) this.replyInput.focus(); } });
    const { el, commentIndex } = issueBody(s, this.issueData(i, L, s), {
      scroll: this.ivScroll,
      onOpen: (oid, e, cx) => { if (e?.modifiers?.shift) this.open(oid, cx, true); else { this.nav.push({ kind: "issue", id: oid }); cx.notify(); } },
      onStart: (e, cx) => this.startWithAgent(i, cx), onChip: (chip, e, cx) => this.openChip?.(chip, cx),
      onAgent: (row, how, cx) => { void this.agentGo?.(row, how, cx); }, onUrl: (url) => { const u = githubLink(url); if (u) exec("open", [u]).catch(() => {}); },
      onFieldsOpen: (e, cx) => { this.ivState.fieldsOpen = true; cx.notify(); },
      onFold: (key, cx) => { const f = (this.ivState.folds ??= new Set()); if (f.has(key)) f.delete(key); else f.add(key); cx.notify(); },
    });
    this.commentIndex = commentIndex;
    return el;
  }

  /** [ and ]: the previous or next issue in the board's current order. */
  step(dir) {
    this.runs = null;
    const table = this.role === "board" && this.boardViewKind?.() === "table" && this.tableRows; // the rows as last drawn
    const order = table ? this.tableRows.filter((r) => r.kind === "issue").map((r) => r.key) : this.sectionsNow().flatMap((x) => x.issues.map((i) => i.id));
    const at = order.indexOf(this.nav.top().id);
    const next = order[at + dir];
    if (at >= 0 && next) { this.nav.replaceTop({ kind: "issue", id: next }); this.nav.board.selection = next; }
  }

  onIcon(name, _e, cx) {
    if (name === "openBeside") { const v = this.nav.top(); if (v.kind === "issue") this.open(v.id, cx, true); return; }
    if (name === "back") this.nav.back();
    else if (name === "settings") this.openSettings(cx);
    else if (name === "agents") this.openAgents();
    else if (name === "filter") this.openFilters(false);
    else if (name === "more") { const v = this.nav.top(); if (v.kind === "issue") this.rowMenu(v.id, _e, cx); }
    else if (name === "search") { this.searchOpen = true; this.search.focus(); }
    else if (name === "boardTab") this.openBoardTab();
    else if (name === "github") { const v = this.nav.top(); if (v.kind === "issue") void this.openOnGithub(this.model.issue(v.id)); }
    cx.notify();
  }

  body(s, screen, L, o, cx) {
    switch (screen) {
      case "signedOut": return states.signedOut(s, () => this.login());
      case "refused": return states.refused(s, () => this.login());
      case "unreachable": return states.unreachable(s, this.retryIn != null ? `Reconnecting · next try in ${this.retryIn} s` : "Reconnecting…");
      case "loading": return states.skeleton(s);
      case "board": if (isEmptyResult(this.model.sections(this.filters, this.sortNow()), this.filters)) {
        return states.emptySearch(s, this.filters.q, (_e, cx) => { this.search.set_value(""); this.setFilters({ ...this.filters, q: "" }); cx.notify(); }, (_e, cx) => { this.search.set_value(""); this.setFilters({}); cx.notify(); });
      }
      if (L.bp === "board") {
        return this.columnsEl(s, { w: L.w, h: L.h - o.used }, { onOpen: (id, e, cx) => this.open(id, cx, e?.modifiers?.shift) });
      }
      return board(s, this.boardItems(L), {
        height: Math.max(60, L.h - o.used),
        onFold: (sv, cx) => this.fold(sv.status, cx), onMore: (status, cx) => this.showMore(status, cx), onOpen: (id, e, cx) => this.open(id, cx, e?.modifiers?.shift),
        onMenu: (id, e, cx) => this.rowMenu?.(id, e, cx), onHover: (id, cx) => { if (this.model.clearFresh(id)) cx.notify(); },
        onChip: (chip, e, cx) => this.openChip?.(chip, cx), onHoverState: (id, on, cx) => this.hoverRow(id, on, cx), onStart: (id, e, cx) => this.startAgent?.(id, e, cx), 
        onAgents: (id, e, cx) => this.openIssueAgents?.(this.model.issue(id)),
      });
      case "issue": return this.issueEl(s, L, cx);
      default: return this.settingsEl(s, L, cx);
    }
  }
}

Object.assign(Pane.prototype, actions, tabs, boardTab, localReader);
export default Pane;
