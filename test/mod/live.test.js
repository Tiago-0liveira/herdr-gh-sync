import { expect, test } from "bun:test";
import { createLive, wsUrl } from "../../mod/lib/live.js";

// A scripted socket: each connect() takes the next script; a script is a list of messages to read,
// then "drop" (read rejects), { close: code } (read rejects with that close code) or "hang".
function fakeServer(scripts) {
  const written = [], sockets = [];
  const connect = async (url) => {
    const script = scripts.shift();
    if (script === undefined || script === "refuse") throw new Error("connection refused");
    let i = 0;
    const sock = {
      url, closed: false,
      write: async (d) => { written.push(JSON.parse(d)); },
      read: async () => {
        const m = script[i++];
        if (m === undefined || m === "hang") return new Promise(() => {});
        if (m === "drop") throw new Error("socket closed");
        if (m.close) { const e = new Error(`closed with code ${m.close}`); e.code = m.close; throw e; }
        return JSON.stringify(m);
      },
      close: async () => { sock.closed = true; },
    };
    sockets.push(sock);
    return sock;
  };
  return { connect, written, sockets };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle(n = 30) { for (let i = 0; i < n; i++) await tick(); }

function live(scripts, o = {}) {
  const srv = fakeServer(scripts);
  const events = [], states = [], snaps = [], sleeps = [];
  const l = createLive({
    connect: srv.connect, url: "ws://127.0.0.1:7418/events", token: "hgs_x", since: o.since,
    onEvent: (e) => events.push(e), onState: (s, info) => states.push(info?.retryIn != null ? `${s}:${info.retryIn}` : s),
    onSnapshotRequired: (seq) => snaps.push(seq), sleep: async (ms) => { sleeps.push(ms); if (sleeps.length > 12) await new Promise(() => {}); },
  });
  return { l, srv, events, states, snaps, sleeps };
}

test("wsUrl turns the hub URL into its /events socket", () => {
  expect(wsUrl("http://127.0.0.1:7418/")).toBe("ws://127.0.0.1:7418/events");
  expect(wsUrl("https://hub.example")).toBe("wss://hub.example/events");
});

test("first message is the token, then since", async () => {
  const { srv, l } = live([[{ type: "hello", seq: 9 }, "hang"]], { since: 7 });
  await settle();
  expect(srv.written[0]).toEqual({ token: "hgs_x", since: 7 });
  expect(Object.keys(srv.written[0])).toEqual(["token", "since"]);
  l.stop();
});

test("without since, hello asks for a snapshot at the hub's seq; events then flow", async () => {
  const { srv, l, snaps, events, states } = live([[{ type: "hello", seq: 9 }, { seq: 10, type: "cycle", data: {} }, "hang"]]);
  await settle();
  expect(srv.written[0]).toEqual({ token: "hgs_x" });
  expect(snaps).toEqual([9]);
  expect(events.map((e) => e.seq)).toEqual([10]);
  expect(states).toEqual(["connecting", "live"]);
  l.stop();
});

test("reconnect resends since = last seq and the backoff is 1,2,4,8,16,30,30", async () => {
  const { srv, l, sleeps, states } = live([
    [{ type: "hello", seq: 3 }, { seq: 4, type: "cycle", data: {} }, { seq: 5, type: "cycle", data: {} }, "drop"],
    "refuse", "refuse", "refuse", "refuse", "refuse", "refuse",
    [{ type: "hello", seq: 5 }, "hang"],
  ], { since: 3 });
  await settle(100);
  expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  expect(srv.written.at(-1)).toEqual({ token: "hgs_x", since: 5 });
  expect(states[0]).toBe("connecting");
  expect(states).toContain("reconnecting");
  expect(states).toContain("unreachable:2");
  expect(states.at(-1)).toBe("live");
  l.stop();
});

test("the backoff starts over after a good connection", async () => {
  const { l, sleeps } = live([[{ type: "hello", seq: 1 }, "drop"], "refuse", [{ type: "hello", seq: 1 }, "drop"], [{ type: "hello", seq: 1 }, "hang"]], { since: 1 });
  await settle(60);
  expect(sleeps).toEqual([1000, 2000, 1000]);
  l.stop();
});

test("4401 → refused, no retry", async () => {
  const { l, states, sleeps, srv } = live([[{ close: 4401 }], [{ type: "hello", seq: 1 }]], { since: 0 });
  await settle();
  expect(states).toEqual(["connecting", "refused"]);
  expect(sleeps).toEqual([]);
  expect(srv.sockets).toHaveLength(1);
  await l.done;
});

test("a 4401 seen only in the error text is refused too", async () => {
  const srv = fakeServer([]);
  const states = [];
  const l = createLive({
    connect: async () => ({ write: async () => {}, read: async () => { throw new Error("WebSocket closed: 4401 invalid token"); }, close: async () => {} }),
    url: "ws://x/events", token: "t", onEvent: () => {}, onState: (s) => states.push(s), onSnapshotRequired: () => {}, sleep: async () => {},
  });
  await l.done;
  expect(states).toEqual(["connecting", "refused"]);
  expect(srv.sockets).toHaveLength(0);
});

test("snapshot.required calls onSnapshotRequired with the hub's seq, and later events continue from it", async () => {
  const { l, snaps, events } = live([[{ type: "hello", seq: 40 }, { type: "snapshot.required" }, { seq: 41, type: "cycle", data: {} }, "hang"]], { since: 900 });
  await settle();
  expect(snaps).toEqual([40]);
  expect(events.map((e) => e.seq)).toEqual([41]);
  l.stop();
});

test("stop closes the socket and ends the loop", async () => {
  const { l, srv } = live([[{ type: "hello", seq: 1 }, "hang"]], { since: 1 });
  await settle();
  l.stop();
  expect(srv.sockets[0].closed).toBe(true);
});

test("the hub's own snapshot.required (after an import or a Project switch) carries its seq: the reload starts there", async () => {
  const { l, snaps } = live([[{ type: "hello", seq: 40 }, { type: "snapshot.required", seq: 57, data: { reason: "import" } }, "hang"]], { since: 40 });
  await new Promise((r) => setTimeout(r, 20));
  expect(snaps).toContain(57);
  l.stop();
});
