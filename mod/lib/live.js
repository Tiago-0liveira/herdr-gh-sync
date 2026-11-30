// The hub's live event stream: token first, since=<seq> replay, reconnect with backoff.
// `connect` is WebSocket.connect from Herdr's "websocket" module (a fake in tests); `sleep` is cx.sleep.

export const BACKOFF_S = [1, 2, 4, 8, 16, 30];
export const CLOSE_UNAUTHORIZED = 4401;

export function wsUrl(hubUrl) {
  return hubUrl.replace(/\/+$/, "").replace(/^http/, "ws") + "/events";
}

const refused = (e) => e?.code === CLOSE_UNAUTHORIZED || /\b4401\b/.test(String(e?.message ?? e ?? ""));

/**
 * Runs until stop() or a refused token. States: connecting, live, reconnecting (the socket dropped),
 * unreachable (a connect failed; info { retryIn } in seconds), refused (close 4401, no retry).
 * Without `since`, and on snapshot.required, it calls onSnapshotRequired(hubSeq) and continues from there.
 */
export function createLive({ connect, url, token, since, onEvent, onState, onSnapshotRequired, sleep }) {
  let stopped = false, sock = null, last = since ?? null, attempt = 0;
  const backoff = () => BACKOFF_S[Math.min(attempt, BACKOFF_S.length - 1)];

  async function session() {
    let s;
    try { s = await connect(url); } catch (e) { return { failed: "connect", e }; }
    sock = s;
    if (stopped) { s.close(); return { failed: "stopped" }; }
    try {
      await s.write(JSON.stringify(last == null ? { token } : { token, since: last }));
      let hubSeq = 0;
      for (;;) {
        const raw = await s.read();
        if (stopped) return { failed: "stopped" };
        const msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
        if (msg.type === "hello") {
          hubSeq = msg.seq; attempt = 0;
          onState("live");
          if (last == null) { last = hubSeq; onSnapshotRequired(hubSeq); }
        } else if (msg.type === "snapshot.required") {
          // The hub's own (after a first import or a Project switch) carries its seq; a replay gap uses hello's.
          const at = typeof msg.seq === "number" ? msg.seq : hubSeq;
          last = at; onSnapshotRequired(at);
        } else {
          if (typeof msg.seq === "number") last = msg.seq;
          onEvent(msg);
        }
      }
    } catch (e) {
      return { failed: "read", e };
    }
  }

  const done = (async () => {
    onState("connecting");
    while (!stopped) {
      const r = await session();
      sock = null;
      if (stopped || r.failed === "stopped") return;
      if (refused(r.e)) { onState("refused"); return; }
      onState(r.failed === "connect" ? "unreachable" : "reconnecting", r.failed === "connect" ? { retryIn: backoff() } : undefined);
      const wait = backoff();
      attempt++;
      await sleep(wait * 1000);
    }
  })();

  return {
    done,
    stop() { stopped = true; const s = sock; sock = null; if (s) s.close(); },
  };
}
