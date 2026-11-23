import { test, expect, afterEach } from "bun:test";
import { makeHub } from "./helpers.ts";
import { startServer } from "../../src/hub/server.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import { EventHub } from "../../src/hub/events.ts";

const servers: { stop(): Promise<void> }[] = [];
afterEach(async () => { while (servers.length) await servers.pop()!.stop(); });

function serve(opts: { authTimeoutMs?: number } = {}) {
  const h = makeHub();
  const s = startServer({ store: h.store, auth: h.auth, events: h.events, sync: h.sync, options: new StoreOptions(h.store), port: 0, ...opts });
  servers.push(s);
  return { h, s };
}

/** Opens a WebSocket and collects every message; resolves helpers to wait for messages or close. */
function client(url: string) {
  const ws = new WebSocket(url.replace(/^http/, "ws") + "/events");
  const msgs: any[] = [];
  let closed: { code: number } | null = null;
  const waiters: (() => void)[] = [];
  const poke = () => waiters.splice(0).forEach((w) => w());
  ws.onmessage = (e) => { msgs.push(JSON.parse(String(e.data))); poke(); };
  ws.onclose = (e) => { closed = { code: e.code }; poke(); };
  const until = (pred: () => boolean, ms = 2000) => new Promise<void>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout; got ${JSON.stringify(msgs)}`)), ms);
    const check = () => { if (pred()) { clearTimeout(t); res(); } else waiters.push(check); };
    check();
  });
  const open = new Promise<void>((res) => (ws.onopen = () => res()));
  return { ws, msgs, open, until, closed: () => closed };
}

const api = async (url: string, method: string, path: string, token: string, body?: unknown) =>
  (await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json() as any;

test("a PATCH in one client reaches a second connected client within 2 s", async () => {
  const { h, s } = serve();
  const c = client(s.url);
  await c.open;
  c.ws.send(JSON.stringify({ token: h.tokens.read }));
  await c.until(() => c.msgs.some((m) => m.type === "hello"));
  const t0 = Date.now();
  await api(s.url, "PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { Status: "Done" } });
  await c.until(() => c.msgs.some((m) => m.type === "issue.updated"), 2000);
  expect(Date.now() - t0).toBeLessThan(2000);
  const ev = c.msgs.find((m) => m.type === "issue.updated");
  expect(ev.data.issue.fields.Status).toBe("Done");
  expect(ev.data.by).toBe("alex");
  c.ws.close();
});

test("hgs start shows the worker on a connected client", async () => {
  const { h, s } = serve();
  const c = client(s.url);
  await c.open;
  c.ws.send(JSON.stringify({ token: h.tokens.read }));
  await c.until(() => c.msgs.some((m) => m.type === "hello"));
  await api(s.url, "POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  await c.until(() => c.msgs.some((m) => m.type === "issue.updated" && m.data.issue.fields.Worker === "mbp/claude-1"));
  c.ws.close();
});

test("WebSocket without a first-message token is closed with 4401", async () => {
  const { s } = serve({ authTimeoutMs: 100 });
  const c = client(s.url);
  await c.open;
  await c.until(() => c.closed() !== null);
  expect(c.closed()!.code).toBe(4401);
});

test("WebSocket with a bad token is closed with 4401", async () => {
  const { s } = serve();
  const c = client(s.url);
  await c.open;
  c.ws.send(JSON.stringify({ token: "hgs_bad" }));
  await c.until(() => c.closed() !== null);
  expect(c.closed()!.code).toBe(4401);
});

test("reconnect with since=<seq> replays exactly the missed events", async () => {
  const { h, s } = serve();
  const a = client(s.url);
  await a.open;
  a.ws.send(JSON.stringify({ token: h.tokens.read }));
  await a.until(() => a.msgs.some((m) => m.type === "hello"));
  await api(s.url, "PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { title: "one" } });
  await a.until(() => a.msgs.some((m) => m.type === "issue.updated"));
  const lastSeen = a.msgs.filter((m) => m.seq).at(-1).seq;
  a.ws.close();
  await api(s.url, "PATCH", "/issues/12", h.tokens.write, { version: 2, fields: { title: "two" } });
  await api(s.url, "PATCH", "/issues/13", h.tokens.write, { version: 1, fields: { title: "three" } });
  const b = client(s.url);
  await b.open;
  b.ws.send(JSON.stringify({ token: h.tokens.read, since: lastSeen }));
  await b.until(() => b.msgs.filter((m) => m.type === "issue.updated").length === 2);
  expect(b.msgs[0].type).toBe("hello");
  expect(b.msgs[0].seq).toBe(lastSeen + 2);
  expect(b.msgs.slice(1).map((m) => [m.seq, m.data.issue.fields.title])).toEqual([[lastSeen + 1, "two"], [lastSeen + 2, "three"]]);
  b.ws.close();
});

test("since older than the buffer → snapshot.required", async () => {
  const h = makeHub();
  const events = new EventHub(2);
  const s = startServer({ store: h.store, auth: h.auth, events, sync: h.sync, options: new StoreOptions(h.store), port: 0 });
  servers.push(s);
  for (let i = 0; i < 5; i++) events.publish("cycle", i);
  const c = client(s.url);
  await c.open;
  c.ws.send(JSON.stringify({ token: h.tokens.read, since: 1 }));
  await c.until(() => c.msgs.length >= 2);
  expect(c.msgs.map((m) => m.type)).toEqual(["hello", "snapshot.required"]);
  c.ws.close();
});

test("server binds 127.0.0.1 only", async () => {
  const { s } = serve();
  expect(new URL(s.url).hostname).toBe("127.0.0.1");
  expect(s.hostname).toBe("127.0.0.1");
});

test("HTTP API is served too", async () => {
  const { h, s } = serve();
  expect((await api(s.url, "GET", "/issues", h.tokens.read)).length).toBe(3);
});
