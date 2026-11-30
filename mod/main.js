// herdr-gh-sync pane: the hub's board, live. Roles: the docked copy (board), a split copy
// (props.issue: one issue), and popup copies (props.menu, opened as a popup or a dialog) that return
// results through setShared. Every decision is in ./lib (tested with bun); ./ui only draws.
import { View } from "gpui-kit";
import { checking, readTextFile, home, exec, machines, agents, props, shared, setShared, run, settings, openOverlay, closeOverlay, nextCommand, notify, terminals, knownAgents, panes, spaces, focused, layout } from "herdr";
import { InputState, TextareaState, ScrollHandle } from "gpui-base";
import { WebSocket } from "websocket";
import { createApi, parseConfig, AuthError, UnreachableError, helloAs, answers, hgsJson, hgsArgs } from "./lib/api.js";
import { parseRegistry, registryPath, hubOf, hubsToShow, legacyHub, personalKey, sameHub, entryOf, dialogSwitches, dialogAnswers } from "./lib/registry.js";
import { spaceRepos, reposOf, foldersToRead, shownRow, hubPlan, spacesKey, parseHubCommand, promptAction, spaceOfRepo, scanFolders, needsMap, applyNeedsEvent, questionToast, elsewhere } from "./lib/spaces.js";
import { activityState, activityCheck, PING_EVERY_MS } from "./lib/activity.js";
import { panelState, PANEL_CHILD } from "./lib/board-tab.js";
// F2's exports (spec 2026-11-30 §6), wired here against the contract.
import { paneState } from "./lib/hubstate.js";
import { reposDialogView, reposDialogHeight, reposDialogKey, hubStateView, panelTitle, projectPickerView, pickerKey, projectChangeView } from "./lib/view.js";
import { SETTINGS_TAB_KEY, parseTab, settingsTabKey } from "./lib/settings.js";
import { reposDialog } from "./ui/repos.js";
import { hubStateBody, hubStrip } from "./ui/hubstate.js";
import { projectPickerCard, projectPickerStrip, projectChangePopup } from "./ui/picker.js";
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
import { localKey, localFor, localFromShared, localRoots } from "./lib/local.js";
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
import { ButtonCopy, tabs, OPEN_KEY, HUBS_KEY } from "./tabs.js";
import { boardTab } from "./boardtab.js";
import { issuesButton } from "./ui/button.js";
import { buttonView, takeOpen } from "./lib/board-tab.js";

const CONFIG = () => `${home()}/.config/herdr-gh-sync/config.json`;
const REGISTRY = () => registryPath(home());
const parseRaw = (text) => { try { return JSON.parse(text); } catch { return null; } };
/** Shared per-person keys are keyed by the repo (owner/name), not the hub URL: a hub's port can change. */
const perPerson = (name, cfg, me, meta) => personalKey(name, cfg?.repo ?? meta?.repo ?? null, me);
/** Shared: when each repo last got a "still here" (ms), so every copy keeps the 5-minute spacing. */
const PING_KEY = "herdr-gh-sync.activityAt";
/** Shared: a Board tab or split asks the panel copy to start a hub ("Try again"), so one copy runs each hub command. */
const HUB_REQ_KEY = "herdr-gh-sync.hubRequest";
/** Shared: bumped after an hgs answer so every copy re-reads the registry now, not in 10 s. */
const REG_NUDGE_KEY = "herdr-gh-sync.registryAt";
/** Shared: the dialog's "See usage in Settings" asks the panel copy to open Settings on that tab. */
const OPEN_SETTINGS_KEY = "herdr-gh-sync.openSettings";

/** Settings › This repo › Project › "Change" (props.menu "project"): F2's 44 px rows; a pick goes back through PICK_KEY. */
class ProjectPopup {
  constructor(handle, p = props() ?? {}) { this.p = p; this.handle = handle; this.seq = 0; handle.focus(); }
  pick(value) {
    setShared(PICK_KEY, { nonce: this.p.nonce, owner: this.p.owner, seq: ++this.seq, value });
    if (this.p.overlay) closeOverlay(this.p.overlay);
  }
  render(s) {
    return v_flex().id("project-popup").size_full().track_focus(this.handle)
      .on_key_down((e, cx) => { if ((e.keystroke ?? e.key) === "escape" && this.p.overlay) { closeOverlay(this.p.overlay); cx.stop_propagation(); } })
      .child(projectChangePopup(s, this.p.vm, { pick: (value) => this.pick(value) }));
  }
}

class Pane extends View {
  init(p, cx) {
    ({ role: this.role, props: this.props } = copyRole(p, props));
    if (this.props?.dialog === "repos") this.role = "dialog";
    this.handle = cx.focus_handle();
    this.size = { width: 340, height: 800 };
    this.reg = parseRegistry(null);
    this.remotes = {}; // folder → origin URL | null, read once per folder (this Mac only)
    if (this.role === "dialog") { this.initDialog(cx); return; }
    if (this.role === "menu") { this.popup = this.props.menu === "output" ? new OutputPopup(this.handle) : this.props.menu === "filter" ? new FilterPopup(this.handle) : this.props.menu === "sort" ? new SortPopup(this.handle) : this.props.menu === "issueAgents" ? new AgentsPopup(this.handle) : this.props.menu === "project" ? new ProjectPopup(this.handle) : new PopupCopy(cx, this.handle); return; }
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
    this.busy = new Set(); // repos with an hgs hub/repo command in flight (never two at once per repo)
    this.startErrors = {}; // repo → hgs's message when its hub didn't start
    this.listeners = new Map(); // repo → { live, map, sync }: the light listeners on every other running hub
    this.usageSyncs = {}; // repo → GET /sync, read once a minute while Settings › GitHub usage shows
    this.used = false; // the pane was used since the last activity check (set by its own handlers only)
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
    cx.timer.every(60_000, (cx) => { this.model.tick(); this.washComment = null; this.now = Date.now(); this.activityTick(cx); cx.notify(); });
    cx.timer.every(10_000, (cx) => this.loadRegistry(cx)); // local files: hubs.json (and config.json for Start settings / legacy)
    // The panel copy drives hubs even while hidden (it may not render then): a cheap look at spaces() every 2 s
    // (watchSpaces compares a key and does nothing when unchanged) and at a Board tab's start request.
    if (this.role === "main") cx.timer.every(2000, (cx) => { this.watchSpaces(cx); this.takeHubRequest(cx); });
    if (this.role === "board") this.registerBoardTab();
    this.loadRegistry(cx, { first: true });
    this.resolveHosts(cx);
    this.commands(cx);
  }

  /** Key commands and toast actions for this mod ("focus", "open"). */
  commands(cx) {
    cx.spawn(async (cx) => {
      this.spawnCx = cx; // a long-lived context for callbacks that come without one
      for (;;) {
        const cmd = await nextCommand();
        const h = parseHubCommand(cmd);
        if (h) { if (this.role === "main") this.onHubCommand(h, cx); continue; }
        const a = commandAction(cmd, this.role);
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

  /** Every 10 s (and on a nudge after an hgs answer): hubs.json, and config.json for the Start settings and the legacy hub.
   *  A change re-follows the shown Space's hub; the panel copy also re-plans the hubs (start, stop, listeners). */
  loadRegistry(cx, { first = false } = {}) {
    cx.spawn(async (cx) => {
      const [regText, cfgText] = await Promise.all([readTextFile(REGISTRY()).catch(() => null), readTextFile(CONFIG()).catch(() => null)]);
      this.launch = parseLaunch(parseRaw(cfgText));
      const reg = parseRegistry(regText);
      const legacy = legacyHub(reg, parseConfig(cfgText));
      const changed = first || JSON.stringify(reg) !== JSON.stringify(this.reg) || !sameHub(legacy, this.legacy);
      this.reg = reg;
      this.legacy = legacy;
      if (first) { await this.readRemotes(); this.spacesSeen = spacesKey(spaces()); }
      if (changed) this.follow(cx);
      else if (this.connection === "refused" || this.connection === "signedOut") this.follow(cx, { force: true }); // a token that changes in place
      if (changed && this.role === "main") await this.reconcile(cx, { load: first });
      if (changed) cx.notify();
    });
  }

  /** Spaces → this Mac's folders → their origin remote, read once per folder (never in render). */
  async readRemotes() {
    this.remotesReading ??= new Set();
    for (const f of foldersToRead(spaces(), this.remotes, { home: home() })) {
      if (this.remotesReading.has(f)) continue;
      this.remotesReading.add(f);
      try {
        const r = await exec("git", ["-C", f, "remote", "get-url", "origin"], { timeout: 5000 });
        this.remotes[f] = r.code === 0 ? r.stdout.trim() : null;
      } catch { this.remotes[f] = null; } // not a folder git knows
      finally { this.remotesReading.delete(f); }
    }
  }

  /** The Local snapshot's shared key for this copy's repo (review I6). */
  localKeyNow() { return localKey(this.cfg?.repo ?? this.model.meta?.repo ?? null); }

  rowsNow() { return spaceRepos(checking() ? [] : spaces(), this.remotes, { home: checking() ? "" : home() }); }

  /** The Space this copy belongs to: a Board tab's own Space, else the shown one. */
  myRow() {
    const rows = this.rowsNow();
    if (this.role === "board" && this.boardTabId) {
      const id = spaces().find((sp) => (sp.tabs ?? []).some((t) => t.id === this.boardTabId))?.id;
      const r = id ? rows.find((x) => x.spaceId === id) : null;
      if (r) return r;
    }
    return shownRow(rows);
  }

  /** The hub this copy should talk to: legacy config.json's until a registry exists; a split keeps the repo it opened with. */
  hubTarget() {
    if (this.legacy) return this.legacy;
    if (this.role === "split" && this.props.repo) return hubOf(this.reg, this.props.repo);
    const row = this.myRow();
    return row?.kind === "repo" ? hubOf(this.reg, row.repo) : null;
  }

  /** Connect to the target hub when it changed (another Space, repo turned on/off, a new port or token). */
  follow(cx, { force = false } = {}) {
    const t = this.hubTarget();
    if (!t) {
      if (this.cfg || this.connection !== "signedOut") { this.stopLive(); this.cfg = null; this.api = null; this.setConn("signedOut"); }
    } else if (force || !sameHub(t, this.cfg) || (t.repo && t.repo !== this.cfg?.repo)) this.connect(cx, t);
    if (this.role === "main") this.syncListeners(cx);
  }

  connect(cx, cfg) {
    this.stopLive();
    const other = this.cfg && (this.cfg.hubUrl !== cfg.hubUrl || this.cfg.repo !== cfg.repo);
    if (other) { // another repo: drop its copy, its menus' data and its views
      this.model.connection("signedOut");
      this.hubLabels = this.hubUsers = this.hubWorkers = null;
      this.timelines = null;
      this.localMain = null; // the Local reader's cached checkout was the old repo's
      if (this.role !== "split") { this.nav = createNav(); this.detailId = null; }
    }
    this.cfg = cfg;
    this.failures = 0;
    this.api = createApi({ fetch: (url, o) => fetch(url, o), baseUrl: cfg.hubUrl, token: cfg.token });
    this.setConn("connecting");
    cx.spawn(async (cx) => {
      if (this.cfg !== cfg) return; // a newer connect() came first
      const live = createLive({
        // The hello says "pane": while one is connected the hub counts Herdr as open (spec 2026-11-30 §2).
        connect: async (url) => helloAs(await WebSocket.connect(url), "pane"), url: wsUrl(cfg.hubUrl), token: cfg.token,
        onState: (st, info) => { if (this.cfg !== cfg) return; this.setConn(st, info, cx); this.publishHubs(cx, this.hubNow()); cx.notify(); },
        onSnapshotRequired: (seq) => { if (this.cfg === cfg) void this.loadSnapshot(cx, seq); },
        onEvent: (e) => { if (this.cfg !== cfg) return; this.onEvent(e); if (e.type === "hub.state") this.publishHubs(cx, this.hubNow()); cx.notify(); },
        sleep: (ms) => cx.sleep(ms),
      });
      if (this.cfg !== cfg) { live.stop(); return; }
      this.live = live;
      await live.done;
    });
  }

  stopLive() { this.live?.stop(); this.live = null; }

  setConn(st, info, cx = null) {
    if (st === "live" && this.connection !== "live") this.liveSince = Date.now();
    this.connection = st;
    this.retryIn = info?.retryIn ?? null;
    this.model.connection(st);
    // The process died (v4 "Hub states"): after 3 failed reconnects the panel copy asks hgs to start it again.
    if (st === "live") this.failures = 0;
    else if (st === "unreachable" || st === "reconnecting") {
      this.failures = (this.failures ?? 0) + 1;
      if (this.failures === 3 && cx && this.role === "main" && this.cfg?.repo && !this.legacy) this.hubCommand("start", this.cfg.repo, cx);
    }
  }

  async loadSnapshot(cx, seq) {
    const cfg = this.cfg, api = this.api; // another Space's repo may be followed by the time this answers
    this.model.beginSnapshot(seq);
    try {
      const [meta, issues, sync] = await Promise.all([api.meta(), api.list({}), api.sync()]);
      if (this.cfg !== cfg) return;
      this.model.applySnapshot(issues, meta, seq);
      setLabelColors(meta.labelColors);
      this.model.setMe(meta.me);
      this.model.sync = sync;
      this.copyAt = Date.now();
      const saved = shared(this.filtersKey());
      if (saved && typeof saved === "object") { this.filters = { ...saved }; this.search.set_value(saved.q ?? ""); }
      else { this.filters = {}; this.search.set_value(""); }
      this.takePendingOpen();
      void this.loadFilterData().then(() => cx.notify());
    } catch (e) {
      if (this.cfg !== cfg) return;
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
    const saved = this.model.me ? shared(perPerson("archiveFold", this.cfg, this.model.me, this.model.meta)) : this.localArchiveFold;
    return typeof saved === "boolean" ? saved : parsePrefs(shared(PREFS_KEY)).foldArchive;
  }
  setArchiveFold(v) { if (this.model.me) setShared(perPerson("archiveFold", this.cfg, this.model.me, this.model.meta), v); else this.localArchiveFold = v; }
  filtersKey() { return perPerson("filters", this.cfg, this.model.me, this.model.meta); }
  sortKey() { return perPerson("sort", this.cfg, this.model.me, this.model.meta); }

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

  async close() {
    this.stopLive();
    for (const l of this.listeners?.values() ?? []) { l.stopped = true; l.live?.stop(); }
    if (this.role === "dialog" && this.dlg && !this.dlg.answered && !checking()) await this.dialogFinish(null, false); // Esc: Not now
  }

  // ------------------------------------------------------------------ render

  layoutInfo() {
    const { width: w, height: h } = this.size; // logical px (logicalSize in on_size_change)
    return { w, h, bp: breakpoint(w), hm: heightMode(h) };
  }

  render(cx) {
    if (this.role === "dialog") return this.renderDialog(cx);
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
    return v_flex().id("gallery").children(buttons).children(panes).children(this.hubGallery(s)).children(this.samplePopups.map((p) => v_flex().w(280).h(300).child(p.render(s))));
  }

  /** v4 screens for `herdr-app check`: the New repo prompt, Off, not a repo, an error, the asleep strip, the picker and Choose repos. */
  hubGallery(s) {
    const repo = "tiago/app", now = Date.now();
    const box = (w, h, el) => v_flex().w(w).h(h).flex_none().child(el);
    const body = (state, extra = {}) => box(340, 420, hubStateBody(s, hubStateView({ state, repo, spaces: ["app", "app 2"], folder: "/w/notes", machine: "vps", ...extra }), {}));
    const asleep = paneState({ space: { kind: "repo", repo }, registryEntry: { answer: "on" }, sync: { ...SAMPLE_SYNC, state: "asleep", stateSince: new Date(now - 3600_000).toISOString() }, connection: "live", hasStored: true, now });
    const projects = [{ id: "P1", number: 4, title: "Roadmap", held: 8, statusOptions: [{ name: "Todo", color: "GRAY" }, { name: "Done", color: "GREEN" }] }, { id: "P2", number: 7, title: "Bugs", held: 1, statusOptions: [] }];
    const scan = { login: "tiago", hasProjectScope: false, points: 2, repos: [{ repo, readable: true, projects, spaces: ["app"] }, { repo: "tiago/lib", readable: false, projects: [], spaces: ["lib"] }], notRepos: ["/w/notes"] };
    return [
      body("new", { project: undefined }), body("error", { error: { cause: "no_project_scope", message: null } }),
      box(340, 28, hubStrip(s, asleep.strip)),
      box(340, 300, projectPickerCard(s, projectPickerView({ repo, projects, total: 9 }), {})),
      box(600, 640, reposDialog(s, reposDialogView({ scan, switches: { [repo]: true }, spaces: [] }), { toggle() {}, pickProject() {}, skip() {}, turnOn() {} })),
      ...this.settingsGallery(s, repo, projects, now),
      this.noProjectShot(),
    ];
  }

  /** Settings › GitHub usage and This repo with sample numbers (two hubs, one asleep, one off; an hour's reading). */
  settingsGallery(s, repo, projects, now) {
    const iso = (m) => new Date(now + m * 60_000).toISOString();
    const account = { limit: 5000, used: 1672, remaining: 3328, resetAt: iso(24), at: iso(-1) };
    const byHour = Array.from({ length: 24 }, (_, i) => (i < new Date(now).getHours() ? (i % 3) * 40 : 0));
    const live = { ...SAMPLE_SYNC, state: "live", stateSince: iso(-50), account, points: { thisHour: 144, today: 1100, byHour, avgPerFetch: 8 }, project: projects[0], projects, sleepsAt: iso(30), lastActionAt: iso(-4), herdrOpen: true };
    const asleep = { ...live, state: "asleep", stateSince: iso(-40), points: { thisHour: 0, today: 210, byHour, avgPerFetch: 7 } };
    const usage = { account, sleepAfterMin: 30, login: "tiago", history: [{ ...account, used: 1500, at: iso(-15) }], notListed: [{ name: "notes", why: "not a GitHub repo" }, { name: "vps-infra", why: "on vps" }],
      repos: [{ repo, answer: "on", sync: live, running: true, shown: true, spaces: ["app"], agentWorking: true },
        { repo: "tiago/lib", answer: "on", sync: asleep, running: true, shown: false, spaces: ["lib"] },
        { repo: "tiago/old", answer: "off", sync: null, running: false, shown: false, spaces: [] }] };
    const thisRepo = { repo, spaces: ["app", "app 2"], project: projects[0], port: 7420, sync: live, state: "live", login: "tiago", scopes: ["repo", "project"] };
    const pane = (tab) => v_flex().w(368).h(900).flex_none().child(settingsPane(s, settingsView({ cfg: { hubUrl: "http://127.0.0.1:7420", token: "sample", repo }, meta: SAMPLE_META, sync: live, connection: "live",
      since: iso(-30), lastEventAt: iso(-1), latencyMs: 3, filters: {}, prefs: {}, configPath: "~/.config/herdr-gh-sync/config.json", version: VERSION, now, launch: this.launch, knownAgents: [],
      tab, usage, thisRepo }), { startInputs: { name: this.startName, prompt: this.startPrompt, review: this.reviewPrompt }, onPref() {}, onResetFilters() {}, tab() {}, toggleRepo() {}, sleepAfter() {}, changeProject() {} }));
    return [pane("usage"), pane("repo")];
  }

  /** The panel's board with no Project: Needs you, Open, Done, Archive. */
  noProjectShot() {
    const keep = { size: this.size, nav: this.nav, sync: this.model.sync };
    this.size = { width: 340, height: 600 }; this.nav = createNav(); this.model.sync = { ...SAMPLE_SYNC, project: "none" };
    this.filters = { q: "u" }; // four rows: the check renders the gallery under a time limit
    const el = v_flex().w(340).h(600).flex_none().child(this.renderPane(null));
    this.size = keep.size; this.nav = keep.nav; this.model.sync = keep.sync; this.filters = {};
    return el;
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
      // v4: copies can follow different repos, and each would overwrite the others' map: the panel copy publishes.
      if (this.role === "main") this.publishRuns(r, issues);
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
    this.watchSpaces(cx);
    this.watchShared(cx);
    this.runs = null;
    this.afterRuns(cx);
    const L = this.layoutInfo();
    const view = this.nav.top();
    const hub = this.hubNow();
    this.publishHubs(cx, hub);
    const v4 = hub.mode !== "legacy";
    const hubBody = view.kind !== "settings" && (hub.mode === "state" || hub.mode === "loading");
    const screen = hubBody ? "hub" : screenFor({ connection: this.connection, hasSnapshot: this.model.hasSnapshot, view });
    L.bp = screenBreakpoint(L.w, this.role, screen === "hub" ? "board" : screen);
    const sync = this.model.sync;
    const { title, subtitle, boardButton: titleBoard } = this.paneTitle(hub, view, L);
    const synced = !v4 || (hub.mode === "board" && titleBoard !== false);
    const h = headerView({ view, bp: L.bp, h: L.h, filtersActive: activeFilters(this.filters), sync: screen === "board" || screen === "issue" ? sync : null, connection: this.connection, split: this.role === "split", boardButton: this.role === "main" && synced });
    const bannerList = this.model.hasSnapshot && !hubBody ? this.bannersOf(sync, L.h, hub) : [];
    const agentsV = this.agentsView(L);
    // v4: the hub strip (F2's hubStrip) says what the hub is doing, in every state; legacy keeps v3's cycle strip.
    const strip = screen === "board" || screen === "issue" ? (v4 ? hubStrip(s, hub.ps?.strip ?? null) : h.cycle === "strip" ? cycleStrip(s, cycleText(sync, L.bp, this.now), this.connection) : null) : null;
    const picker = screen === "board" && v4 ? this.pickerEl(s, hub) : null;
    let root = v_flex().id("root").size_full().min_h(0).overflow_hidden().bg(s.r.paneBg).text_color(s.r.text).text_size(s.ts(13))
      .on_size_change((size, cx) => { this.size = logicalSize(size, settings()?.zoom); cx.notify(); })
      .track_focus(this.handle)
      .on_mouse_down("left", (_e, cx) => { this.handle.focus(); this.noteUse(cx); })
      .on_key_down((e, cx) => { this.noteUse(cx); this.onKey(e, cx); });
    if (this.role === "main") root = root.rounded(s.rad(10)).border_1().border_color(s.r.divider);
    const used = 44 + (strip ? 28 : 0) + bannerList.reduce((n, b) => n + (b.oneLine ? 28 : 52), 0) + (screen === "board" ? this.filterBarH(L) : 0) + (screen === "board" ? myAgentsHeight(agentsV) : 0)
      + (picker ? 98 + 52 * Math.min(4, this.model.sync?.projects?.length ?? 0) : 0);
    return root
      .child(header(s, h, { title, subtitle, issue: screen === "issue" ? this.issueHeader(view.id, L) : null, agentsCount: this.model.myClaims().length,
        onIcon: (name, e, cx) => this.onIcon(name, e, cx), onCycle: (e, cx) => this.openCycle(), cycleTip: sync ? cycleText(sync, "board", this.now) : "" }))
      .when(!!strip, (x) => x.child(strip))
      .child(banners(s, bannerList, this.bannersOn(hub)))
      .when(!!picker, (x) => x.child(picker))
      .when(screen === "board" && L.hm !== "tiny" && L.bp !== "narrow", (x) => x.child(this.filterBarEl(s, L)))
      .when(screen === "board" && (L.bp === "narrow" || L.hm === "tiny") && (this.searchOpen || this.filters.q), (x) => x.child(this.filterBarEl(s, L)))
      .child(screen === "hub" ? (hub.mode === "loading" ? states.skeleton(s) : this.hubStateEl(s, hub, cx)) : this.body(s, screen, L, { used }, cx))
      .when(screen === "board" && this.role === "main", (x) => { const el = myAgents(s, agentsV, { onOpen: (id, cx) => this.open(id, cx), onPopup: () => this.openAgents() }); return el ? x.child(el) : x; });
  }

  /** The banners under the header: v4 passes the hub's state (paused, error with a stored board); legacy keeps v3's. */
  bannersOf(sync, h, hub) {
    const v4 = hub && hub.mode !== "legacy";
    return bannerView(sync, this.connection, h, { copyAt: this.copyAt, retryIn: this.retryIn,
      ...(v4 ? { hub: hub.ps ?? null, login: this.ghLogin ?? null, repo: hub.repo ?? null, hasStored: this.model.hasSnapshot } : {}) });
  }

  /** A banner's link ("GitHub usage") and its one button (Try again, a terminal, the log). */
  bannersOn(hub) {
    return {
      openSettings: (tab, ...a) => this.openSettingsTab(lastCx(a), tab ?? "usage"),
      bannerButton: (b, ...a) => {
        const cx = lastCx(a);
        if (b?.act === "retry") this.retryHub(hub?.repo ?? this.cfg?.repo, cx);
        else if (b?.act === "terminal" && b.argv) run("terminal.open", { argv: b.argv, place: "down" });
        else if (b?.act === "log") run("terminal.open", { argv: ["hgs", "hubs"], place: "down" });
      },
    };
  }

  /** The panel header's title and subtitle: v4 names the Space's repo ("Issues" in a Space with none); legacy the Project. */
  paneTitle(hub, view, L) {
    if (view.kind === "settings") return { title: hub.mode === "legacy" ? this.model.meta?.project?.title || "herdr-gh-sync" : hub.repo ?? "Issues", subtitle: "· Settings" };
    if (hub.mode === "legacy") {
      return { title: this.model.meta?.project?.title || "herdr-gh-sync", subtitle: L.bp === "wide" || L.bp === "board" ? `· ${this.model.all().length} issues` : "· Board" };
    }
    const open = this.model.hasSnapshot ? this.model.all().filter((i) => i.fields?.state !== "CLOSED").length : null;
    const t = panelTitle({ state: hub.state, repo: hub.repo, openCount: open, hasStored: this.model.hasSnapshot });
    return { title: t.title, subtitle: t.subtitle, boardButton: t.boardButton };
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

  /** "See usage in Settings" and the like: Settings on that tab. */
  openSettingsTab(cx, tab) {
    if (tab) setShared(SETTINGS_TAB_KEY, tab);
    this.openSettings(cx);
  }

  /** ⌘, or the gear: Settings on the tab used last. */
  openSettings(cx) {
    cx ??= this.spawnCx;
    this.startNote = null;
    this.syncStartEditors();
    this.loadKnownAgents(cx);
    if (this.nav.top().kind !== "settings") this.nav.push({ kind: "settings" });
    if (cx && this.settingsTab() === "usage") this.pollUsage(cx);
    cx?.notify(); // without it a click opened Settings only on the next redraw
  }

  settingsEl(s, L, cx) {
    if (cx) this.settingsTicker(cx);
    const prefs = parsePrefs(shared(PREFS_KEY));
    const h = this.hubNow();
    const v4 = h.mode !== "legacy";
    return settingsPane(s, settingsView({ cfg: this.cfg, meta: this.model.meta, sync: this.model.sync, connection: this.connection, since: this.liveSince, lastEventAt: this.lastEventAt,
      latencyMs: this.latencyMs, filters: this.filters, prefs, configPath: CONFIG(), version: VERSION, now: this.now, launch: this.launch, knownAgents: this.knownKeys,
      tab: this.settingsTab(), usage: v4 ? this.usageData(h) : null, thisRepo: v4 ? this.thisRepoData(h) : null }), {
      startInputs: { name: this.startName, prompt: this.startPrompt, review: this.reviewPrompt }, startNote: this.startNote,
      onPickAgent: (key, cx) => this.saveStart("agent", key, cx), onSaveStart: (_e, cx) => this.saveStartText(cx),
      onResetStart: (key, cx) => this.saveStart(key, null, cx),
      onLogin: () => this.login(),
      onPref: (key, value, cx) => this.onPref(key, value, cx),
      onResetFilters: (_e, cx) => { this.search.set_value(""); this.setFilters({}); cx.notify(); },
      ...this.settingsOnExtra(h),
    });
  }

  /** While Settings shows: a 1 s data timer for the countdown, a timed GET /sync (latency) every 15 s, and on the
   *  GitHub usage tab every running hub's GET /sync once a minute (status reads: they wake no hub). */
  settingsTicker(cx) {
    if (this.settingsTimer || checking()) return;
    let n = 0;
    this.pollSync(cx);
    this.settingsTimer = cx.timer.every(1000, (cx) => {
      if (this.nav.top().kind !== "settings") { this.settingsTimer?.cancel(); this.settingsTimer = null; return; }
      this.now = Date.now();
      if (++n % 15 === 0) this.pollSync(cx);
      if (n % 60 === 0 && this.settingsTab() === "usage") this.pollUsage(cx);
      cx.notify();
    });
  }

  pollSync(cx) {
    if (!this.api || this.connection !== "live") return;
    const cfg = this.cfg, api = this.api;
    cx.spawn(async (cx) => {
      try { const r = await timed(() => api.sync()); if (this.cfg === cfg) { this.latencyMs = r.ms; this.model.sync = r.value; } } catch { this.latencyMs = null; }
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
    const local = checking() ? SAMPLE_LOCAL : localFromShared(shared(this.localKeyNow()), Date.now());
    const roots = checking() ? [] : localRoots(shared(this.localKeyNow())); // paths don't age: usable from a stale snapshot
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
    return { askOf, goneOf: runs.goneOf, colorOf: (i) => opts.find((o) => o.name === i.fields.Status)?.color ?? "GRAY", inNeeds: needsByStatus(needs, { options: opts, now, project: this.model.project() }),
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
        const first = needs.find((i) => (needsByStatus([i], { options: opts, now: Date.now(), project: this.model.project() }).has(status)));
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
    return i ? columnOf({ ...i, needsYou: null }, { options: this.model.statusOptions(), now: Date.now(), project: this.model.project() }) : null;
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
    if (beside) { run("pane.split", { direction: "right", mod: "herdr-gh-sync", props: { issue: id, ...(this.cfg?.repo ? { repo: this.cfg.repo } : {}) } }); return; }
    this.nav.board.selection = id;
    this.model.clearFresh(id);
    this.nav.push({ kind: "issue", id });
    cx.notify();
  }

  editing() { return this.isEditing(); }

  /** v4 keys, before the board's: ↵ / Esc on the New repo prompt (Turn on / Not now), ↵ on Off, 1–9 on the Project picker. */
  hubKey(view, e, cx) {
    if (this.editing()) return false;
    const k = e.keystroke ?? e.key;
    if (view.kind === "settings") { // ← → on the tab row: the previous or next tab
      const next = settingsTabKey(this.settingsTab(), k);
      if (next) { setShared(SETTINGS_TAB_KEY, next); if (next === "usage") this.pollUsage(cx); return true; }
      return false;
    }
    const hub = this.hubNow();
    if (hub.mode === "state" && hub.repo) {
      if (k === "enter" && (hub.state === "new" || hub.state === "off")) { this.saveAnswer(hub.repo, "on", cx); return true; }
      if (k === "escape" && hub.state === "new") { this.saveAnswer(hub.repo, "off", cx); return true; }
      return false;
    }
    // The Project picker card: 1–9 pick (digits pick a Project only in the list or the Board).
    if (view.kind === "board" && /^[1-9]$/.test(k) && hub.mode === "board" && hub.repo && hub.entry?.project == null && (this.model.sync?.projects?.length ?? 0) >= 2) {
      const r = pickerKey(this.pickerVm(hub), k);
      if (r?.pick) { this.pickProject(hub.repo, r.pick, cx); return true; }
    }
    return false;
  }

  onKey(e, cx) {
    const view = this.nav.top();
    if (this.hubKey(view, e, cx)) { cx.stop_propagation(); cx.notify(); return; }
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

// ------------------------------------------------------------------ per-repo hubs (spec 2026-11-30 §5)
// The decisions are in ./lib/registry.js, ./lib/spaces.js and ./lib/activity.js; this only calls Herdr, hgs and the hubs.
// Only the panel copy ("main") starts and stops hubs, keeps the light listeners and runs the activity check.

const CENTERED = new Set(["new", "off", "never", "notRepo", "otherMachine"]);
/** F2's `on` callbacks end with (e, cx): the cx is the last argument that can notify. */
const lastCx = (args) => { const c = args[args.length - 1]; return c && typeof c.notify === "function" ? c : null; };

const hubs = {
  /** On load and when spaces() or the registry change: start the hubs of on repos with a Space open, stop those
   *  whose last Space closed, keep a light listener on every other running hub, and the first-run dialog / toasts. */
  async reconcile(cx, { load = false } = {}) {
    if (checking() || this.role !== "main") return;
    const rows = this.rowsNow();
    if (rows.some((r) => r.kind === "pending")) { this.replanSoon(cx, { load }); return; } // a folder's remote isn't read yet
    const groups = reposOf(rows), open = groups.map((g) => g.repo);
    if (!this.reg.exists) {
      // A v3 sandbox (config.json, hub.json): any hgs command migrates it into the registry; don't ask over it.
      if (this.legacy) { this.migrateOnce(cx); this.prevOpen = open; return; }
      this.maybeChooseRepos(rows); this.prevOpen = open; return;
    }
    // Only hubs that would start are asked whether they answer (a GET /sync: a status read, it wakes nothing).
    const answering = {};
    for (const r of hubPlan({ open, registry: this.reg, busy: this.busy }).start) {
      const h = hubOf(this.reg, r);
      answering[r] = h ? await answers((u, o) => fetch(u, o), h.hubUrl, { sleep: (ms) => cx.sleep(ms) }) : false;
    }
    const plan = hubPlan({ open, prevOpen: this.prevOpen ?? null, registry: this.reg, answering, busy: this.busy });
    this.prevOpen = [...open, ...plan.keep]; // a stop that waits for a command in flight is planned again after it
    for (const r of plan.start) this.hubCommand("start", r, cx);
    for (const r of plan.stop) this.hubCommand("stop", r, cx);
    this.syncListeners(cx, open);
    this.newRepoToasts(groups);
    const shown = shownRow(rows)?.spaceId ?? null;
    const switched = shown !== this.shownSeen;
    this.shownSeen = shown;
    if (load || switched) this.activityTick(cx, { immediate: true }); // opening Herdr or switching Space is using it
    this.publishHubs(cx, this.hubNow()); // also from here: a hidden panel may not render
  },

  /** Plan again shortly (a folder still being read, or a hub command just ended). One pending at a time. */
  replanSoon(cx, { load = false } = {}) {
    if (!cx || this.replanQueued) return;
    this.replanQueued = true;
    cx.spawn(async (cx) => {
      await cx.sleep(1000);
      this.replanQueued = false;
      await this.readRemotes();
      this.follow(cx);
      await this.reconcile(cx, { load });
      cx.notify();
    });
  },

  /** Before any registry: run `hgs hubs --json` once, which migrates hub.json into hubs.json; then re-read it. */
  migrateOnce(cx) {
    if (this.migrated || !cx) return;
    this.migrated = true;
    cx.spawn(async (cx) => {
      try { await exec("hgs", ["hubs", "--json"], { timeout: 30_000 }); } catch { /* no hgs: stay on config.json */ }
      this.loadRegistry(cx);
    });
  },

  /** A Board tab's "Try again" (HUB_REQ_KEY): the panel copy runs the start. */
  takeHubRequest(cx) {
    const r = shared(HUB_REQ_KEY);
    if (!r?.nonce || r.nonce === this.hubReqSeen) return;
    const first = this.hubReqSeen === undefined;
    this.hubReqSeen = r.nonce;
    if (!first && r.repo && Date.now() - (r.at ?? 0) < 30_000) { delete this.startErrors[r.repo]; this.hubCommand("start", r.repo, cx); }
  },

  /** spaces() changed (seen at render): one debounced pass reads new folders, re-follows and re-plans. */
  watchSpaces(cx) {
    if (checking() || !cx || this.role === "menu" || this.role === "button") return;
    const key = spacesKey(spaces());
    if (key === this.spacesSeen) return;
    this.spacesSeen = key;
    if (this.spacesQueued) { this.spacesAgain = true; return; }
    this.spacesQueued = true;
    cx.spawn(async (cx) => {
      try {
        do {
          this.spacesAgain = false;
          await cx.sleep(400); // a burst of Space changes runs each command once
          await this.readRemotes();
          this.follow(cx);
          await this.reconcile(cx);
        } while (this.spacesAgain);
      } finally { this.spacesQueued = false; }
      cx.notify();
    });
  },

  /** `hgs hub start|stop <repo> --json`; never two in flight for one repo. A start that fails is the "didn't start" error. */
  hubCommand(kind, repo, cx) {
    cx ??= this.spawnCx;
    if (checking() || !cx || this.busy.has(repo)) return;
    this.busy.add(repo);
    cx.spawn(async (cx) => {
      let res;
      // hgs may wait 45 s for its start lock, then 30 s for the port.
      try { res = hgsJson(await exec("hgs", hgsArgs[kind](repo), { timeout: 90_000 })); }
      catch (e) { res = { ok: false, error: /time/i.test(String(e.message)) ? `hgs hub ${kind} took too long (${e.message})` : `Couldn't run hgs (${e.message}). Is it on your PATH?` }; }
      finally { this.busy.delete(repo); }
      this.replanSoon(cx); // a Space may have opened or closed meanwhile (that plan skipped this busy repo)
      if (kind === "start") {
        if (res.ok) delete this.startErrors[repo]; else this.startErrors[repo] = res.error;
        if (res.ok && this.cfg?.repo === repo && this.connection !== "live") this.follow(cx, { force: true }); // skip the backoff
        if (res.ok) this.syncListeners(cx);
      }
      cx.notify();
    });
  },

  /** A repo's answer, its Project or Sleep after, through hgs (which writes the registry); then every copy re-reads it.
   *  Starting is left to the panel copy's plan (--no-start), so one copy owns each hub command. */
  hgsSave(key, args, cx, { done = null } = {}) {
    cx ??= this.spawnCx;
    if (checking() || this.busy.has(key)) return;
    this.busy.add(key);
    if (!cx) { this.busy.delete(key); return; }
    cx.notify();
    const run1 = async (cx) => {
      let res;
      try { res = hgsJson(await exec("hgs", args, { timeout: 60_000 })); }
      catch (e) { res = { ok: false, error: `Couldn't run hgs (${e.message}). Is it on your PATH?` }; }
      finally { this.busy.delete(key); }
      if (!res.ok) notify({ title: "hgs couldn't save that", body: res.error, level: "error" });
      done?.(res);
      setShared(REG_NUDGE_KEY, Date.now());
      this.loadRegistry(cx);
      cx.notify();
    };
    cx.spawn(run1);
  },

  saveAnswer(repo, answer, cx, { project = null } = {}) {
    const args = hgsArgs.answer(repo, answer, { project });
    if (answer === "on") args.splice(args.length - 1, 0, "--no-start"); // the panel copy starts it if a Space has it open
    if (answer === "on") delete this.startErrors[repo];
    this.hgsSave(repo, args, cx);
  },

  /** A light WebSocket (hello client "pane") on every other running hub: only needs_you and hub.state, for "+1" and toasts. */
  syncListeners(cx, open = null) {
    if (checking() || this.role !== "main" || !cx) return;
    const repos = open ?? reposOf(this.rowsNow()).map((g) => g.repo);
    const want = new Map(hubsToShow(this.reg, repos).filter((h) => h.repo !== this.cfg?.repo).map((h) => [h.repo, h]));
    for (const [repo, l] of this.listeners) {
      if (want.has(repo) && sameHub(l.hub, want.get(repo))) continue;
      l.stopped = true; l.live?.stop(); this.listeners.delete(repo);
    }
    for (const [repo, hub] of want) if (!this.listeners.has(repo)) this.listen(cx, repo, hub);
  },

  listen(cx, repo, hub) {
    const l = { hub, map: {}, sync: null, live: null, stopped: false };
    this.listeners.set(repo, l);
    const api = createApi({ fetch: (u, o) => fetch(u, o), baseUrl: hub.hubUrl, token: hub.token });
    cx.spawn(async (cx) => {
      if (l.stopped) return;
      l.live = createLive({
        connect: async (url) => helloAs(await WebSocket.connect(url), "pane"), url: wsUrl(hub.hubUrl), token: hub.token,
        onState: () => {},
        // On hello (and after a gap): count its open questions once from the listing, then follow needs_you.
        onSnapshotRequired: () => {
          void Promise.all([api.list({}), api.sync()]).then(([issues, sync]) => {
            if (l.stopped) return;
            l.map = needsMap(issues); l.sync = sync;
            this.publishHubs(cx, this.hubNow());
            cx.notify();
          }).catch(() => {});
        },
        onEvent: (e) => {
          if (l.stopped) return;
          // hub.state, and cycle / sync.state after every fetch (fresh points and account for Settings › GitHub usage).
          if (e.type === "hub.state" || e.type === "cycle" || e.type === "sync.state") { l.sync = e.data; cx.notify(); return; }
          const r = applyNeedsEvent(l.map, e);
          if (r.map === l.map) return;
          l.map = r.map;
          if (r.asked) notify(questionToast(repo, r.asked));
          this.publishHubs(cx, this.hubNow());
          cx.notify();
        },
        sleep: (ms) => cx.sleep(ms),
      });
      if (l.stopped) { l.live.stop(); return; }
      await l.live.done;
    });
  },

  /** The 60 s check (and the immediate ones): POST /activity to each repo where something counted, at most every
   *  5 minutes per repo (the spacing is shared by every copy). A Board tab copy only reports its own use. */
  activityTick(cx, { immediate = false } = {}) {
    if (checking() || this.legacy || !this.reg.exists || !cx) return;
    const now = Date.now();
    const lastPing = { ...(shared(PING_KEY) ?? {}) };
    let ping = [];
    if (this.role === "main") {
      const rows = this.rowsNow();
      const cur = activityState({ rows, focused: focused(), agents: agents() });
      const eligible = hubsToShow(this.reg, reposOf(rows).map((g) => g.repo)).map((h) => h.repo);
      const r = activityCheck(this.activityPrev ?? null, cur, { usedFlag: this.used, now, lastPing, immediate, eligible });
      this.activityPrev = r.snapshot;
      ping = r.ping;
    } else if ((this.role === "board" || this.role === "split") && this.used && this.cfg?.repo) {
      const t = lastPing[this.cfg.repo];
      if (immediate || t == null || now - t >= PING_EVERY_MS) ping = [this.cfg.repo];
    }
    this.used = false;
    if (!ping.length) return;
    for (const r of ping) lastPing[r] = now;
    cx.spawn(async (cx) => {
      // Merge with what other copies wrote meanwhile; drop entries older than the spacing (they no longer matter).
      const merged = {};
      for (const [r, t] of Object.entries({ ...(shared(PING_KEY) ?? {}), ...Object.fromEntries(ping.map((r) => [r, now])) })) if (Date.now() - t < PING_EVERY_MS) merged[r] = t;
      setShared(PING_KEY, merged);
      for (const repo of ping) {
        const h = hubOf(this.reg, repo);
        if (!h) continue;
        try {
          const res = await createApi({ fetch: (u, o) => fetch(u, o), baseUrl: h.hubUrl, token: h.token }).activity();
          if (repo === this.cfg?.repo && res?.state && this.model.sync && this.model.sync.state !== res.state) this.model.sync = { ...this.model.sync, state: res.state };
        } catch { /* not answering: the plan or the reconnects handle it */ }
      }
      cx.notify();
    });
  },

  /** The pane's own handlers (click, key): set the used flag; while the hub sleeps, check at once so it wakes now. */
  noteUse(cx) {
    this.used = true;
    if (checking() || this.model?.sync?.state !== "asleep") return;
    if (Date.now() - (this.wokeAt ?? 0) < 30_000) return;
    this.wokeAt = Date.now();
    this.activityTick(cx, { immediate: true });
  },

  /** The New repo toast: only while the Issues panel is hidden, once per repo per Herdr session. */
  newRepoToasts(groups) {
    const { panelShown, active } = panelState(layout());
    if (panelShown && active === PANEL_CHILD) return;
    // Once per repo per Herdr session: kept in memory on the panel copy (shared() would persist across restarts).
    this.prompted ??= new Set();
    for (const g of groups) {
      if (entryOf(this.reg, g.repo)?.[1]?.answer || this.prompted.has(g.repo.toLowerCase())) continue;
      this.prompted.add(g.repo.toLowerCase());
      notify({ title: `${g.repo} isn't synced`, body: "Click to choose. hgs sync reads GitHub every 5 minutes and spends GitHub points.", level: "info", action: promptAction(g.repo) });
    }
  },

  /** First run: no registry and a GitHub Space on this Mac opens Choose repos, once. */
  maybeChooseRepos(rows) {
    if (this.reg.exists || this.dialogOpened || !rows.some((r) => r.kind === "repo")) return;
    this.dialogOpened = true; // once per Herdr session, in memory
    const scan = { pending: true, repos: reposOf(rows).map((g) => ({ repo: g.repo, spaces: g.spaces.map((x) => x.name) })) };
    const height = reposDialogHeight(reposDialogView({ scan, spaces: rows, sleepAfterMin: this.reg.sleepAfterMin }));
    openOverlay({ mod: "herdr-gh-sync", props: { dialog: "repos" }, kind: "dialog", modal: true, width: 600, height });
  },

  /** A toast's click: show the panel on that repo (switching to one of its Spaces), and for a question, open its issue. */
  onHubCommand(h, cx) {
    const rows = this.rowsNow();
    const sp = spaceOfRepo(rows, h.repo);
    if (sp && !rows.find((r) => r.spaceId === sp)?.active) run("space.select", { id: sp });
    run("layout.select", { stack: "panel-body", child: PANEL_CHILD });
    run("layout.show", { id: "panel" });
    if (h.kind === "ask") { this.pendingOpen = { repo: h.repo, id: String(h.issue) }; this.takePendingOpen(); }
    cx.notify();
  },

  /** An issue a toast asked to open, once this copy follows its repo and holds the snapshot. */
  takePendingOpen() {
    const p = this.pendingOpen;
    if (!p || !this.model.hasSnapshot || String(this.cfg?.repo ?? this.model.meta?.repo ?? "").toLowerCase() !== p.repo.toLowerCase()) return;
    this.pendingOpen = null;
    this.nav.push({ kind: "issue", id: p.id });
  },

  /** What this copy shows for its Space (F2's paneState decides the state): "legacy" (config.json, v3 screens),
   *  "loading" (the Space's remote isn't read yet), "state" (a centered state), or "board" (under the hub strip). */
  hubNow() {
    if (this.legacy || checking()) return { mode: "legacy" };
    const row = this.role === "split" && this.props.repo
      ? { spaceId: null, name: null, kind: "repo", repo: this.props.repo, folder: null, machine: null, active: true }
      : this.myRow();
    if (!row || row.kind === "pending") return { mode: "loading", row };
    const found = row.kind === "repo" ? entryOf(this.reg, row.repo) : null;
    const entry = found?.[1] ?? null, repo = found?.[0] ?? row.repo ?? null;
    const mine = !!repo && this.cfg?.repo === repo;
    const L = this.layoutInfo();
    // Starting while hgs starts it, and for the first reconnects (its port refuses until the process listens).
    const starting = !!repo && (this.busy.has(repo) || (mine && (this.failures ?? 0) < 3));
    const ps = paneState({ space: row, registryEntry: entry, sync: mine ? this.model.sync : null, connection: mine ? this.connection : "signedOut",
      hasStored: mine && this.model.hasSnapshot, starting, startError: repo ? this.startErrors[repo] ?? null : null, now: Date.now(), bp: L.bp, wide: L.w >= 1100 });
    const state = ps.state;
    const centered = CENTERED.has(state) || (!(mine && this.model.hasSnapshot) && (state === "starting" || state === "error"));
    return { mode: centered ? "state" : "board", row, entry, repo, ps, state };
  },

  /** The repo's Spaces (chips) on this Mac. */
  spacesOf(repo) { return (reposOf(this.rowsNow()).find((g) => g.repo.toLowerCase() === String(repo ?? "").toLowerCase())?.spaces ?? []).map((s) => s.name); },

  /** The centered body (new prompt, off, never, not a repo, another machine, error with nothing stored, first start). */
  hubStateEl(s, h, cx) {
    if (h.state === "new" && h.repo) this.lookupPrompt(h.repo, cx);
    // The prompt's Project row: the lookup's linked Projects (undefined while GitHub is asked); otherwise the saved one.
    const look = h.repo ? this.lookups?.[h.repo] : null;
    const project = h.state === "new" ? (look ? (look.error ? null : look.projects ?? []) : undefined) : h.entry?.project ?? null;
    const vm = hubStateView({ state: h.state, repo: h.repo, spaces: this.spacesOf(h.repo), project, error: h.ps?.error ?? null, machine: h.row?.machine ?? null, folder: h.row?.folder ?? null,
      login: this.ghLogin ?? null, hasStored: this.cfg?.repo === h.repo && this.model.hasSnapshot, sync: this.cfg?.repo === h.repo ? this.model.sync : null });
    return hubStateBody(s, vm, this.hubStateOn(h));
  },

  hubStateOn(h) {
    return {
      turnOn: (...a) => { if (h.repo) this.saveAnswer(h.repo, "on", lastCx(a)); },
      notNow: (...a) => { if (h.repo) this.saveAnswer(h.repo, "off", lastCx(a)); },
      never: (...a) => { if (h.repo) this.saveAnswer(h.repo, "never", lastCx(a)); },
      openSettings: (tab, ...a) => this.openSettingsTab(lastCx(a), tab ?? "usage"),
      retry: (...a) => this.retryHub(h.repo, lastCx(a)),
      runTerminal: (argv) => run("terminal.open", { argv, place: "down" }),
      seeLog: () => run("terminal.open", { argv: ["hgs", "hubs"], place: "down" }),
    };
  },

  /** "Try again": a hub that doesn't answer is started again; one that does is asked to fetch now (a "still here"). */
  retryHub(repo, cx) {
    if (!repo || checking()) return;
    delete this.startErrors[repo];
    if (this.role === "main") this.hubCommand("start", repo, cx);
    else setShared(HUB_REQ_KEY, { repo, at: Date.now(), nonce: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }); // the panel runs it
    this.activityTick(cx, { immediate: true });
    cx?.notify();
  },

  /** The New repo prompt's facts (Project row): one `hgs repos scan` of that repo's folder, once per repo per copy. */
  lookupPrompt(repo, cx) {
    this.lookups ??= {};
    if (repo in this.lookups || checking() || !cx) return;
    const folder = this.rowsNow().find((r) => r.kind === "repo" && r.repo.toLowerCase() === repo.toLowerCase())?.folder;
    if (!folder) return;
    this.lookups[repo] = null; // asking
    cx.spawn(async (cx) => {
      await cx.sleep(0); // after this render
      try {
        const r = hgsJson(await exec("hgs", hgsArgs.scan([folder]), { timeout: 60_000 }));
        this.lookups[repo] = r.ok ? (r.data.repos ?? []).find((x) => x.repo.toLowerCase() === repo.toLowerCase()) ?? { error: { cause: "other", message: "not found" } } : { error: { cause: "other", message: r.error } };
        if (r.ok && r.data?.login) this.ghLogin = r.data.login;
      } catch (e) { this.lookups[repo] = { error: { cause: "other", message: e.message } }; }
      cx.notify();
    });
  },

  /** The Project picker card: the repo has 2+ linked Projects and no saved choice (v4 "Project picker"). */
  pickerEl(s, h, { strip = false } = {}) {
    if (h.mode !== "board" || !h.repo || h.entry?.project != null) return null;
    const projects = this.model.sync?.projects ?? [];
    if (projects.length < 2) return null;
    return (strip ? projectPickerStrip : projectPickerCard)(s, this.pickerVm(h), { pick: (p, ...a) => this.pickProject(h.repo, p, lastCx(a)) });
  },

  pickerVm(h) {
    return projectPickerView({ repo: h.repo, projects: this.model.sync?.projects ?? [], total: this.model.all().length, cursor: this.pickerCursor ?? -1,
      saving: this.busy.has(h.repo) ? this.pickerSaving ?? null : null, gone: false });
  },

  /** A Project (or "none") for a repo, through hgs (the registry first, then the hub re-reads Status at once). */
  pickProject(repo, p, cx) {
    const id = p === "none" || p == null ? "none" : typeof p === "string" ? p : p.id;
    this.pickerSaving = id;
    this.hgsSave(repo, hgsArgs.project(repo, id), cx);
  },

  /** Settings › This repo › Project › Change: the projects popup (the filter menus' frame); a pick comes back through applyPick. */
  changeProject(repo) {
    this.projectPickRepo = repo;
    const v = projectChangeView({ repo, projects: (this.cfg?.repo === repo ? this.model.sync?.projects : null) ?? [], current: entryOf(this.reg, repo)?.[1]?.project ?? null, total: this.model.all().length });
    const nonce = this.picks.request("project", null, null, null);
    openOverlay({ mod: "herdr-gh-sync", kind: "popup", at: "pointer", width: v.width, height: v.height, props: { menu: "project", vm: v, nonce, owner: this.owner } });
  },

  /** What the Issues button (another copy) shows: published by the panel copy, only when it changes. */
  publishHubs(cx, h) {
    if (checking() || this.role !== "main" || !cx) return;
    const rows = this.rowsNow();
    const counts = {};
    for (const [repo, l] of this.listeners) counts[repo] = Object.keys(l.map).length;
    const v = { legacy: h.mode === "legacy", login: this.ghLogin ?? null, shown: { repo: h.repo ?? null, kind: h.row?.kind ?? null, state: h.state ?? null, space: h.row?.name ?? null, machine: h.row?.machine ?? null, pane: h.ps ?? null },
      elsewhere: elsewhere(counts, h.repo ?? null, rows) };
    const text = JSON.stringify(v);
    if (text === this.hubsPublished) return;
    this.hubsPublished = text;
    afterRender(cx, () => setShared(HUBS_KEY, v));
  },

  /** Seen at render: an hgs answer elsewhere (nudge), Settings asked for from the dialog. Acted on after the render. */
  watchShared(cx) {
    if (checking() || !cx) return;
    const n = shared(REG_NUDGE_KEY) ?? null;
    if (n !== this.nudgeSeen) { const first = this.nudgeSeen === undefined; this.nudgeSeen = n; if (!first) afterRender(cx, (cx) => this.loadRegistry(cx)); }
    if (this.role !== "main") return;
    const o = shared(OPEN_SETTINGS_KEY);
    if (o?.nonce && o.nonce !== this.settingsAskSeen) {
      const first = this.settingsAskSeen === undefined;
      this.settingsAskSeen = o.nonce;
      if (!first && Date.now() - (o.at ?? 0) < 10_000) afterRender(cx, (cx) => { run("layout.select", { stack: "panel-body", child: PANEL_CHILD }); run("layout.show", { id: "panel" }); this.openSettingsTab(cx, o.tab); });
    }
  },

  // ---------------------------------------------------------------- Settings › GitHub usage, This repo

  settingsTab() { return parseTab(shared(SETTINGS_TAB_KEY)); },

  /** One row per repo that was ever on (in the registry) or is in an open Space; syncs from the panel's reads. */
  usageData(h) {
    const open = reposOf(this.rowsNow()).map((g) => g.repo);
    const names = [...Object.keys(this.reg.repos)];
    for (const r of open) if (!entryOf(this.reg, r)) names.push(r);
    // "awake: an agent is working": an agent working in one of that repo's Spaces (agents() is live).
    const working = new Set((checking() ? [] : agents()).filter((a) => a.status === "working").map((a) => a.space));
    const groups = reposOf(this.rowsNow());
    const agentWorking = (repo) => !!groups.find((g) => g.repo.toLowerCase() === repo.toLowerCase())?.spaces.some((x) => working.has(x.spaceId));
    const syncOf = (repo) => (this.cfg?.repo === repo ? this.model.sync : null) ?? this.listeners.get(repo)?.sync ?? this.usageSyncs[repo] ?? null;
    const repos = names.map((repo) => {
      const e = entryOf(this.reg, repo)?.[1] ?? null, sync = syncOf(repo);
      const running = repo === this.cfg?.repo ? this.connection === "live" : !!sync && (this.usageRunning?.[repo] ?? true);
      return { repo, answer: e?.answer ?? null, sync, running, shown: repo === h.repo, open: open.some((o) => o.toLowerCase() === repo.toLowerCase()), spaces: this.spacesOf(repo), agentWorking: agentWorking(repo) };
    });
    const readings = repos.map((r) => r.sync?.account).filter(Boolean).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const account = readings[0] ?? null;
    // Earlier readings for the pace (the last 15 minutes of this hour): kept as they arrive, an hour and a bit.
    this.accountHistory ??= [];
    for (const r of readings) if (!this.accountHistory.some((x) => x.at === r.at)) this.accountHistory.push(r);
    this.accountHistory = this.accountHistory.filter((x) => Date.now() - Date.parse(x.at) < 70 * 60_000);
    const notListed = this.rowsNow().filter((r) => r.kind === "notRepo" || r.kind === "otherMachine")
      .map((r) => ({ name: r.name, why: r.kind === "notRepo" ? "not a GitHub repo" : `on ${r.machine}` }));
    return { account, repos, sleepAfterMin: this.reg.sleepAfterMin, login: this.ghLogin ?? null, history: this.accountHistory.filter((x) => x !== account), notListed };
  },

  thisRepoData(h) {
    const e = h.entry;
    if (!h.repo) return { repo: null, state: h.state, machine: h.row?.machine ?? null };
    return { repo: h.repo, spaces: this.spacesOf(h.repo), project: e?.project ?? null, port: e?.port ?? null, sync: this.cfg?.repo === h.repo ? this.model.sync : null, state: h.state,
      login: this.ghLogin ?? null, scopes: null };
  },

  /** While Settings › GitHub usage shows: every running hub's GET /sync once a minute (status reads; they wake none). */
  pollUsage(cx) {
    if (checking() || this.legacy || !this.reg.exists || this.usagePolling) return;
    this.usagePolling = true;
    cx.spawn(async (cx) => {
      try {
        const open = reposOf(this.rowsNow()).map((g) => g.repo);
        this.usageRunning ??= {};
        for (const repo of Object.keys(this.reg.repos)) {
          const h = hubOf(this.reg, repo);
          if (!h) { this.usageRunning[repo] = false; continue; }
          try { this.usageSyncs[repo] = await createApi({ fetch: (u, o) => fetch(u, o), baseUrl: h.hubUrl, token: h.token }).sync(); this.usageRunning[repo] = true; }
          catch { this.usageRunning[repo] = false; if (!open.includes(repo)) delete this.usageSyncs[repo]; }
        }
      } finally { this.usagePolling = false; }
      cx.notify();
    });
  },

  settingsOnExtra(h) {
    return {
      tab: (name, ...a) => { const cx = lastCx(a); setShared(SETTINGS_TAB_KEY, name); if (name === "usage" && cx) this.pollUsage(cx); cx?.notify(); },
      toggleRepo: (repo, on, ...a) => this.saveAnswer(repo, on ? "on" : "off", lastCx(a)),
      sleepAfter: (min, ...a) => this.hgsSave("*sleepAfter", hgsArgs.sleepAfter(min), lastCx(a)),
      changeProject: () => { if (h.repo) this.changeProject(h.repo); },
      openUsage: (...a) => this.openSettingsTab(lastCx(a), "usage"),
      runTerminal: (argv) => run("terminal.open", { argv, place: "down" }),
    };
  },

  // ---------------------------------------------------------------- the Choose repos dialog (props.dialog "repos")

  initDialog(cx) {
    this.dlg = { scan: null, picks: {}, switches: {}, cursor: 0, busy: false, error: null, answered: false };
    if (checking()) return;
    this.handle.focus();
    cx.spawn(async (cx) => {
      this.spawnCx = cx;
      await this.readRemotes();
      cx.notify(); // the rows from the git remotes show at once (local, free); then GitHub is asked once
      await this.dialogScan(cx);
    });
  },

  async dialogScan(cx) {
    const folders = scanFolders(this.rowsNow());
    try {
      const r = hgsJson(await exec("hgs", hgsArgs.scan(folders), { timeout: 60_000 }));
      if (r.ok) { this.dlg.scan = r.data; this.dlg.error = null; } else this.dlg.error = r.error;
    } catch (e) { this.dlg.error = `Couldn't run hgs (${e.message}). Is it on your PATH?`; }
    cx.notify();
  },

  /** After "Add the scope": scan again in 30 s, then 90 s, until the login has the project scope (about 1 point per repo). */
  dialogRescan(cx) {
    if (!cx || this.dlg.rescanning) return;
    this.dlg.rescanning = true;
    cx.spawn(async (cx) => {
      try {
        for (const wait of [30_000, 60_000]) {
          await cx.sleep(wait);
          if (this.dlg.answered) return;
          await this.dialogScan(cx);
          if (this.dlg.scan?.hasProjectScope !== false) return;
        }
      } finally { this.dlg.rescanning = false; }
    });
  },

  /** The scan as shown: hgs's once it answered; before that the repos found from the git remotes, still being asked. */
  dialogScan0() {
    if (this.dlg.scan) return this.dlg.scan;
    return { pending: true, repos: reposOf(this.rowsNow()).map((g) => ({ repo: g.repo, folders: g.folders, spaces: g.spaces.map((x) => x.name) })), notRepos: [] };
  },

  /** The listed repos in order. */
  dialogRepos() { return (this.dialogScan0().repos ?? []).map((r) => r.repo); },

  dialogVm() {
    const d = this.dlg;
    return reposDialogView({ scan: this.dialogScan0(), picks: d.picks, switches: this.dialogSwitchesNow(), cursor: d.cursor, spaces: this.rowsNow(), sleepAfterMin: this.reg.sleepAfterMin });
  },

  /** Each repo's switch: its saved answer (a migrated repo shows on) unless flipped by hand here. */
  dialogSwitchesNow() { return dialogSwitches(this.dialogScan0().repos ?? [], this.dlg.switches); },

  renderDialog(cx) {
    const s = style();
    const vm = this.dialogVm();
    const on = {
      toggle: (repo, ...a) => { const r = vm.rows.find((x) => x.repo === repo); if (!r || r.disabled || this.dlg.busy) return; this.dlg.switches = { ...this.dlg.switches, [repo]: !this.dialogSwitchesNow()[repo] }; lastCx(a)?.notify(); },
      pickProject: (repo, id, ...a) => { this.dlg.picks = { ...this.dlg.picks, [repo]: this.dlg.picks[repo] === id ? undefined : id }; lastCx(a)?.notify(); },
      skip: (...a) => this.dialogFinish(lastCx(a), false),
      turnOn: (...a) => this.dialogFinish(lastCx(a), true),
      // "See what is used in Settings › GitHub usage": closes as Not now would, and the panel opens Settings there.
      openUsage: (...a) => { this.dialogFinish(lastCx(a), false); setShared(OPEN_SETTINGS_KEY, { tab: "usage", at: Date.now(), nonce: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }); },
      // "Add the scope": a terminal; the list re-reads when it ends.
      runTerminal: (argv, ...a) => { run("terminal.open", { argv, place: "down" }); this.dialogRescan(lastCx(a) ?? this.spawnCx); },
    };
    const onKey = (e, cx) => {
      const k = reposDialogKey(vm, e.keystroke ?? e.key);
      if (!k) return;
      if (k.cursor != null) this.dlg.cursor = k.cursor;
      else if (k.call && on[k.call]) on[k.call](...k.args, e, cx);
      cx.stop_propagation();
      cx.notify();
    };
    return v_flex().id("repos-dialog").size_full().min_h(0).track_focus(this.handle).on_key_down(onKey)
      .child(reposDialog(s, vm, on, { handle: this.handle, onKey }));
  },

  /** Turn on (the switched-on repos on, with their Project; the rest off) or Skip / Not now (every listed repo off), then close. */
  dialogFinish(cx, turnOn) {
    const d = this.dlg;
    if (d.busy || d.answered) return;
    d.busy = true;
    cx?.notify();
    // Only what changed: Skip / Not now / Esc save off for repos with no answer; an existing answer is kept (review I3).
    // Before hgs's scan answers, the rows carry no saved answers: write nothing (the dialog asks again next session).
    const writes = d.scan ? dialogAnswers({ rows: d.scan.repos ?? [], switches: this.dialogSwitchesNow(), picks: d.picks, turnOn }) : [];
    const work = async () => {
      for (const { repo, answer, project } of writes) {
        const on = answer === "on";
        const args = hgsArgs.answer(repo, answer, { project });
        if (on) args.splice(args.length - 1, 0, "--no-start"); // the panel copy starts each hub (one owner per hub command)
        try { const r = hgsJson(await exec("hgs", args, { timeout: 60_000 })); if (!r.ok) notify({ title: `hgs couldn't save ${repo}`, body: r.error, level: "error" }); }
        catch (e) { notify({ title: "Couldn't run hgs", body: `${e.message}. Is it on your PATH?`, level: "error" }); break; }
      }
      d.answered = true;
      setShared(REG_NUDGE_KEY, Date.now());
      if (this.props.overlay) closeOverlay(this.props.overlay);
    };
    if (cx) cx.spawn(work); else return work(); // close() awaits it
  },
};

Object.assign(Pane.prototype, actions, tabs, boardTab, localReader, hubs);
export default Pane;
