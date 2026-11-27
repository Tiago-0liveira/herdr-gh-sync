import { test, expect } from "bun:test";
import { makeHub } from "./helpers.ts";
import { ROUTES } from "../../src/hub/api.ts";
import type { HubEvent } from "../../src/shared/types.ts";

test("request without a token → 401", async () => {
  const h = makeHub();
  expect((await h.call("GET", "/issues", null)).status).toBe(401);
  expect((await h.call("GET", "/issues", "hgs_nope")).status).toBe(401);
});
test("revoked token → 401", async () => {
  const h = makeHub();
  h.auth.revoke("alex");
  expect((await h.call("GET", "/issues", h.tokens.write)).status).toBe(401);
});
test("read token cannot POST start → 403", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues/12/start", h.tokens.read, { agent: "claude-1" })).status).toBe(403);
  expect((await h.call("GET", "/issues/12", h.tokens.read)).status).toBe(200);
});
test("write token cannot POST /sync/run → 403", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/sync/run", h.tokens.write, {})).status).toBe(403);
});
test("sync run takes no flags", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/sync/run", h.tokens.admin, { force: true })).status).toBe(200);
  expect(h.ran).toEqual([undefined]);
});
test("removed routes", async () => {
  const h = makeHub();
  const t = h.tokens.admin;
  expect((await h.call("POST", "/issues", t, { fields: { title: "x" } })).status).toBe(405);
  expect((await h.call("PATCH", "/issues/12", t, { version: 1, fields: { title: "x" } })).status).toBe(405);
  expect((await h.call("POST", "/issues/12/comments", t, { body: "hi" })).status).toBe(404);
  expect((await h.call("PATCH", "/comments/1", t, { body: "x" })).status).toBe(404);
  expect((await h.call("DELETE", "/comments/1", t)).status).toBe(404);
  expect((await h.call("POST", "/issues/12/links", t, { kind: "blocked_by", target: "13" })).status).toBe(404);
  expect((await h.call("DELETE", "/issues/12/links", t, { kind: "blocked_by", target: "13" })).status).toBe(404);
  for (const r of ["POST /issues", "PATCH /issues/:id", "POST /issues/:id/comments", "PATCH /comments/:id", "DELETE /comments/:id", "POST /issues/:id/links", "DELETE /issues/:id/links"])
    expect(ROUTES).not.toContain(r);
});
test("GET /issues?status=Ready&label=bug filters from the store", async () => {
  const h = makeHub();
  const r = await h.call("GET", "/issues?status=Ready&label=bug", h.tokens.read);
  expect(r.body.map((i: any) => i.id)).toEqual(["12"]);
  expect((await h.call("GET", "/issues", h.tokens.read)).body).toHaveLength(3);
});
test("GET /issues/:id of an unknown issue → 404", async () => {
  const h = makeHub();
  expect((await h.call("GET", "/issues/999", h.tokens.read)).status).toBe(404);
});
test("start keeps Status", async () => {
  const h = makeHub();
  const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  expect(r.status).toBe(200);
  expect(r.body.claim.worker).toBe("mbp/claude-1");
  expect(r.body.fields.Status).toBe("Ready");
  expect(h.store.history("12").filter((x) => x.field === "Status" || x.field === "Worker")).toEqual([]);
});
test("start refuses a bad agent name → 422", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "Bad Name!" })).status).toBe(422);
});
test("stop keeps Status", async () => {
  const h = makeHub();
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  const r = await h.call("POST", "/issues/12/stop", h.tokens.mbp, {});
  expect(r.status).toBe(200);
  expect(r.body.claim).toBeNull();
  expect(r.body.fields.Status).toBe("Ready");
});
test("start records claim owner, since, host and terminal; a token issued with owner tiago gives owner tiago", async () => {
  const h = makeHub();
  const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1", host: "mbp.local", terminal: "t11" });
  expect(r.body.claim).toEqual({ worker: "mbp/claude-1", owner: "tiago", since: "2026-11-19T10:00:00.000Z", host: "mbp.local", terminal: "t11" });
});
test("GET /meta returns Status options in board order with their GitHub colors, and me", async () => {
  const h = makeHub();
  const r = await h.call("GET", "/meta", h.tokens.mbp);
  expect(r.status).toBe(200);
  expect(r.body.me).toEqual({ name: "mbp", role: "write", owner: "tiago", needsYou: [] });
  expect(r.body.repo).toBe("Tiago-0liveira/herdr-gh-sync-sandbox");
  expect(r.body.project).toEqual({ title: "herdr-gh-sync sandbox", number: 5, url: "https://github.com/users/Tiago-0liveira/projects/5" });
  const status = r.body.fields.find((f: any) => f.name === "Status");
  expect(status.options).toEqual([{ name: "Backlog", color: "GREEN" }, { name: "Ready", color: "BLUE" }, { name: "In progress", color: "YELLOW" }, { name: "In review", color: "PURPLE" }, { name: "Done", color: "ORANGE" }]);
  expect(r.body.assignable).toEqual(["Tiago-0liveira"]);
  expect(r.body.labels).toEqual(["bug", "chore", "enhancement"]);
  expect(r.body).not.toHaveProperty("milestones");
  expect(r.body.steps.map((s: any) => s.id)).toContain("verify");
});
test("GET /sync shape", async () => {
  const h = makeHub();
  const r = await h.call("GET", "/sync", h.tokens.read);
  expect(r.status).toBe(200);
  for (const k of ["lastCycle", "budget", "paused", "nextCycleAt", "repo", "project"]) expect(r.body).toHaveProperty(k);
  expect(r.body).not.toHaveProperty("queueLength");
  expect(r.body).not.toHaveProperty("errors");
});
test("every claim write publishes one event whose data is { issue, by }", async () => {
  const h = makeHub();
  const got: HubEvent[] = [];
  h.events.subscribe((e) => got.push(e));
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "verify" });
  await h.call("POST", "/issues/12/stop", h.tokens.mbp, {});
  expect(got.map((e) => e.type)).toEqual(["issue.updated", "issue.updated", "issue.updated"]);
  expect((got[0]!.data as any).by).toBe("mbp");
  expect((got[0]!.data as any).issue.claim.worker).toBe("mbp/claude-1");
});
test("admin can add and revoke users; the new token works", async () => {
  const h = makeHub();
  const r = await h.call("POST", "/users", h.tokens.admin, { name: "linux-box", role: "write", owner: "Tiago-0liveira" });
  expect(r.status).toBe(201);
  expect((await h.call("GET", "/meta", r.body.token)).body.me).toEqual({ name: "linux-box", role: "write", owner: "Tiago-0liveira", needsYou: [] });
  expect((await h.call("POST", "/users", h.tokens.write, { name: "x", role: "read" })).status).toBe(403);
  expect((await h.call("DELETE", "/users/linux-box", h.tokens.admin)).status).toBe(200);
  expect((await h.call("GET", "/meta", r.body.token)).status).toBe(401);
});
test("ROUTES lists every route as METHOD /path and unknown routes → 404", async () => {
  const h = makeHub();
  expect(ROUTES).toContain("POST /issues/:id/start");
  expect(ROUTES).toContain("GET /meta");
  expect(ROUTES).toContain("GET /events");
  expect((await h.call("GET", "/nope", h.tokens.read)).status).toBe(404);
});

test("a person's hub name, or a machine token's owner, must be a GitHub login with access to the repo", async () => {
  const h = makeHub();
  const add = (body: object) => h.call("POST", "/users", h.tokens.admin, body);
  expect((await add({ name: "alex", role: "write" })).status).toBe(422);
  expect((await add({ name: "linux-box", role: "write", owner: "alex" })).status).toBe(422);
  expect((await add({ name: "Tiago-0liveira", role: "write" })).status).toBe(201);
  expect((await add({ name: "mbp", role: "write", owner: "Tiago-0liveira" })).status).toBe(201);
});

test("GET /labels returns the repo's labels with color and description, sorted by name", async () => {
  const h = makeHub();
  const r = await h.call("GET", "/labels", h.tokens.read);
  expect(r.status).toBe(200);
  expect(r.body).toEqual([
    { name: "bug", color: "d73a4a", description: "Something isn't working" },
    { name: "chore", color: "ededed", description: null },
    { name: "enhancement", color: "a2eeef", description: "New feature or request" },
  ]);
});
test("GET /issues/:id carries the timeline oldest first; the list does not", async () => {
  const h = makeHub();
  h.store.applyPull("12", { Status: "Done" });
  const r = await h.call("GET", "/issues/12", h.tokens.read);
  expect(r.body.timeline).toEqual([{ at: "2026-11-19T10:00:00.000Z", by: null, source: "github", field: "Status", from: "Ready", to: "Done" }]);
  const list = await h.call("GET", "/issues", h.tokens.read);
  expect(list.body[0].timeline).toBeUndefined();
});
test("GET /meta carries labelColors: label name → GitHub color", async () => {
  const h = makeHub();
  const r = await h.call("GET", "/meta", h.tokens.read);
  expect(r.body.labelColors).toEqual({ bug: "d73a4a", chore: "ededed", enhancement: "a2eeef" });
});
test("GET /users lists assignable users with the hub user named after their login", async () => {
  const h = makeHub();
  h.auth.issue("Tiago-0liveira", "admin");
  const r = await h.call("GET", "/users", h.tokens.read);
  expect(r.status).toBe(200);
  expect(r.body).toEqual([{ login: "Tiago-0liveira", hubUser: "Tiago-0liveira" }]);
});
test("GET /users gives hubUser null for a login without a hub user", async () => {
  const h = makeHub();
  expect((await h.call("GET", "/users", h.tokens.read)).body).toEqual([{ login: "Tiago-0liveira", hubUser: null }]);
});
test("GET /workers lists a claim made by start", async () => {
  const h = makeHub();
  expect((await h.call("GET", "/workers", h.tokens.read)).body).toEqual([]);
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  const r = await h.call("GET", "/workers", h.tokens.read);
  expect(r.body).toEqual([{ worker: "mbp/claude-1", issue: "12", since: "2026-11-19T10:00:00.000Z", owner: "tiago" }]);
});
test("ROUTES has the v2 read endpoints", () => {
  for (const r of ["GET /labels", "GET /users", "GET /workers"]) expect(ROUTES).toContain(r);
});

test("GET /issues takes a repeated label (AND), label=none, assignee=none and worker=any", async () => {
  const h = makeHub();
  h.store.applyPull("13", { labels: ["chore", "bug"] });
  const q = async (s: string) => (await h.call("GET", `/issues?${s}`, h.tokens.read)).body.map((i: any) => i.id);
  expect(await q("label=bug&label=chore")).toEqual(["13"]);
  expect(await q("label=none")).toEqual(["7"]);
  expect(await q("assignee=none")).toEqual(["7", "12", "13"]);
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  expect(await q("worker=any")).toEqual(["12"]);
});
test("GET /meta carries me.needsYou, empty until the Needs you flag exists", async () => {
  const h = makeHub();
  const r = await h.call("GET", "/meta", h.tokens.admin);
  expect(r.body.me).toMatchObject({ name: "tiago", needsYou: [] });
});
