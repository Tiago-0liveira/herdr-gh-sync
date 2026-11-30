// The Local column's git reader (spec 2026-11-23 §1), mixed into the Pane class like actions.js. It runs only from
// spawns that afterRuns (or Start) starts, never from render; the rules are in ./lib/local.js and ./lib/local-read.js.
// One read at a time per copy; copies of one repo share the snapshot through its key (localKey(repo)), so a copy skips a read another one just made.
import { exec, shared, setShared, checking, focused, panes, spaces, layout } from "herdr";
import { copyShown, BOARDS_KEY } from "./lib/board-tab.js";
import { READ_MS, localNext, localValue, localPublishNeeded, canFetch, localToShared, checkoutCache, cachedCheckout, checkoutAfterRead, fetchStillMine } from "./lib/local.js";
import { readLocal, fetchBase } from "./lib/local-read.js";
import { startCandidates, isCheckoutOf } from "./lib/runs.js";
import { parsePrefs, PREFS_KEY } from "./lib/settings.js";

/** Only when Herdr's state can't say (a Board tab copy that hasn't found its tab yet, no layout): a copy that rendered
 *  this recently counts as shown. Every copy re-renders on setShared, so this is a weak fallback, not the rule. */
const SHOWN_MS = 90_000;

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
    const cached = cachedCheckout(this.localMain, now);
    if (cached) return cached;
    const repo = this.model.meta?.repo ?? this.cfg?.repo ?? null; // v4: the copy's hub is its Space's repo
    let folder = null;
    // This Mac only: a Space on another machine has folders this exec can't see.
    for (const c of startCandidates(focused(), panes(), spaces().filter((sp) => !sp.machine))) {
      try {
        const r = await exec("git", ["-C", c.folder, "remote", "get-url", "origin"]);
        if (r.code === 0 && isCheckoutOf(r.stdout, repo)) { folder = c.folder; break; }
      } catch { /* not a git folder */ }
    }
    this.localMain = checkoutCache(folder, now); // only a found checkout is cached: a Space opened later is seen at once
    return folder;
  },

  /** One read (and, when due, one fetch and a read after it). The decisions are localNext's (mod/lib/local.js):
   *  read or skip, fetch (its try time published first, so other copies wait), publish only on a change or the 45 s
   *  heartbeat. Never two reads at once in this copy; every failure is quiet. */
  async readLocalOnce(cx, { force = false } = {}) {
    const mine = () => ({ reading: !!this.localReading, fetching: !!this.fetching, tryAt: this.fetchTryAt ?? null });
    if (localNext({ now: Date.now(), prev: shared(this.localKeyNow()), mine: mine(), force }).kind !== "read") return;
    this.localReading = true;
    try {
      const folder = await this.localCheckout();
      const now = Date.now();
      if (!folder) {
        const empty = { at: now, base: null, fetchedAt: null, fetchFailed: false, fetchTryAt: null, byIssue: {}, noCheckout: true };
        if (localPublishNeeded(shared(this.localKeyNow()), empty, now)) { setShared(this.localKeyNow(), localToShared(empty)); cx.notify(); }
        return;
      }
      const numbers = new Set(this.model.all().map((i) => i.number).filter((n) => n != null));
      const base = this.launch?.base ?? "origin/HEAD";
      let snap = await readLocal(exec, folder, base, numbers, { now });
      this.localMain = checkoutAfterRead(this.localMain, snap);
      if (!snap) { if (shared(this.localKeyNow()) != null) { setShared(this.localKeyNow(), null); cx.notify(); } return; } // unknown looks unknown
      const enabled = parsePrefs(shared(PREFS_KEY)).fetchBase;
      let step = localNext({ now, prev: shared(this.localKeyNow()), mine: mine(), snapshot: snap, enabled, canFetch: canFetch(snap) });
      if (step.kind === "fetch") {
        this.fetching = true;
        this.fetchTryAt = step.tryAt;
        // Publish the try time before fetching, so another copy's fetchDue sees it and doesn't fetch too.
        setShared(this.localKeyNow(), localToShared(localValue(snap, shared(this.localKeyNow()), { tryAt: step.tryAt })));
        let r = { ok: false };
        try {
          // The main worktree: its FETCH_HEAD is the one read. Another copy that tried at the same moment fetches instead.
          r = await fetchBase(exec, snap.main ?? folder, snap.base, { proceed: () => fetchStillMine(shared(this.localKeyNow()), step.tryAt) });
          if (r.ok) snap = (await readLocal(exec, folder, base, numbers, { now: Date.now() })) ?? snap;
        } finally { this.fetching = false; }
        step = { kind: "publish", value: localValue(snap, shared(this.localKeyNow()), r.skipped ? { tryAt: this.fetchTryAt } : { tryAt: this.fetchTryAt, fetchFailed: !r.ok }) };
      }
      if (step.kind === "publish") { setShared(this.localKeyNow(), localToShared(step.value)); cx.notify(); }
    } catch { /* exec or shared state failed: keep what was there, try again next round */ }
    finally { this.localReading = false; }
  },
};
