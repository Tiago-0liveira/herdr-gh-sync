// The hub's REST API as the pane uses it. `fetch` is injected (Herdr's in the mod, a fake in tests).
// Shapes follow src/hub/api.ts; test/mod/contract.test.js checks ROUTES_USED against the hub.

export const ROUTES_USED = [
  "GET /meta", "GET /issues", "GET /issues/:id", "POST /issues/:id/start", "POST /issues/:id/stop",
  "POST /issues/:id/answer", "POST /issues/:id/clear", "POST /issues/:id/notes",
  "GET /sync", "GET /events", "GET /labels", "GET /users", "GET /workers", "POST /activity",
];

export class HubError extends Error {
  constructor(status, body) { super(body?.error ?? `hub answered ${status}`); this.status = status; this.body = body ?? {}; }
}
/** 409 with the issue as it is now. */
export class StaleError extends HubError {
  constructor(body) { super(409, body); this.current = body.current; }
}
export class AuthError extends HubError {}
export class UnreachableError extends Error {
  constructor(cause) { super(`can't reach the hub: ${cause?.message ?? cause}`); this.cause = cause; }
}

const enc = encodeURIComponent;

/** GET /issues' query: keys in order, label repeated (AND), State left out (it filters in the pane). */
export function toQuery(f = {}) {
  const parts = [];
  for (const k of Object.keys(f).sort()) {
    if (k === "state") continue;
    for (const v of Array.isArray(f[k]) ? f[k] : [f[k]]) if (v != null && v !== "") parts.push(`${k}=${enc(v)}`);
  }
  return parts.join("&");
}

export function createApi({ fetch, baseUrl, token }) {
  const base = baseUrl.replace(/\/+$/, "");
  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new UnreachableError(e);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
    if (res.status === 401) throw new AuthError(401, data);
    if (res.status === 409 && data?.current) throw new StaleError(data);
    if (!res.ok) throw new HubError(res.status, data);
    return data;
  }
  const query = (f = {}) => { const q = toQuery(f); return q ? `?${q}` : ""; };
  return {
    meta: () => call("GET", "/meta"),
    list: (filters) => call("GET", `/issues${query(filters)}`),
    get: (id) => call("GET", `/issues/${enc(id)}`),
    start: (id, agent, host = null, terminal = null) => call("POST", `/issues/${enc(id)}/start`, { agent, host, terminal }),
    stop: (id) => call("POST", `/issues/${enc(id)}/stop`),
    /** The reply typed into the asker's terminal, saved as its answer; it clears the flag. 409 → StaleError. */
    answer: (id, text, version) => call("POST", `/issues/${enc(id)}/answer`, { text, version }),
    /** Done (how "done") or dragged out of Needs you ("drag"). 409 → StaleError. */
    clear: (id, version, how) => call("POST", `/issues/${enc(id)}/clear`, { version, how }),
    /** A local note: it stays in the hub, never posted to GitHub. */
    note: (id, text) => call("POST", `/issues/${enc(id)}/notes`, { text }),
    /** A status read: it never counts as activity, so it wakes no hub. */
    sync: () => call("GET", "/sync"),
    /** The pane's "still here" (spec 2026-11-30 §2): the only pane request that keeps a hub awake. → { state } */
    activity: () => call("POST", "/activity"),
    labels: () => call("GET", "/labels"),
    users: () => call("GET", "/users"),
    workers: () => call("GET", "/workers"),
  };
}

/** ~/.config/herdr-gh-sync/config.json → { hubUrl, token }, or null when signed out. */
export function parseConfig(text) {
  if (!text) return null;
  try {
    const c = JSON.parse(text);
    return typeof c.hubUrl === "string" && c.hubUrl && typeof c.token === "string" && c.token ? { hubUrl: c.hubUrl, token: c.token } : null;
  } catch { return null; }
}

/** What to do with config.json as read now: "connect" (new or changed hub/token, or retry after a refusal),
 *  "signOut" (the file is gone), or "none". Checked on every poll, so `hgs login` to another hub is followed. */
export function configAction(current, next, connection) {
  if (!next) return current || connection !== "signedOut" ? "signOut" : "none";
  if (current && next.hubUrl === current.hubUrl && next.token === current.token && connection !== "refused") return "none";
  return "connect";
}

/** Wraps a WebSocket so its first message (the hello) says who is asking: { token, since?, client }. A hub counts
 *  Herdr as open while a "pane" socket is connected (spec 2026-11-30 §2). */
export function helloAs(sock, client) {
  let first = true;
  return {
    write(text) {
      if (!first) return sock.write(text);
      first = false;
      let msg;
      try { msg = JSON.parse(text); } catch { return sock.write(text); }
      return sock.write(JSON.stringify({ ...msg, client }));
    },
    read: () => sock.read(),
    close: () => sock.close(),
  };
}

/** Does anything answer on the hub's port? Any HTTP status counts (a 401 is a running hub); GET /sync is a status read. */
export async function answers(fetch, hubUrl, { sleep = null, timeoutMs = 2000 } = {}) {
  const probe = fetch(`${hubUrl.replace(/\/+$/, "")}/sync`, { method: "GET" }).then(() => true, () => false);
  if (!sleep) return probe;
  return Promise.race([probe, sleep(timeoutMs).then(() => false)]); // a hung port counts as not answering
}

/** An `hgs … --json` run (Herdr's exec result) → { ok: true, data } or { ok: false, error }. */
export function hgsJson(r) {
  if (r.code !== 0) {
    // `hub start|restart` exit 1 with { started: false, error } on stdout: its error is the message.
    let data = null;
    try { data = JSON.parse(r.stdout); } catch { /* plain text */ }
    if (data && typeof data.error === "string") return { ok: false, error: data.error, data };
    return { ok: false, error: (r.stderr || r.stdout || `hgs exited ${r.code}`).trim() };
  }
  try { return { ok: true, data: JSON.parse(r.stdout) }; } catch { return { ok: false, error: "hgs printed something that isn't JSON" }; }
}

/** The hgs commands the pane runs (spec 2026-11-30 §4), always with --json. */
export const hgsArgs = {
  start: (repo) => ["hub", "start", repo, "--json"],
  /** Stop then start: a new token (after gh auth), or a hub running pre-v4 code. */
  restart: (repo) => ["hub", "restart", repo, "--json"],
  chooseReposShown: () => ["config", "set", "chooseReposShown", "true", "--json"],
  stop: (repo) => ["hub", "stop", repo, "--json"],
  scan: (folders) => ["repos", "scan", ...folders, "--json"],
  /** answer: "on" | "off" | "never"; project (on only): a Project id or "none". */
  answer: (repo, answer, { project = null, repoId = null } = {}) => ["repo", answer, repo, ...(answer === "on" && project ? ["--project", project] : []),
    ...(answer === "on" && repoId ? ["--repo-id", repoId] : []), "--json"],
  project: (repo, id) => ["repo", "project", repo, id, "--json"],
  sleepAfter: (min) => ["config", "set", "sleepAfterMin", String(min), "--json"],
};
