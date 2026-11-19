import type { ServerWebSocket } from "bun";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createApi, type ApiDeps, type SyncControl } from "./api.ts";
import type { EventHub } from "./events.ts";
import type { Store } from "../store/store.ts";
import type { GitHubClient } from "../sync/github.ts";
import { runCycle, type Clock } from "../sync/cycle.ts";
import { reconcile } from "../sync/reconcile.ts";
import type { CycleReport, HubEvent, Json, SyncStatus } from "../shared/types.ts";
import { BusyError } from "../shared/errors.ts";

export const WS_AUTH_TIMEOUT_MS = 5000;
export const CLOSE_UNAUTHORIZED = 4401;

interface WsData { authed: boolean; timer: ReturnType<typeof setTimeout> | null; unsubscribe: (() => void) | null }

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
        if (srv.upgrade(req, { data: { authed: false, timer: null, unsubscribe: null } })) return undefined;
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
        let msg: { token?: unknown; since?: unknown } = {};
        try { msg = JSON.parse(String(raw)); } catch { /* falls through to unauthorized */ }
        const me = typeof msg.token === "string" ? deps.auth.verify(msg.token) : null;
        if (!me) { ws.close(CLOSE_UNAUTHORIZED, "invalid token"); return; }
        ws.data.authed = true;
        if (ws.data.timer) clearTimeout(ws.data.timer);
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
export function nightlyDue(now: Date, lastReconcileIso: string | null): boolean {
  if (now.getHours() < NIGHTLY_HOUR) return false;
  return !lastReconcileIso || localDate(new Date(lastReconcileIso)) !== localDate(now);
}

export interface LoopDeps {
  store: Store; gh: GitHubClient; events: EventHub; clock: Clock; hubLogin: string; intervalMs: number;
  log?: (l: Record<string, unknown>) => void;
  /** Where nightly copies of the store go; none means no backups (tests, :memory:). */
  backupDir?: string;
}

/** Runs a cycle every intervalMs and the nightly reconcile + backup, never two at once. Also the API's SyncControl. */
export class SyncLoop implements SyncControl {
  private running = false;
  private stopped = false;
  private nextAt: string | null = null;
  private log: (l: Record<string, unknown>) => void;
  constructor(private d: LoopDeps) { this.log = d.log ?? ((l) => console.log(JSON.stringify(l))); }

  status(): SyncStatus {
    const { store } = this.d;
    const last = store.meta.get("lastCycle");
    const r = last ? (JSON.parse(last) as CycleReport) : null;
    const since = store.meta.get("pausedSince");
    const reason = store.meta.get("pausedReason") as "budget" | "unreachable" | null;
    const queueLength = store.queueLength();
    const budget = store.meta.get("budget");
    const project = store.meta.get("project");
    const errors = [...store.failedChanges(), ...store.pendingChanges().filter((c) => c.error)]
      .sort((a, b) => a.id - b.id).map((c) => ({ issue: c.issue, field: c.field, message: c.error! }));
    return {
      repo: store.meta.get("repo") ?? "",
      project: project ? (JSON.parse(project) as { title: string }).title : "",
      lastCycle: r ? { startedAt: r.startedAt, finishedAt: r.finishedAt, durationMs: Date.parse(r.finishedAt) - Date.parse(r.startedAt), points: r.points, pulled: r.pulled, pushed: r.pushed } : null,
      nextCycleAt: this.nextAt, running: this.running, queueLength, errors,
      recent: JSON.parse(store.meta.get("recentCycles") ?? "[]"), cycleIntervalS: Math.round(this.d.intervalMs / 1000),
      budget: budget ? JSON.parse(budget) : null,
      paused: since && reason ? { since, reason, banner: `GitHub sync paused since ${since.replace(/\.\d{3}Z$/, "Z")}, ${queueLength} changes waiting` } : null,
    };
  }

  private publishStatus(type: "cycle" | "sync.state") { this.d.events.publish(type, this.status() as unknown as Json); }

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
      this.publishNeedsYou();
    }
  }

  private needsYou = new Map<string, string[]>();
  /** One needs_you event per user whose list changed since the last check. */
  private publishNeedsYou() {
    const now = this.d.store.needsYouAll();
    for (const user of new Set([...now.keys(), ...this.needsYou.keys()])) {
      const ids = now.get(user) ?? [];
      if (ids.join() !== (this.needsYou.get(user) ?? []).join()) this.d.events.publish("needs_you", { user, ids });
    }
    this.needsYou = now;
  }

  private cycle(opts: { force?: boolean; dryRun?: boolean }) {
    const { store, gh, events, clock, hubLogin, intervalMs } = this.d;
    return runCycle({ store, gh, events, clock, hubLogin, intervalMs, log: this.log }, opts);
  }

  runNow(opts: { force: boolean; dryRun: boolean }): Promise<CycleReport> { return this.exclusive(() => this.cycle(opts)); }

  /** One scheduled turn: the nightly work when due, then a cycle. */
  async tick(): Promise<"ran" | "skipped"> {
    if (this.running) return "skipped";
    try {
      await this.exclusive(async () => {
        const { store, clock } = this.d;
        try {
          if (nightlyDue(clock.now(), store.meta.get("lastReconcile"))) await this.nightly();
          await this.cycle({});
        } finally {
          // The next scheduled cycle is one interval after this one finished (the loop sleeps that long next).
          this.nextAt = new Date(clock.now().getTime() + this.d.intervalMs).toISOString();
        }
      });
    } catch (e) {
      this.log({ level: "error", msg: "tick failed", error: String((e as Error)?.stack ?? e) });
    }
    return "ran";
  }

  private async nightly() {
    const { store, gh, events, clock, hubLogin, backupDir } = this.d;
    if (backupDir) {
      mkdirSync(backupDir, { recursive: true });
      const file = join(backupDir, `hub-${localDate(clock.now())}.sqlite`);
      if (existsSync(file)) rmSync(file);
      store.backupTo(file);
      const all = readdirSync(backupDir).filter((f) => /^hub-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) rmSync(join(backupDir, old));
      this.log({ msg: "backup", file });
    }
    try {
      const r = await reconcile({ store, gh, events, hubLogin, log: this.log }, {});
      this.log({ msg: "reconcile", gone: r.gone, held: r.held });
    } catch (e) {
      this.log({ level: "error", msg: "reconcile failed", error: (e as Error).message });
    }
    store.meta.set("lastReconcile", clock.now().toISOString());
  }

  /** Sleeps an interval, ticks, repeats (maxTicks for tests). */
  async runLoop(maxTicks = Infinity) {
    for (let i = 0; i < maxTicks && !this.stopped; i++) {
      this.nextAt = new Date(this.d.clock.now().getTime() + this.d.intervalMs).toISOString();
      await this.d.clock.sleep(this.d.intervalMs);
      if (this.stopped) break;
      await this.tick();
    }
  }
  start() { void this.runLoop(); }
  stop() { this.stopped = true; }
}
