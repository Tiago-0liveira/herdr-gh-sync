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

test("patch sends the version and a 409 throws StaleError with the current issue", async () => {
  const current = { id: "12", version: 5 };
  const { a, calls } = api(() => [409, { error: "stale version", current }]);
  const err = await a.patch("12", { title: "New" }, 4).catch((e) => e);
  expect(calls[0]).toMatchObject({ url: "http://127.0.0.1:7418/issues/12", method: "PATCH", body: { version: 4, fields: { title: "New" } } });
  expect(err).toBeInstanceOf(StaleError);
  expect(err.current).toEqual(current);
});

test("a 409 without a current issue is a plain HubError", async () => {
  const { a } = api(() => [409, { error: "cycle running" }]);
  const err = await a.patch("12", {}, 1).catch((e) => e);
  expect(err).toBeInstanceOf(HubError);
  expect(err).not.toBeInstanceOf(StaleError);
});

test("401 throws AuthError; 422 throws HubError with the body", async () => {
  expect(await api(() => [401, { error: "a valid hub token is required" }]).a.meta().catch((e) => e)).toBeInstanceOf(AuthError);
  const e = await api(() => [422, { error: "Priority: P9 not allowed", field: "Priority", allowed: ["P0"] }]).a.patch("1", { Priority: "P9" }, 1).catch((e) => e);
  expect(e).toBeInstanceOf(HubError);
  expect(e.status).toBe(422);
  expect(e.body.allowed).toEqual(["P0"]);
  expect(e.message).toBe("Priority: P9 not allowed");
});

test("a network failure throws UnreachableError", async () => {
  const { a } = api(() => { throw new Error("connection refused"); });
  expect(await a.meta().catch((e) => e)).toBeInstanceOf(UnreachableError);
});

test("every call uses the hub's real shapes", async () => {
  const { a, calls } = api(() => [200, {}]);
  await a.get("L-3");
  await a.create({ title: "T", Status: "Ready" });
  await a.comment("12", "hello");
  await a.editComment(9, "edited");
  await a.deleteComment(9);
  await a.link("12", "blocked_by", "13");
  await a.unlink("12", "blocked_by", "13");
  await a.start("12", "claude-1", "mbp", "t11");
  await a.stop("12");
  await a.sync();
  expect(calls.map((c) => `${c.method} ${c.url.replace("http://127.0.0.1:7418", "")}`)).toEqual([
    "GET /issues/L-3", "POST /issues", "POST /issues/12/comments", "PATCH /comments/9", "DELETE /comments/9",
    "POST /issues/12/links", "DELETE /issues/12/links", "POST /issues/12/start", "POST /issues/12/stop", "GET /sync",
  ]);
  expect(calls[1].body).toEqual({ fields: { title: "T", Status: "Ready" } });
  expect(calls[2].body).toEqual({ body: "hello" });
  expect(calls[5].body).toEqual({ kind: "blocked_by", target: "13" });
  expect(calls[7].body).toEqual({ agent: "claude-1", host: "mbp", terminal: "t11" });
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
