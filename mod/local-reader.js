// The Local column's git reader (spec 2026-11-23 §1), mixed into the Pane class like actions.js. It runs only from
// spawns that afterRuns (or Start) starts, never from render; the rules are in ./lib/local.js and ./lib/local-read.js.
// One read at a time per copy; copies share the snapshot through LOCAL_KEY, so a copy skips a read another one just made.
import { exec, shared, setShared, checking, focused, panes, spaces, layout } from "herdr";
import { copyShown, BOARDS_KEY } from "./lib/board-tab.js";
import { LOCAL_KEY, READ_MS, fetchDue, fetchArgv, localFromShared, localToShared } from "./lib/local.js";
import { readLocal, fetchBase } from "./lib/local-read.js";
import { startCandidates, isCheckoutOf } from "./lib/runs.js";
import { parsePrefs, PREFS_KEY } from "./lib/settings.js";

/** Only when Herdr's state can't say (a Board tab copy that hasn't found its tab yet, no layout): a copy that rendered
 *  this recently counts as shown. Every copy re-renders on setShared, so this is a weak fallback, not the rule. */
const SHOWN_MS = 90_000;
/** How long the found checkout is trusted before it is looked up again. */
const CHECKOUT_MS = 5 * 60_000;

export const localReader = {
  /** True while this copy shows the Board tab's Table, or any copy sorted by Local. Decided at render; read from spawns. */
  localWanted() {
    if (checking() || !this.model?.hasSnapshot || !["main", "board", "split"].includes(this.role)) return false;
    if (this.sortNow().key === "local") return true;
    return this.role === "board" && this.nav.top().kind === "board" && this.boardViewKind?.() === "table";
  },

  /** Is this copy on screen? Herdr's state decides (copyShown); the render-time fallback only where it can't. */
  localShown() {
    const reg = shared(BOARDS_KEY);
    const v = copyShown(this.role, { spaces: spaces(), layout: layout(), panes: panes(), boardTabId: this.role === "board" ? this.boardTabId ?? null : null,
      boardTabs: reg && typeof reg === "object" ? Object.values(reg).filter((x) => typeof x === "string") : [] });
    return v ?? Date.now() - (this.localSeenAt ?? 0) < SHOWN_MS;
  },

  /** Called from afterRuns' spawn after a render: keep one loop going while this copy is shown and wants Local.
   *  The loop re-checks both every pass and stops at once when either turns false. */
  localTick(cx) {
    if (!this.localWanted()) return;
    this.localSeenAt = Date.now();
    if (this.localLoop || !this.localShown()) return;
    this.localLoop = true;
    cx.spawn(async (cx) => {
      try {
        while (this.localWanted() && this.localShown()) {
          await this.readLocalOnce(cx);
          await cx.sleep(READ_MS);
        }
      } finally { this.localLoop = false; }
    });
  },

  /** Right after Start with agent returns: one read now (skipped if one is running). */
  readLocalNow(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => { await this.readLocalOnce(cx, { force: true }); });
  },

  /** The checkout of the hub's repo on this Mac, found the way Start finds it; null when no Space has it open. */
  async localCheckout() {
    const now = Date.now();
    if (this.localMain && now - this.localMain.at < CHECKOUT_MS) return this.localMain.folder;
    const repo = this.model.meta?.repo;
    let folder = null;
    // This Mac only: a Space on another machine has folders this exec can't see.
    for (const c of startCandidates(focused(), panes(), spaces().filter((sp) => !sp.machine))) {
      try {
        const r = await exec("git", ["-C", c.folder, "remote", "get-url", "origin"]);
        if (r.code === 0 && isCheckoutOf(r.stdout, repo)) { folder = c.folder; break; }
      } catch { /* not a git folder */ }
    }
    this.localMain = { folder, at: now };
    return folder;
  },

  /** One read (and, when due, one fetch and a read after it). Never two at once; every failure is quiet. */
  async readLocalOnce(cx, { force = false } = {}) {
    if (this.localReading) return;
    const prev = shared(LOCAL_KEY);
    const fresh = localFromShared(prev, Date.now());
    if (!force && fresh && Date.now() - fresh.at < READ_MS - 2000) return; // another copy just read
    this.localReading = true;
    try {
      const main = await this.localCheckout();
      const now = Date.now();
      if (!main) {
        setShared(LOCAL_KEY, localToShared({ at: now, base: null, fetchedAt: null, fetchFailed: false, fetchTryAt: null, byIssue: {}, noCheckout: true }));
        cx.notify();
        return;
      }
      const numbers = new Set(this.model.all().map((i) => i.number).filter((n) => n != null));
      const base = this.launch?.base ?? "origin/HEAD";
      let snap = await readLocal(exec, main, base, numbers, { now });
      if (!snap) { setShared(LOCAL_KEY, null); cx.notify(); return; } // unknown looks unknown: every cell empty
      const tryAt = Math.max(prev?.snapshot?.fetchTryAt ?? 0, this.fetchTryAt ?? 0) || null;
      // A failure stays shown until the next try, unless someone fetched since (FETCH_HEAD is newer than our try).
      let fetchFailed = !!(prev?.snapshot?.fetchFailed && tryAt && !(snap.fetchedAt != null && snap.fetchedAt >= tryAt));
      const enabled = parsePrefs(shared(PREFS_KEY)).fetchBase;
      if (fetchArgv(main, snap.base) && fetchDue({ now, fetchedAt: snap.fetchedAt, lastTryAt: tryAt, running: !!this.fetching, enabled })) {
        this.fetching = true;
        this.fetchTryAt = Date.now();
        try {
          const r = await fetchBase(exec, main, snap.base);
          fetchFailed = !r.ok;
          if (r.ok) snap = (await readLocal(exec, main, base, numbers, { now: Date.now() })) ?? snap;
        } finally { this.fetching = false; }
      }
      setShared(LOCAL_KEY, localToShared({ ...snap, fetchFailed, fetchTryAt: this.fetchTryAt ?? tryAt }));
      cx.notify();
    } catch { /* exec or shared state failed: keep what was there, try again next round */ }
    finally { this.localReading = false; }
  },
};
