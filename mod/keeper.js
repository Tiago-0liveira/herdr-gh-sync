// The hub keeper (final review I2-I4): hub starts and stops, a light listener on every running hub, the "still here"
// check, the toasts and their clicks, the Choose repos dialog, and HUBS_KEY. It lives in the Issues button copy, the
// one copy Herdr always shows, so it works with the Issues panel hidden or never opened. It reacts to the button's
// renders (Herdr re-renders it on spaces() and focus changes) and to the existing 10 s and 60 s timers: no faster poll.
// A shared lease keeps it to one copy. The decisions are in ./lib (keeper.js, spaces.js, activity.js, registry.js).
import { checking, readTextFile, home, exec, run, shared, setShared, spaces, focused, agents, layout, notify, openOverlay, nextCommand } from "herdr";
import { WebSocket } from "websocket";
import { createApi, parseConfig, helloAs, answers, hgsJson, hgsArgs } from "./lib/api.js";
import { createLive, wsUrl } from "./lib/live.js";
import { parseRegistry, registryPath, hubOf, hubsToShow, legacyHub, entryOf } from "./lib/registry.js";
import { spaceRepos, reposOf, foldersToRead, shownRow, hubPlan, spacesKey, parseHubCommand, promptAction, spaceOfRepo, needsMap, applyNeedsEvent, questionToast, elsewhere } from "./lib/spaces.js";
import { activityState, activityCheck } from "./lib/activity.js";
import { failedStart, holdStarts, oldHub, leaseOk, hubsValue, chooseReposDue, shownHub, requestOf, notRepoFolders } from "./lib/keeper.js";
import { reposDialogView, reposDialogHeight } from "./lib/view.js";
import { panelState, PANEL_CHILD } from "./lib/board-tab.js";

const CONFIG = () => `${home()}/.config/herdr-gh-sync/config.json`;
export const HUBS_KEY = "herdr-gh-sync.hubs";
export const OPEN_KEY = "herdr-gh-sync.open";
/** Panes → keeper: { kind: "start" | "restart", repo, at, nonce } ("Try again", "Turn on"). */
export const HUB_REQ_KEY = "herdr-gh-sync.hubRequest";
/** Panes → keeper: { at, repo } when the pane was used (written at most once a minute per copy). */
export const USED_KEY = "herdr-gh-sync.used";
/** Shared: when each repo last got a "still here" (ms), so the 5-minute spacing holds across copies. */
export const PING_KEY = "herdr-gh-sync.activityAt";
/** Shared: bumped after an hgs answer so every copy re-reads the registry now. */
export const REG_NUDGE_KEY = "herdr-gh-sync.registryAt";
const LEASE_KEY = "herdr-gh-sync.keeper";

const nonce = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export class HubKeeper {
  constructor(cx) {
    this.id = `keeper-${nonce()}`;
    this.reg = parseRegistry(null);
    this.legacy = null;
    this.remotes = {};
    this.reading = new Set();
    this.busy = new Set();
    this.errors = {}; // repo → failedStart(): backing off
    this.listeners = new Map(); // repo → { hub, map, sync, live, stopped }
    this.prompted = new Set(); // New repo toasts posted this session (in memory: once per Herdr session)
    this.restarted = new Set(); // pre-v4 hubs restarted this session
    this.pending = []; // activity counted inside the 5-minute spacing
    this.lastCheck = Date.now();
    if (checking()) return;
    this.claim();
    this.loadRegistry(cx, { first: true });
    cx.timer.every(10_000, (cx) => { this.claim(); this.loadRegistry(cx); });
    cx.timer.every(60_000, (cx) => this.minute(cx));
    this.commands(cx);
  }

  /** The lease: only the copy holding it runs lifecycle work (a second window's button stays quiet). */
  claim() {
    const now = Date.now();
    this.leader = leaseOk(shared(LEASE_KEY), this.id, now);
    if (this.leader) setShared(LEASE_KEY, { owner: this.id, at: now });
  }

  rows() { return spaceRepos(spaces(), this.remotes, { home: home() }); }

  /** Every render of the button: Space changes plan once (debounced); a pane's request is taken. */
  render(cx) {
    if (checking() || !cx || !this.leader) return;
    const key = spacesKey(spaces());
    if (key !== this.spacesSeen) {
      this.spacesSeen = key;
      this.replanSoon(cx, 400);
    }
    const req = requestOf(shared(HUB_REQ_KEY), this.reqSeen, Date.now());
    if (req) { this.reqSeen = shared(HUB_REQ_KEY).nonce; delete this.errors[req.repo]; this.hubCommand(req.kind, req.repo, cx, { soon: true }); }
    else if (shared(HUB_REQ_KEY)?.nonce) this.reqSeen = shared(HUB_REQ_KEY).nonce;
    const n = shared(REG_NUDGE_KEY) ?? null;
    if (n !== this.nudgeSeen) { const first = this.nudgeSeen === undefined; this.nudgeSeen = n; if (!first) this.loadRegistry(cx, { soon: true }); }
  }

  /** One plan after `ms` (a burst of changes runs each command once); one pending at a time. */
  replanSoon(cx, ms = 1000, { load = false } = {}) {
    if (this.replanQueued) { this.replanAgain = true; return; }
    this.replanQueued = true;
    cx.spawn(async (cx) => {
      try {
        do {
          this.replanAgain = false;
          await cx.sleep(ms);
          await this.readRemotes();
          await this.reconcile(cx, { load });
        } while (this.replanAgain);
      } finally { this.replanQueued = false; }
    });
  }

  loadRegistry(cx, { first = false, soon = false } = {}) {
    cx.spawn(async (cx) => {
      if (soon) await cx.sleep(0); // from render: nothing runs in the render phase
      const [regText, cfgText] = await Promise.all([readTextFile(registryPath(home())).catch(() => null), readTextFile(CONFIG()).catch(() => null)]);
      const reg = parseRegistry(regText);
      const legacy = legacyHub(reg, parseConfig(cfgText));
      const changed = first || JSON.stringify(reg) !== JSON.stringify(this.reg) || JSON.stringify(legacy) !== JSON.stringify(this.legacy);
      this.reg = reg; this.legacy = legacy;
      if (first) this.spacesSeen = spacesKey(spaces());
      if (changed && this.leader) { await this.readRemotes(); await this.reconcile(cx, { load: first }); }
      cx.notify();
    });
  }

  async readRemotes(folders = null) {
    for (const f of folders ?? foldersToRead(spaces(), this.remotes, { home: home() })) {
      if (this.reading.has(f)) continue;
      this.reading.add(f);
      try {
        const r = await exec("git", ["-C", f, "remote", "get-url", "origin"], { timeout: 5000 });
        this.remotes[f] = r.code === 0 ? r.stdout.trim() : null;
      } catch { this.remotes[f] = null; }
      finally { this.reading.delete(f); }
    }
  }

  /** Start the hubs of on repos with a Space open (not while a failed start backs off), stop those whose last Space
   *  closed, keep a listener on every running hub, the first-run dialog, the New repo toasts, and HUBS_KEY. */
  async reconcile(cx, { load = false } = {}) {
    if (checking() || !this.leader) return;
    const rows = this.rows();
    if (rows.some((r) => r.kind === "pending")) { this.replanSoon(cx, 1000, { load }); return; }
    const groups = reposOf(rows), open = groups.map((g) => g.repo);
    if (!this.reg.exists && this.legacy) { this.migrateOnce(cx); this.prevOpen = open; this.publish(cx); return; }
    this.maybeChooseRepos(rows);
    if (!this.reg.exists) { this.prevOpen = open; this.publish(cx); return; }
    const now = Date.now();
    const answering = {};
    for (const r of holdStarts(hubPlan({ open, registry: this.reg, busy: this.busy }).start, this.errors, now)) {
      const h = hubOf(this.reg, r);
      answering[r] = h ? await answers((u, o) => fetch(u, o), h.hubUrl, { sleep: (ms) => cx.sleep(ms) }) : false;
    }
    // On load: on repos with no Space open whose hub still answers (left from an earlier session) are stopped too (M6).
    let prevOpen = this.prevOpen ?? null;
    if (prevOpen == null) {
      prevOpen = [...open];
      for (const r of Object.keys(this.reg.repos)) {
        const h = hubOf(this.reg, r);
        if (h && !open.some((o) => o.toLowerCase() === r.toLowerCase()) && await answers((u, o) => fetch(u, o), h.hubUrl, { sleep: (ms) => cx.sleep(ms) })) prevOpen.push(r);
      }
    }
    const plan = hubPlan({ open, prevOpen, registry: this.reg, answering, busy: this.busy });
    this.prevOpen = [...open, ...plan.keep];
    for (const r of holdStarts(plan.start, this.errors, now)) this.hubCommand("start", r, cx);
    for (const r of plan.stop) this.hubCommand("stop", r, cx);
    this.syncListeners(cx, open);
    if (!chooseReposDue({ reg: this.reg, rows, opened: this.dialogOpened })) this.newRepoToasts(groups);
    const shown = shownRow(rows)?.spaceId ?? null;
    const switched = shown !== this.shownSeen;
    this.shownSeen = shown;
    if (load || switched) this.activity(cx, { immediate: true }); // opening Herdr or switching Space is using it
    this.publish(cx);
  }

  /** `hgs hub start|stop|restart <repo> --json`, one in flight per repo. A failed start backs off (30 s … 5 min). */
  hubCommand(kind, repo, cx, { soon = false } = {}) {
    if (checking() || this.busy.has(repo)) return;
    this.busy.add(repo);
    const before = spacesKey(spaces());
    cx.spawn(async (cx) => {
      if (soon) await cx.sleep(0);
      this.publish(cx);
      let res;
      // hgs may wait 45 s for its start lock, then 30 s for the port.
      try { res = hgsJson(await exec("hgs", hgsArgs[kind](repo), { timeout: 90_000 })); }
      catch (e) { res = { ok: false, error: /time/i.test(String(e.message)) ? `hgs hub ${kind} took too long (${e.message})` : `Couldn't run hgs (${e.message}). Is it on your PATH?` }; }
      finally { this.busy.delete(repo); }
      if (res.ok && res.data?.started === false && res.data?.error) res = { ok: false, error: res.data.error }; // the process died in the wait
      if (kind !== "stop") {
        if (res.ok) delete this.errors[repo]; else this.errors[repo] = failedStart(this.errors[repo], res.error, Date.now());
        if (res.ok) { this.listeners.get(repo)?.live?.stop(); this.listeners.delete(repo); this.syncListeners(cx); } // reconnect to the new process
      }
      // Plan again only when Spaces changed while it ran (that plan skipped this busy repo).
      if (spacesKey(spaces()) !== before) this.replanSoon(cx, 400);
      this.publish(cx);
      setShared(REG_NUDGE_KEY, Date.now()); // panes re-follow (a restarted hub, a new port)
    });
  }

  /** Before any registry: `hgs hubs --json` migrates hub.json into hubs.json once; then re-read it. */
  migrateOnce(cx) {
    if (this.migrated) return;
    this.migrated = true;
    cx.spawn(async (cx) => {
      try { await exec("hgs", ["hubs", "--json"], { timeout: 30_000 }); } catch { /* no hgs: stay on config.json */ }
      this.loadRegistry(cx);
    });
  }

  /** A light listener (hello client "pane") on every running hub: needs_you for "+1" and the question toast, and its
   *  /sync (on hello, cycle, sync.state, hub.state) for HUBS_KEY. A hub without `state` runs pre-v4 code: restarted once. */
  syncListeners(cx, open = null) {
    const repos = open ?? reposOf(this.rows()).map((g) => g.repo);
    const want = new Map(hubsToShow(this.reg, repos).map((h) => [h.repo, h]));
    for (const [repo, l] of this.listeners) {
      if (want.has(repo) && l.hub.hubUrl === want.get(repo).hubUrl && l.hub.token === want.get(repo).token) continue;
      l.stopped = true; l.live?.stop(); this.listeners.delete(repo);
    }
    for (const [repo, hub] of want) if (!this.listeners.has(repo)) this.listen(cx, repo, hub);
  }

  listen(cx, repo, hub) {
    const l = { hub, map: {}, sync: null, live: null, stopped: false };
    this.listeners.set(repo, l);
    const api = createApi({ fetch: (u, o) => fetch(u, o), baseUrl: hub.hubUrl, token: hub.token });
    cx.spawn(async (cx) => {
      if (l.stopped) return;
      l.live = createLive({
        connect: async (url) => helloAs(await WebSocket.connect(url), "pane"), url: wsUrl(hub.hubUrl), token: hub.token,
        onState: () => {},
        onSnapshotRequired: () => {
          void Promise.all([api.list({}), api.sync()]).then(([issues, sync]) => {
            if (l.stopped) return;
            l.map = needsMap(issues); l.sync = sync;
            delete this.errors[repo]; // it answers: a start that hgs gave up on came up after all (M16)
            if (oldHub(sync) && !this.restarted.has(repo)) { this.restarted.add(repo); this.hubCommand("restart", repo, cx); }
            this.publish(cx);
          }).catch(() => {});
        },
        onEvent: (e) => {
          if (l.stopped) return;
          if (e.type === "hub.state" || e.type === "cycle" || e.type === "sync.state") {
            const was = l.sync?.state;
            l.sync = e.data;
            if (e.data?.state !== was) this.publish(cx);
            return;
          }
          const r = applyNeedsEvent(l.map, e);
          if (r.map === l.map) return;
          l.map = r.map;
          if (r.asked && repo.toLowerCase() !== String(this.shownRepo() ?? "").toLowerCase()) notify(questionToast(repo, r.asked));
          this.publish(cx);
        },
        sleep: (ms) => cx.sleep(ms),
      });
      if (l.stopped) { l.live.stop(); return; }
      await l.live.done;
    });
  }

  shownRepo() { const r = shownRow(this.rows()); return r?.kind === "repo" ? (entryOf(this.reg, r.repo)?.[0] ?? r.repo) : null; }

  /** The 60 s tick: the activity check, a re-read of folders that weren't a GitHub checkout, and a plan (a failed
   *  start whose wait ended is started again here). */
  minute(cx) {
    if (!this.leader) return;
    this.activity(cx);
    const nr = notRepoFolders(this.rows());
    for (const f of nr) delete this.remotes[f];
    if (nr.length || Object.keys(this.errors).length) this.replanSoon(cx, 0);
  }

  /** POST /activity to each repo where something counted; at most every 5 minutes per repo, pending ones go later. */
  activity(cx, { immediate = false } = {}) {
    if (!this.leader || this.legacy || !this.reg.exists) return;
    const now = Date.now();
    const used = shared(USED_KEY);
    const pending = [...this.pending];
    if (used?.at > this.lastCheck && used.repo) pending.push(used.repo); // a pane was used (its own handlers)
    this.lastCheck = now;
    const rows = this.rows();
    const cur = activityState({ rows, focused: focused(), agents: agents() });
    const eligible = hubsToShow(this.reg, reposOf(rows).map((g) => g.repo)).map((h) => h.repo);
    const lastPing = { ...(shared(PING_KEY) ?? {}) };
    const r = activityCheck(this.activityPrev ?? null, cur, { now, lastPing, immediate, eligible, pending });
    this.activityPrev = r.snapshot;
    this.pending = r.pending;
    if (!r.ping.length) return;
    cx.spawn(async (cx) => {
      const merged = {};
      for (const [k, t] of Object.entries({ ...(shared(PING_KEY) ?? {}), ...Object.fromEntries(r.ping.map((x) => [x, now])) })) if (Date.now() - t < 5 * 60_000) merged[k] = t;
      setShared(PING_KEY, merged);
      for (const repo of r.ping) {
        const h = hubOf(this.reg, repo);
        if (h) await createApi({ fetch: (u, o) => fetch(u, o), baseUrl: h.hubUrl, token: h.token }).activity().catch(() => {});
      }
    });
  }

  /** The New repo toast: only while the Issues panel is hidden, once per repo per Herdr session (in memory). */
  newRepoToasts(groups) {
    const { panelShown, active } = panelState(layout());
    if (panelShown && active === PANEL_CHILD) return;
    for (const g of groups) {
      if (entryOf(this.reg, g.repo)?.[1]?.answer || this.prompted.has(g.repo.toLowerCase())) continue;
      this.prompted.add(g.repo.toLowerCase());
      notify({ title: `${g.repo} isn't synced`, body: "Click to choose. hgs sync reads GitHub every 5 minutes and spends GitHub points.", level: "info", action: promptAction(g.repo) });
    }
  }

  /** Choose repos, once: until the registry records it (also after the upgrade's migration), with a GitHub Space open. */
  maybeChooseRepos(rows) {
    if (!chooseReposDue({ reg: this.reg, rows, opened: this.dialogOpened })) return;
    this.dialogOpened = true;
    const scan = { pending: true, repos: reposOf(rows).map((g) => ({ repo: g.repo, spaces: g.spaces.map((x) => x.name), answer: entryOf(this.reg, g.repo)?.[1]?.answer ?? null })) };
    const height = reposDialogHeight(reposDialogView({ scan, spaces: rows, sleepAfterMin: this.reg.sleepAfterMin }));
    openOverlay({ mod: "herdr-gh-sync", props: { dialog: "repos" }, kind: "dialog", modal: true, width: 600, height });
  }

  /** Toast clicks reach shown copies only: this one is always shown. Show the panel on that repo's Space; for a
   *  question, hand the issue to the panel (OPEN_KEY with the repo: it opens once it follows that repo). */
  commands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const h = parseHubCommand(await nextCommand());
        if (!h || !this.leader) continue;
        const rows = this.rows();
        const sp = spaceOfRepo(rows, h.repo);
        if (sp && !rows.find((r) => r.spaceId === sp)?.active) run("space.select", { id: sp });
        run("layout.select", { stack: "panel-body", child: PANEL_CHILD });
        run("layout.show", { id: "panel" });
        if (h.kind === "ask") setShared(OPEN_KEY, { issue: String(h.issue), repo: h.repo, at: Date.now(), nonce: nonce() });
      }
    });
  }

  /** HUBS_KEY for the panes and the button: written only when it changes (state, not per-minute text). */
  publish(cx) {
    const rows = this.rows();
    const row = shownRow(rows);
    const repo = this.shownRepo();
    const counts = {};
    for (const [r, l] of this.listeners) counts[r] = Object.keys(l.map).length;
    const v = hubsValue({ shown: shownHub(row, this.reg, repo ? this.listeners.get(repo)?.sync ?? null : null, { busy: this.busy, errors: this.errors }),
      elsewhere: elsewhere(counts, repo, rows), busy: this.busy, errors: this.errors, login: null, legacy: !!this.legacy });
    this.value = v;
    const text = JSON.stringify(v);
    if (text === this.published) return;
    this.published = text;
    cx.spawn(async (cx) => { await cx.sleep(0); setShared(HUBS_KEY, v); });
  }
}
