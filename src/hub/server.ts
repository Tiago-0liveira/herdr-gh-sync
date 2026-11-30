import type { ServerWebSocket } from "bun";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createApi, isCli, type ApiDeps, type SyncControl } from "./api.ts";
import type { EventHub } from "./events.ts";
import type { Store } from "../store/store.ts";
import type { GitHubClient } from "../sync/github.ts";
import { BUDGET_FLOOR, runCycle, type Clock } from "../sync/cycle.ts";
import { initHub } from "../sync/init.ts";
import { classifyError } from "../sync/errors.ts";
import type { AccountReading, CycleReport, ErrorCause, FetchLogEntry, HubEvent, HubStateName, Json, LinkedProject, ProjectRef, SyncStatus } from "../shared/types.ts";
import { BusyError, GitHubError } from "../shared/errors.ts";
import {
  DEFAULT_SLEEP_AFTER_MIN, LINKED_REREAD_MS, effectiveProject, pointsSummary, pruneFetchLog, sleepDue, sleepsAt, stateAfterFetch,
  type FetchOutcome, type LocalTime,
} from "./state.ts";

export const WS_AUTH_TIMEOUT_MS = 5000;
export const CLOSE_UNAUTHORIZED = 4401;

/** pane: the hello said `client: "pane"` (Herdr is open while one is). cli: the upgrade carried `x-hgs-client: cli`. */
interface WsData { authed: boolean; timer: ReturnType<typeof setTimeout> | null; unsubscribe: (() => void) | null; pane: boolean; cli: boolean }

export interface ServerDeps extends ApiDeps { port: number; authTimeoutMs?: number }
export interface RunningServer { url: string; hostname: string; port: number; stop(): Promise<void> }

/** HTTP API + WebSocket event stream on 127.0.0.1 only. */
export function startServer(deps: ServerDeps): RunningServer {
  const handle = createApi(deps);
  const authTimeout = deps.authTimeoutMs ?? WS_AUTH_TIMEOUT_MS;
  const sockets = new Set<ServerWebSocket<WsData>>();
  const server = Bun.serve<WsData>({
    hostname: "127.0.0.1",
    port: deps.port,
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/events" && req.headers.get("upgrade")?.toLowerCase() === "websocket") {
        if (srv.upgrade(req, { data: { authed: false, timer: null, unsubscribe: null, pane: false, cli: isCli(req) } })) return undefined;
        return new Response(JSON.stringify({ error: "upgrade failed" }), { status: 400 });
      }
      return handle(req);
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        ws.data.timer = setTimeout(() => { if (!ws.data.authed) ws.close(CLOSE_UNAUTHORIZED, "token required"); }, authTimeout);
      },
      message(ws, raw) {
        if (ws.data.authed) return; // clients only speak once
        let msg: { token?: unknown; since?: unknown; client?: unknown } = {};
        try { msg = JSON.parse(String(raw)); } catch { /* falls through to unauthorized */ }
        const me = typeof msg.token === "string" ? deps.auth.verify(msg.token) : null;
        if (!me) { ws.close(CLOSE_UNAUTHORIZED, "invalid token"); return; }
        ws.data.authed = true;
        if (ws.data.timer) clearTimeout(ws.data.timer);
        if (msg.client === "pane") { ws.data.pane = true; deps.sync.panes?.(1); }
        if (ws.data.cli || msg.client === "cli") deps.sync.activity?.("cli"); // hgs events: Bun's WebSocket sends no header
        const send = (e: HubEvent | Record<string, unknown>) => ws.send(JSON.stringify(e));
        send({ type: "hello", seq: deps.events.lastSeq });
        if (typeof msg.since === "number") {
          const missed = deps.events.since(msg.since);
          if (missed === "snapshot.required") send({ type: "snapshot.required" });
          else for (const e of missed) send(e);
        }
        ws.data.unsubscribe = deps.events.subscribe((e) => send(e));
      },
      close(ws) {
        sockets.delete(ws);
        if (ws.data.timer) clearTimeout(ws.data.timer);
        ws.data.unsubscribe?.();
        if (ws.data.pane) { ws.data.pane = false; deps.sync.panes?.(-1); }
      },
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    hostname: server.hostname ?? "127.0.0.1",
    port: server.port ?? deps.port,
    async stop() {
      for (const ws of sockets) ws.close(1001, "hub stopping");
      await server.stop(true);
    },
  };
}

// ---------------------------------------------------------------------------- scheduling

export const NIGHTLY_HOUR = 3;
export const BACKUPS_KEPT = 7;

/** YYYY-MM-DD in local time. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** The nightly run is due once per local day, from 03:00. */
export function nightlyDue(now: Date, lastBackupIso: string | null): boolean {
  if (now.getHours() < NIGHTLY_HOUR) return false;
  return !lastBackupIso || localDate(new Date(lastBackupIso)) !== localDate(now);
}

/** answer: the registry entry's; anything but "on" (or a gone entry, null) stops the hub. Absent: not checked. */
export interface LoopSettings { sleepAfterMin: number; project: ProjectRef | "none" | null; answer?: "on" | "off" | "never" | null }

export interface LoopDeps {
  store: Store; gh: GitHubClient; events: EventHub; clock: Clock; hubLogin: string; repo: string; intervalMs: number;
  log?: (l: Record<string, unknown>) => void;
  /** Where nightly copies of the store go; none means no backups (tests, :memory:). */
  backupDir?: string;
  /** The registry's view of this hub, re-read every check (main.ts reads hubs.json). Default: 30 min and the store's choice. */
  settings?: () => LoopSettings;
  /** How often the loop wakes locally to re-read settings, apply the sleep rule and start a due fetch. Default min(60 s, intervalMs). */
  checkMs?: number;
  /** Local-time helpers for points.today/byHour (tests pass utcLocal). */
  local?: LocalTime;
  /**
   * serve: an empty store (never imported) imports as its first fetch, so a refused or failed import is the
   * "error" state with its cause, retried every interval, never an exit. hubLogin is then a placeholder until
   * the import learns the login and calls onLogin.
   */
  importWhenEmpty?: boolean;
  onLogin?: (login: string) => void;
  /** The repo was turned off (or removed) in the registry: main.ts shuts the process down. */
  onTurnedOff?: () => void;
}

const MIN = 60_000;
/** How long Herdr still counts as open after its last pane socket closed. */
export const HERDR_GRACE_MS = 90_000;
const parse = <T>(s: string | null, d: T): T => { if (!s) return d; try { return JSON.parse(s) as T; } catch { return d; } };

/**
 * The hub's heart: fetches every intervalMs while awake, sleeps by the rule in state.ts (zero GitHub calls asleep),
 * wakes on activity, runs the nightly backup, never two fetches at once. Also the API's SyncControl.
 */
export class SyncLoop implements SyncControl {
  private running = false;
  private stopped = false;
  private nextAt: number | null = null;
  private log: (l: Record<string, unknown>) => void;
  private readonly startedAt: number;
  private state: HubStateName = "starting";
  private stateSince: string;
  private error: { cause: ErrorCause; message: string } | null = null;
  private pausedUntil: string | null = null;
  private lastActionAt: number | null = null;
  private lastCliAt: number | null = null;
  private paneCount = 0;
  private paneClosedAt: number | null = null;
  private cfg: LoopSettings;
  /** The Project id the client reads now (undefined: not applied yet). */
  private applied: string | null | undefined = undefined;
  private linkedReadAt: number | null = null;
  private followUp = false;
  private current: Promise<unknown> | null = null;
  /** The store changed under every client: send snapshot.required after the next fetch that succeeds. */
  private reload: "import" | "project" | null = null;

  constructor(private d: LoopDeps) {
    this.log = d.log ?? ((l) => console.log(JSON.stringify(l)));
    this.startedAt = d.clock.now().getTime();
    this.stateSince = d.clock.now().toISOString();
    this.cfg = { sleepAfterMin: DEFAULT_SLEEP_AFTER_MIN, project: this.storedChoice() };
    this.readSettings();
  }

  // ------------------------------------------------------------------ settings and Project

  private storedChoice(): ProjectRef | "none" | null { return parse(this.d.store.meta.get("projectChoice"), null); }

  /** Re-reads the registry's view (a file read, no GitHub call); keeps the last good one when it fails. */
  private readSettings() {
    if (!this.d.settings) { this.cfg = { sleepAfterMin: DEFAULT_SLEEP_AFTER_MIN, project: this.storedChoice() }; return; }
    try {
      const s = this.d.settings();
      this.cfg = { sleepAfterMin: Number.isFinite(s.sleepAfterMin) ? s.sleepAfterMin : DEFAULT_SLEEP_AFTER_MIN, project: s.project ?? this.storedChoice(), answer: s.answer };
    } catch (e) { this.log({ level: "warn", msg: "settings unreadable", error: (e as Error).message }); }
  }

  private linked(): { at: string; projects: LinkedProject[] } | null { return parse(this.d.store.meta.get("linkedProjects"), null); }

  /** What GET /sync calls `project`. */
  private projectNow(): ProjectRef | "none" | null {
    if (this.cfg.project === "none") return "none";
    return effectiveProject(this.cfg.project, this.linked()?.projects ?? null);
  }

  /** Linked Projects are read at start, then hourly while no Project is chosen (1 point). */
  private async readLinkedIfDue() {
    const now = this.d.clock.now().getTime();
    const due = this.linkedReadAt === null || (this.cfg.project === null && now - this.linkedReadAt >= LINKED_REREAD_MS);
    if (!due) return;
    this.linkedReadAt = now;
    try {
      const info = await this.d.gh.repoInfo();
      this.d.store.meta.set("linkedProjects", JSON.stringify({ at: new Date(now).toISOString(), projects: info.projects }));
      if (this.d.store.meta.get("repoId") !== info.repoId) this.log({ msg: "repoId", repo: this.d.repo, repoId: info.repoId });
      this.d.store.meta.set("repoId", info.repoId);
    } catch (e) {
      // Read again on the next fetch. Transient: the cycle meets it too and records it. Without a Project it doesn't matter.
      const transient = e instanceof GitHubError && !e.permanent;
      this.linkedReadAt = null;
      if (transient || this.cfg.project === "none") { this.log({ level: "warn", msg: "linked Projects unreadable", error: (e as Error).message }); return; }
      throw e;
    }
  }

  /** Points the client at the effective Project; a switch (or the first time) clears the field cache so the next fetch reads the new one. */
  /** True when the store switched to another Project (its fields and Status are re-read). */
  private applyProject(): boolean {
    const { store, gh } = this.d;
    const eff = effectiveProject(this.cfg.project, this.linked()?.projects ?? null);
    const id = eff?.id ?? null;
    if (id === this.applied) return false;
    // meta projectId: JSON of the id the store's Status and fields belong to (null = none); absent before per-repo hubs.
    const raw = store.meta.get("projectId");
    gh.useProject(id);
    this.applied = id;
    if (raw !== null && parse<string | null>(raw, null) === id) return false;
    store.meta.set("projectId", JSON.stringify(id));
    // Re-read the fields (free without a Project). Status follows on the next listing: its closed search reaches back the
    // whole Archive window once, so closed issues drop the old Project's Status too.
    store.meta.set("fieldDefs", null);
    store.meta.set("lastCycleAt", null);
    const old = parse<{ title?: string; url?: string; number?: number } | null>(store.meta.get("project"), null);
    const number = eff?.number ?? old?.number ?? 0, sameOld = old?.number === number;
    store.meta.set("project", eff ? JSON.stringify({ title: eff.title ?? (sameOld ? old?.title : "") ?? "", number, url: sameOld ? old?.url ?? "" : "" }) : null);
    this.log({ msg: "project", id, title: eff?.title ?? null });
    return raw !== null || !this.needsImport(); // the first import's own Project choice is covered by reason "import"
  }

  /** POST /project: saves the choice, switches now and fetches once (after the running one, if any). */
  chooseProject(p: ProjectRef | "none"): void {
    this.d.store.meta.set("projectChoice", JSON.stringify(p));
    this.cfg = { ...this.cfg, project: p };
    this.kick(true);
  }

  // ------------------------------------------------------------------ activity and sleep

  /** A "still here" from the pane, or any request from hgs. Wakes an asleep hub. */
  activity(source: "pane" | "cli", opts: { fetch?: boolean } = {}): void {
    const now = this.d.clock.now().getTime();
    this.lastActionAt = now;
    if (source === "cli") this.lastCliAt = now;
    if (this.state === "asleep") {
      this.setState("waking");
      this.log({ msg: "waking", source });
      if (opts.fetch !== false) this.kick();
    }
  }

  /**
   * A pane's /events socket opened (+1) or closed (−1). Herdr is open while one is, and for 90 s after the last
   * closes (a Space switch swaps sockets; a Herdr restart reconnects). With "Sleep after" never, a pane connecting
   * wakes an asleep hub (it may have slept while Herdr was closed).
   */
  panes(delta: 1 | -1): void {
    this.paneCount = Math.max(0, this.paneCount + delta);
    if (delta === -1 && this.paneCount === 0) this.paneClosedAt = this.d.clock.now().getTime();
    if (delta === 1 && this.state === "asleep" && this.cfg.sleepAfterMin === 0) this.activity("pane");
  }
  get herdrOpen() {
    return this.paneCount > 0 || (this.paneClosedAt !== null && this.d.clock.now().getTime() - this.paneClosedAt < HERDR_GRACE_MS);
  }

  private sleepInput() {
    return { lastActionAt: this.lastActionAt ?? this.startedAt, lastCliAt: this.lastCliAt, herdrOpen: this.herdrOpen, sleepAfterMin: this.cfg.sleepAfterMin };
  }

  private checkSleep(now: number) {
    if (this.state === "asleep" || this.state === "waking" || this.running) return;
    if (!sleepDue({ ...this.sleepInput(), now })) return;
    this.nextAt = null;
    this.log({ msg: "asleep", herdrOpen: this.herdrOpen });
    this.setState("asleep");
  }

  private setState(state: HubStateName, extra: { error?: { cause: ErrorCause; message: string } | null; pausedUntil?: string | null } = {}) {
    const error = extra.error ?? null, pausedUntil = extra.pausedUntil ?? null;
    const same = state === this.state && JSON.stringify(error) === JSON.stringify(this.error) && pausedUntil === this.pausedUntil;
    if (state !== this.state) this.stateSince = this.d.clock.now().toISOString();
    this.state = state; this.error = error; this.pausedUntil = pausedUntil;
    if (!same) this.d.events.publish("hub.state", this.status() as unknown as Json);
  }

  // ------------------------------------------------------------------ status

  status(): SyncStatus {
    const { store } = this.d;
    const last = store.meta.get("lastCycle");
    const r = last ? (JSON.parse(last) as CycleReport) : null;
    const since = store.meta.get("pausedSince");
    const reason = store.meta.get("pausedReason") as "budget" | "unreachable" | null;
    const budget = store.meta.get("budget");
    const now = this.d.clock.now().getTime();
    const account = parse<AccountReading | null>(store.meta.get("account"), null);
    const fetchLog = parse<FetchLogEntry[]>(store.meta.get("fetchLog"), []);
    const held = parse<Record<string, number>>(store.meta.get("projectHeld"), {});
    const at = this.state === "asleep" ? null : sleepsAt(this.sleepInput());
    return {
      repo: store.meta.get("repo") ?? "",
      lastCycle: r ? { startedAt: r.startedAt, finishedAt: r.finishedAt, durationMs: Date.parse(r.finishedAt) - Date.parse(r.startedAt), points: r.points, pulled: r.pulled } : null,
      nextCycleAt: this.nextAt === null ? null : new Date(this.nextAt).toISOString(), running: this.running,
      recent: JSON.parse(store.meta.get("recentCycles") ?? "[]"), cycleIntervalS: Math.round(this.d.intervalMs / 1000),
      budget: budget ? JSON.parse(budget) : null,
      paused: since && reason ? { since, reason, banner: `GitHub reads paused since ${since.replace(/\.\d{3}Z$/, "Z")}` } : null,
      state: this.state, stateSince: this.stateSince, error: this.error,
      lastActionAt: this.lastActionAt === null ? null : new Date(this.lastActionAt).toISOString(),
      sleepsAt: at === null ? null : new Date(at).toISOString(), herdrOpen: this.herdrOpen, pausedUntil: this.pausedUntil,
      account,
      points: pointsSummary({ fetchLog, account, now, local: this.d.local }),
      project: this.projectNow(),
      projects: (this.linked()?.projects ?? []).map((p) => ({ ...p, held: held[p.id] ?? 0 })),
    };
  }

  private publishStatus(type: "cycle" | "sync.state") { this.d.events.publish(type, this.status() as unknown as Json); }

  // ------------------------------------------------------------------ fetching

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running) throw new BusyError("cycle running");
    this.running = true;
    const wasPaused = this.d.store.meta.get("pausedSince");
    this.publishStatus("cycle");
    try { return await fn(); }
    finally {
      this.running = false;
      this.publishStatus("cycle");
      if (wasPaused !== this.d.store.meta.get("pausedSince")) this.publishStatus("sync.state");
      if (this.followUp && !this.stopped) { this.followUp = false; this.kick(); }
    }
  }

  /** One fetch: linked Projects when due, the Project, a cycle; then the points, the reading and the state. */
  private async fetchOnce(): Promise<{ report: CycleReport | null; error: unknown }> {
    const { store, gh, events, clock, hubLogin, repo } = this.d;
    const p0 = gh.pointsUsed();
    let report: CycleReport | null = null, error: unknown = null, outcome: FetchOutcome;
    try {
      await this.readLinkedIfDue();
      if (this.applyProject()) this.reload = "project"; // before an import too, so it reads the right Project's Status once
      if (this.needsImport()) { report = await this.importNow(); if (!report.paused) this.reload = "import"; }
      else report = await runCycle({ store, gh, events, clock, hubLogin: store.meta.get("hubLogin") ?? hubLogin, repo, log: this.log });
      const account = gh.lastRate();
      outcome = report.paused === "budget" ? { kind: "budget", resetAt: account?.resetAt ?? parse<{ resetAt?: string } | null>(store.meta.get("budget"), null)?.resetAt ?? null }
        : report.paused === "unreachable" ? { kind: "error", error: report.error ?? { cause: "unreachable", message: "GitHub unreachable" } }
        : { kind: "ok" };
    } catch (e) {
      error = e;
      outcome = { kind: "error", error: classifyError(e) };
      this.log({ level: "error", msg: "fetch failed", cause: outcome.error.cause, error: String((e as Error)?.stack ?? e) });
    }
    const now = clock.now();
    const reading = gh.lastRate();
    if (reading) store.meta.set("account", JSON.stringify(reading));
    const log = pruneFetchLog(parse<FetchLogEntry[]>(store.meta.get("fetchLog"), []), now.getTime());
    store.meta.set("fetchLog", JSON.stringify([...log, { at: now.toISOString(), points: gh.pointsUsed() - p0 }]));
    this.nextAt = now.getTime() + this.d.intervalMs;
    const next = stateAfterFetch(outcome);
    this.setState(next.state, next);
    if (this.reload && !error && report && !report.paused) {
      // Connected panes loaded their snapshot before this; the pane's live.js reloads on snapshot.required.
      events.publish("snapshot.required", { reason: this.reload });
      this.reload = null;
    }
    return { report, error };
  }

  /** Never imported: no finished import and no cycle on record (meta "imported" is set once initHub completes). */
  private needsImport(): boolean {
    const m = this.d.store.meta;
    return !!this.d.importWhenEmpty && !m.get("imported") && !m.get("lastCycle");
  }

  private async importNow(): Promise<CycleReport> {
    const { store, gh, repo, clock } = this.d;
    const startedAt = clock.now().toISOString(), p0 = gh.pointsUsed();
    // The same floor as a cycle: a large import must not spend the account's last points.
    const rl = await gh.rateLimit();
    if (rl.remaining < rl.limit * BUDGET_FLOOR) {
      store.meta.set("budget", JSON.stringify({ remaining: rl.remaining, limit: rl.limit, resetAt: rl.resetAt }));
      this.log({ level: "warn", msg: "import waits: under the points floor", remaining: rl.remaining });
      return { startedAt, finishedAt: clock.now().toISOString(), pulled: 0, gone: 0, expired: 0, points: gh.pointsUsed() - p0, paused: "budget" };
    }
    this.log({ msg: "empty store: importing", repo });
    const r = await initHub({ store, gh, repo });
    store.meta.set("imported", clock.now().toISOString());
    const login = store.meta.get("hubLogin")!;
    this.log({ msg: "init", ...r, login, points: gh.pointsUsed() - p0 });
    this.d.onLogin?.(login);
    return { startedAt, finishedAt: clock.now().toISOString(), pulled: r.issues, gone: 0, expired: 0, points: gh.pointsUsed() - p0 };
  }

  /** Starts a fetch now unless one runs (then, with followUp, one more right after it). */
  private kick(followUp = false): Promise<unknown> {
    if (this.running) { if (followUp) this.followUp = true; return this.current ?? Promise.resolve(); }
    this.current = this.exclusive(() => this.fetchOnce()).catch((e) => this.log({ level: "error", msg: "fetch failed", error: String(e) }));
    return this.current;
  }

  /** Resolves when the fetch running now (and its follow-up) is done. For tests and shutdown. */
  async idle(): Promise<void> { while (this.running || this.current) { const c = this.current; await c; if (this.current === c) this.current = null; } }

  /** POST /sync/run and `sync run`: one fetch now, its report; a failure is still thrown (after the state records it). */
  async runNow(): Promise<CycleReport> {
    const r = await this.exclusive(() => this.fetchOnce());
    if (r.error) throw r.error;
    return r.report!;
  }

  /** One scheduled turn: settings, the nightly backup when due, the sleep rule, then a fetch when one is due. */
  async tick(): Promise<"ran" | "skipped" | "idle"> {
    if (this.running) return "skipped";
    if (this.stopped) return "idle";
    this.readSettings();
    if (this.cfg.answer !== undefined && this.cfg.answer !== "on") {
      // hgs repo off couldn't find this process (or it was started by hand): stop fetching for a repo that is off.
      this.log({ msg: "turned off in the registry: stopping", repo: this.d.repo, answer: this.cfg.answer });
      this.stop();
      this.d.onTurnedOff?.();
      return "idle";
    }
    const { store, clock } = this.d;
    try { if (nightlyDue(clock.now(), store.meta.get("lastBackup"))) await this.nightly(); }
    catch (e) { this.log({ level: "error", msg: "nightly failed", error: String((e as Error)?.stack ?? e) }); }
    const now = clock.now().getTime();
    this.checkSleep(now);
    if (this.state === "asleep" || this.running) return "idle";
    if (this.state === "paused" && this.pausedUntil && now < Date.parse(this.pausedUntil)) return "idle";
    if (this.nextAt !== null && now < this.nextAt) return "idle";
    try { await this.exclusive(() => this.fetchOnce()); } catch (e) { if (e instanceof BusyError) return "skipped"; throw e; }
    return "ran";
  }

  /** The nightly run: a backup of the store, nothing else (local: runs asleep too). */
  private async nightly() {
    const { store, clock, backupDir } = this.d;
    if (backupDir) {
      mkdirSync(backupDir, { recursive: true });
      const file = join(backupDir, `hub-${localDate(clock.now())}.sqlite`);
      if (existsSync(file)) rmSync(file);
      store.backupTo(file);
      const all = readdirSync(backupDir).filter((f) => /^hub-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) rmSync(join(backupDir, old));
      this.log({ msg: "backup", file });
    }
    store.meta.set("lastBackup", clock.now().toISOString());
  }

  private get checkMs() { return this.d.checkMs ?? Math.min(MIN, this.d.intervalMs); }

  /** Sleeps checkMs, ticks, repeats (maxTicks for tests). */
  async runLoop(maxTicks = Infinity) {
    for (let i = 0; i < maxTicks && !this.stopped; i++) {
      await this.d.clock.sleep(this.checkMs);
      if (this.stopped) break;
      try { await this.tick(); } catch (e) { this.log({ level: "error", msg: "tick failed", error: String((e as Error)?.stack ?? e) }); }
    }
  }
  /** Fetches at once (state starting → live), then the loop. */
  start() { void (async () => { await this.tick().catch(() => "idle"); await this.runLoop(); })(); }
  stop() { this.stopped = true; }
}
