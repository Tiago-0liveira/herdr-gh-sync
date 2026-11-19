// The hub's REST API as the pane uses it. `fetch` is injected (Herdr's in the mod, a fake in tests).
// Shapes follow src/hub/api.ts; test/mod/contract.test.js checks ROUTES_USED against the hub.

export const ROUTES_USED = [
  "GET /meta", "GET /issues", "GET /issues/:id", "PATCH /issues/:id", "POST /issues",
  "POST /issues/:id/comments", "PATCH /comments/:id", "DELETE /comments/:id",
  "POST /issues/:id/links", "DELETE /issues/:id/links", "POST /issues/:id/start", "POST /issues/:id/stop",
  "GET /sync", "GET /events", "GET /labels", "GET /users", "GET /workers",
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
    patch: (id, fields, version) => call("PATCH", `/issues/${enc(id)}`, { version, fields }),
    create: (fields) => call("POST", "/issues", { fields }),
    comment: (id, body) => call("POST", `/issues/${enc(id)}/comments`, { body }),
    editComment: (cid, body) => call("PATCH", `/comments/${enc(cid)}`, { body }),
    deleteComment: (cid) => call("DELETE", `/comments/${enc(cid)}`),
    link: (id, kind, target) => call("POST", `/issues/${enc(id)}/links`, { kind, target }),
    unlink: (id, kind, target) => call("DELETE", `/issues/${enc(id)}/links`, { kind, target }),
    start: (id, agent, host = null, terminal = null) => call("POST", `/issues/${enc(id)}/start`, { agent, host, terminal }),
    stop: (id) => call("POST", `/issues/${enc(id)}/stop`),
    sync: () => call("GET", "/sync"),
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
