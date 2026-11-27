import { expect, test } from "bun:test";
import { AuthError, HubError, ROUTES_USED, StaleError, UnreachableError, createApi, configAction } from "../../mod/lib/api.js";

function fakeFetch(respond) {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method ?? "GET", headers: opts.headers ?? {}, body: opts.body ? JSON.parse(opts.body) : undefined });
    const [status, body] = await respond(url, opts);
    return { status, ok: status >= 200 && status < 300, text: async () => (body === undefined ? "" : JSON.stringify(body)), json: async () => body };
  };
  return { fetch, calls };
}
const api = (respond) => { const f = fakeFetch(respond); return { a: createApi({ fetch: f.fetch, baseUrl: "http://127.0.0.1:7418/", token: "hgs_x" }), calls: f.calls }; };

test("the mod never calls POST /sync/run", () => expect(ROUTES_USED).not.toContain("POST /sync/run"));

test("requests carry the bearer token and JSON", async () => {
  const { a, calls } = api(() => [200, { me: { name: "tiago" } }]);
  expect(await a.meta()).toEqual({ me: { name: "tiago" } });
  expect(calls[0]).toMatchObject({ url: "http://127.0.0.1:7418/meta", method: "GET" });
  expect(calls[0].headers.authorization).toBe("Bearer hgs_x");
});

test("list puts filters in the query string and drops empty ones", async () => {
  const { a, calls } = api(() => [200, []]);
  await a.list({ assignee: "none", label: "bug fix", worker: "", q: undefined });
  expect(calls[0].url).toBe("http://127.0.0.1:7418/issues?assignee=none&label=bug%20fix");
});

test("a 409 with the current issue throws StaleError; one without it is a plain HubError", async () => {
  const current = { id: "12", version: 5 };
  const stale = await api(() => [409, { error: "stale version", current }]).a.get("12").catch((e) => e);
  expect(stale).toBeInstanceOf(StaleError);
  expect(stale.current).toEqual(current);
  const busy = await api(() => [409, { error: "issue is already claimed by mbp/claude-1" }]).a.start("12", "x").catch((e) => e);
  expect(busy).toBeInstanceOf(HubError);
  expect(busy).not.toBeInstanceOf(StaleError);
});

test("401 throws AuthError; 422 throws HubError with the body", async () => {
  expect(await api(() => [401, { error: "a valid hub token is required" }]).a.meta().catch((e) => e)).toBeInstanceOf(AuthError);
  const e = await api(() => [422, { error: "agent must match ^[a-z0-9._-]{1,40}$", field: "agent" }]).a.start("1", "Bad Name!").catch((e) => e);
  expect(e).toBeInstanceOf(HubError);
  expect(e.status).toBe(422);
  expect(e.body.field).toBe("agent");
  expect(e.message).toBe("agent must match ^[a-z0-9._-]{1,40}$");
});

test("a network failure throws UnreachableError", async () => {
  const { a } = api(() => { throw new Error("connection refused"); });
  expect(await a.meta().catch((e) => e)).toBeInstanceOf(UnreachableError);
});

test("every call uses the hub's real shapes", async () => {
  const { a, calls } = api(() => [200, {}]);
  await a.get("12");
  await a.start("12", "claude-1", "mbp", "t11");
  await a.stop("12");
  await a.sync();
  expect(calls.map((c) => `${c.method} ${c.url.replace("http://127.0.0.1:7418", "")}`)).toEqual([
    "GET /issues/12", "POST /issues/12/start", "POST /issues/12/stop", "GET /sync",
  ]);
  expect(calls[1].body).toEqual({ agent: "claude-1", host: "mbp", terminal: "t11" });
});

test("the removed write methods are gone", () => {
  const a = createApi({ fetch: async () => ({}), baseUrl: "http://x", token: "t" });
  for (const m of ["patch", "create", "comment", "editComment", "deleteComment", "link", "unlink"]) expect(a[m]).toBeUndefined();
  for (const r of ["PATCH /issues/:id", "POST /issues", "POST /issues/:id/comments", "PATCH /comments/:id", "DELETE /comments/:id", "POST /issues/:id/links", "DELETE /issues/:id/links"])
    expect(ROUTES_USED).not.toContain(r);
});

test("configAction: a new hub in config.json while live reconnects there (hgs login to another hub)", () => {
  const dev = { hubUrl: "http://127.0.0.1:7418", token: "a" }, real = { hubUrl: "http://127.0.0.1:7417", token: "b" };
  expect(configAction(dev, real, "live")).toBe("connect");
  expect(configAction(dev, real, "reconnecting")).toBe("connect");
  expect(configAction(dev, { ...dev, token: "c" }, "live")).toBe("connect");
  expect(configAction(dev, dev, "live")).toBe("none");
  expect(configAction(dev, dev, "refused")).toBe("connect");
  expect(configAction(dev, null, "live")).toBe("signOut");
  expect(configAction(null, null, "signedOut")).toBe("none");
  expect(configAction(null, real, "signedOut")).toBe("connect");
});

test("answer, clear and note post to the hub's Needs you and notes routes", async () => {
  const { a, calls } = api(() => [200, { id: "12" }]);
  await a.answer("12", "y", 4);
  await a.clear("12", 4, "drag");
  await a.note("12", "n");
  expect(calls.map((c) => [c.method, c.url.replace("http://127.0.0.1:7418", ""), c.body])).toEqual([
    ["POST", "/issues/12/answer", { text: "y", version: 4 }],
    ["POST", "/issues/12/clear", { version: 4, how: "drag" }],
    ["POST", "/issues/12/notes", { text: "n" }],
  ]);
  for (const r of ["POST /issues/:id/answer", "POST /issues/:id/clear", "POST /issues/:id/notes"]) expect(ROUTES_USED).toContain(r);
});

test("a 409 on answer is a StaleError with the issue as it is now", async () => {
  const current = { id: "12", version: 9, needsYou: null };
  const e = await api(() => [409, { error: "stale version", current }]).a.answer("12", "y", 4).catch((x) => x);
  expect(e).toBeInstanceOf(StaleError);
  expect(e.current).toEqual(current);
});
