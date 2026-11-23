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
test("read token cannot PATCH → 403", async () => {
  const h = makeHub();
  expect((await h.call("PATCH", "/issues/12", h.tokens.read, { version: 1, fields: { title: "x" } })).status).toBe(403);
  expect((await h.call("GET", "/issues/12", h.tokens.read)).status).toBe(200);
});
test("write token cannot POST /sync/run → 403", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/sync/run", h.tokens.write, {})).status).toBe(403);
  expect((await h.call("POST", "/sync/run", h.tokens.admin, { dryRun: true })).status).toBe(200);
  expect(h.ran).toEqual([{ force: false, dryRun: true }]);
});
test("PATCH with stale version → 409 with the current issue", async () => {
  const h = makeHub();
  const ok = await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { title: "x" } });
  expect(ok.status).toBe(200);
  expect(ok.body.version).toBe(2);
  const r = await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { title: "y" } });
  expect(r.status).toBe(409);
  expect(r.body.current.version).toBe(2);
  expect(r.body.current.fields.title).toBe("x");
});
test("PATCH Status to a value not in the board's options → 422 listing allowed values", async () => {
  const h = makeHub();
  const r = await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { Status: "Doing" } });
  expect(r.status).toBe(422);
  expect(r.body.allowed).toEqual(["Backlog", "Ready", "In progress", "In review", "Done"]);
  expect(h.store.pendingChanges()).toEqual([]);
});
test("PATCH assignees to a user who is not assignable → 422", async () => {
  const h = makeHub();
  expect((await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { assignees: ["someone-else"] } })).status).toBe(422);
  expect((await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { assignees: ["Tiago-0liveira"] } })).status).toBe(200);
});
test("PATCH of an unknown field or of Created by → 422", async () => {
  const h = makeHub();
  expect((await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { colour: "red" } })).status).toBe(422);
  expect((await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { "Created by": "x" } })).status).toBe(422);
});
test("title over 256 chars or body over 65536 chars → 422 and nothing queued", async () => {
  const h = makeHub();
  expect((await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { title: "t".repeat(257) } })).status).toBe(422);
  expect((await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { body: "b".repeat(65537) } })).status).toBe(422);
  expect((await h.call("POST", "/issues", h.tokens.write, { fields: { title: "t".repeat(257) } })).status).toBe(422);
  expect((await h.call("POST", "/issues/12/comments", h.tokens.write, { body: "b".repeat(65537) })).status).toBe(422);
  expect(h.store.pendingChanges()).toEqual([]);
  expect((await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { title: "t".repeat(256) } })).status).toBe(200);
});
test("POST /issues returns id L-1 and sync state pending", async () => {
  const h = makeHub();
  const r = await h.call("POST", "/issues", h.tokens.write, { fields: { title: "New one", Status: "Ready" } });
  expect(r.status).toBe(201);
  expect(r.body.id).toBe("L-1");
  expect(r.body.sync.state).toBe("pending");
  expect(r.body.fields["Created by"]).toBe("alex");
});
test("POST /issues without a title → 422", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues", h.tokens.write, { fields: {} })).status).toBe(422);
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
test("POST /issues/12/start with a machine token named mbp and agent claude-1 sets Worker mbp/claude-1 and Status In progress", async () => {
  const h = makeHub();
  const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  expect(r.status).toBe(200);
  expect(r.body.fields.Worker).toBe("mbp/claude-1");
  expect(r.body.fields.Status).toBe("In progress");
  expect(h.store.pendingChanges().map((c) => c.field).sort()).toEqual(["Status", "Worker"]);
});
test("start refuses a bad agent name → 422", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "Bad Name!" })).status).toBe(422);
});
test("POST /issues/12/stop clears Worker and the claim", async () => {
  const h = makeHub();
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  const r = await h.call("POST", "/issues/12/stop", h.tokens.mbp, {});
  expect(r.status).toBe(200);
  expect(r.body.fields.Worker).toBeNull();
  expect(r.body.claim).toBeNull();
  expect(r.body.fields.Status).toBe("In progress");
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
  expect(r.body.milestones).toEqual(["v0.1", "v0.2"]);
});
test("editing another user's comment → 403", async () => {
  const h = makeHub();
  const c = await h.call("POST", "/issues/12/comments", h.tokens.write, { body: "hello" });
  expect(c.status).toBe(201);
  const cid = c.body.comments.at(-1).id;
  expect((await h.call("PATCH", `/comments/${cid}`, h.tokens.admin, { body: "x" })).status).toBe(403);
  expect((await h.call("DELETE", `/comments/${cid}`, h.tokens.admin)).status).toBe(403);
  expect((await h.call("PATCH", `/comments/${cid}`, h.tokens.write, { body: "edited" })).status).toBe(200);
  expect((await h.call("DELETE", `/comments/${cid}`, h.tokens.write)).status).toBe(200);
});
test("links: POST adds blocked-by, DELETE removes it", async () => {
  const h = makeHub();
  const r = await h.call("POST", "/issues/12/links", h.tokens.write, { kind: "blocked_by", target: "13" });
  expect(r.status).toBe(200);
  expect(r.body.links).toEqual([{ kind: "blocked_by", from: "I_12", to: "I_13" }]);
  const p = await h.call("POST", "/issues/12/links", h.tokens.write, { kind: "parent", target: "7" });
  expect(p.body.links).toContainEqual({ kind: "parent", from: "I_7", to: "I_12" });
  const d = await h.call("DELETE", "/issues/12/links", h.tokens.write, { kind: "blocked_by", target: "13" });
  expect(d.body.links).toEqual([{ kind: "parent", from: "I_7", to: "I_12" }]);
});
test("GET /sync returns lastCycle, queueLength, errors, budget", async () => {
  const h = makeHub();
  await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { title: "x" } });
  const r = await h.call("GET", "/sync", h.tokens.read);
  expect(r.status).toBe(200);
  for (const k of ["lastCycle", "queueLength", "errors", "budget", "paused", "nextCycleAt", "repo", "project"]) expect(r.body).toHaveProperty(k);
  expect(r.body.queueLength).toBe(1);
});
test("every write publishes one event whose data is { issue, by }", async () => {
  const h = makeHub();
  const got: HubEvent[] = [];
  h.events.subscribe((e) => got.push(e));
  await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { title: "x" } });
  await h.call("POST", "/issues", h.tokens.write, { fields: { title: "n" } });
  await h.call("POST", "/issues/12/comments", h.tokens.write, { body: "c" });
  expect(got.map((e) => e.type)).toEqual(["issue.updated", "issue.created", "comment.created"]);
  expect((got[0]!.data as any).by).toBe("alex");
  expect((got[0]!.data as any).issue.fields.title).toBe("x");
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
  expect(ROUTES).toContain("PATCH /issues/:id");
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
  await h.call("PATCH", "/issues/12", h.tokens.write, { version: 1, fields: { Status: "Done" } });
  const r = await h.call("GET", "/issues/12", h.tokens.read);
  expect(r.body.timeline).toEqual([{ at: "2026-11-19T10:00:00.000Z", by: "alex", source: "hub", field: "Status", from: "Ready", to: "Done" }]);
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
  h.store.editIssue("13", { labels: ["chore", "bug"] }, "tiago", 1);
  const q = async (s: string) => (await h.call("GET", `/issues?${s}`, h.tokens.read)).body.map((i: any) => i.id);
  expect(await q("label=bug&label=chore")).toEqual(["13"]);
  expect(await q("label=none")).toEqual(["7"]);
  expect(await q("assignee=none")).toEqual(["7", "12", "13"]);
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "claude-1" });
  expect(await q("worker=any")).toEqual(["12"]);
});
test("GET /meta carries me.needsYou", async () => {
  const h = makeHub();
  h.store.editIssue("12", { title: "x" }, "tiago", 1);
  h.store.markChanges([h.store.pendingChanges()[0]!.id], "failed", "nope");
  const r = await h.call("GET", "/meta", h.tokens.admin);
  expect(r.body.me).toMatchObject({ name: "tiago", needsYou: ["12"] });
});
