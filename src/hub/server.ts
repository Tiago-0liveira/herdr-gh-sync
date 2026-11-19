import type { ServerWebSocket } from "bun";
import { createApi, type ApiDeps } from "./api.ts";
import type { HubEvent } from "../shared/types.ts";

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
