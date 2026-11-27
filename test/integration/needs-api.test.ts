import { test, expect } from "bun:test";
import { makeHub } from "./helpers.ts";
import { ROUTES } from "../../src/hub/api.ts";
import type { HubEvent } from "../../src/shared/types.ts";

function hub() {
  const h = makeHub();
  const got: HubEvent[] = [];
  h.events.subscribe((e) => got.push(e));
  return { ...h, got };
}

test("ask route: 200, the flag, one needs_you event by the caller", async () => {
  const h = hub();
  const r = await h.call("POST", "/issues/12/ask", h.tokens.write, { text: "hi", host: "mac", terminal: "t3" });
  expect(r.status).toBe(200);
  expect(r.body.needsYou).toMatchObject({ by: "alex", host: "mac", terminal: "t3" });
  expect(h.got.map((e) => e.type)).toEqual(["needs_you"]);
  expect((h.got[0]!.data as any).issue.id).toBe("12");
  expect((h.got[0]!.data as any).by).toBe("alex");
});

test("ask without a terminal falls back to the claim's host and terminal", async () => {
  const h = hub();
  h.store.claim("12", { worker: "mbp/lead-12", owner: "tiago", since: "2026-11-19T10:00:00Z", host: "mac", terminal: "t9" });
  const r = await h.call("POST", "/issues/12/ask", h.tokens.mbp, { text: "hi", host: "vps" });
  expect(r.status).toBe(200);
  expect(r.body.needsYou).toMatchObject({ terminal: "t9", host: "mac" });
});

test("ask validation: text, role, unknown issue", async () => {
  const h = hub();
  for (const text of ["", "   ", "x".repeat(65_537), undefined, 5]) {
    const r = await h.call("POST", "/issues/12/ask", h.tokens.write, { text });
    expect(r.status).toBe(422); expect(r.body.field).toBe("text");
  }
  expect((await h.call("POST", "/issues/12/ask", h.tokens.write, { text: "x".repeat(65_536) })).status).toBe(200);
  expect((await h.call("POST", "/issues/12/ask", h.tokens.read, { text: "hi" })).status).toBe(403);
  expect((await h.call("POST", "/issues/999/ask", h.tokens.write, { text: "hi" })).status).toBe(404);
});

test("ask options validation: bad lists are 422 and store nothing; good ones ride on the question", async () => {
  const h = hub();
  const before = h.store.getIssue("12")!;
  for (const options of [["1", "2", "3", "4", "5", "6", "7"], [""], ["x".repeat(201)], ["x", "x"]]) {
    const r = await h.call("POST", "/issues/12/ask", h.tokens.write, { text: "Which store?", options });
    expect(r.status).toBe(422); expect(r.body.field).toBe("options");
  }
  const still = h.store.getIssue("12")!;
  expect(still.comments).toHaveLength(before.comments.length);
  expect(still.needsYou).toEqual(before.needsYou);
  expect(h.got).toEqual([]);
  const r = await h.call("POST", "/issues/12/ask", h.tokens.write, { text: "Which store?", options: ["SQLite", "Postgres"] });
  expect(r.status).toBe(200);
  expect(r.body.comments.at(-1)).toMatchObject({ kind: "question", options: ["SQLite", "Postgres"] });
});

test("answer route: stale is 409 with current; fresh clears; repeat is 409 state", async () => {
  const h = hub();
  const q = await h.call("POST", "/issues/12/ask", h.tokens.mbp, { text: "hi" });
  const stale = await h.call("POST", "/issues/12/answer", h.tokens.admin, { text: "yes", version: q.body.version - 1 });
  expect(stale.status).toBe(409); expect(stale.body.current.id).toBe("12");
  const a = await h.call("POST", "/issues/12/answer", h.tokens.admin, { text: "yes", version: q.body.version });
  expect(a.status).toBe(200); expect(a.body.needsYou).toBeNull();
  expect(a.body.comments.at(-1)).toMatchObject({ kind: "answer", author: "tiago", body: "yes", local: true });
  expect(h.got.map((e) => e.type)).toEqual(["needs_you", "needs_you"]);
  const again = await h.call("POST", "/issues/12/answer", h.tokens.admin, { text: "yes", version: a.body.version });
  expect(again.status).toBe(409); expect(again.body).toEqual({ error: "nothing is waiting on an answer" });
  expect((await h.call("POST", "/issues/12/answer", h.tokens.admin, { text: "  ", version: a.body.version })).status).toBe(422);
});

test("clear route: drag clears; an unknown how is 422 with the allowed list; no event when nothing changed", async () => {
  const h = hub();
  const q = await h.call("POST", "/issues/12/ask", h.tokens.mbp, { text: "hi" });
  const bad = await h.call("POST", "/issues/12/clear", h.tokens.admin, { version: q.body.version, how: "x" });
  expect(bad.status).toBe(422); expect(bad.body.allowed).toEqual(["done", "resume", "drag"]);
  const c = await h.call("POST", "/issues/12/clear", h.tokens.admin, { version: q.body.version, how: "drag" });
  expect(c.status).toBe(200); expect(c.body.needsYou).toBeNull();
  expect(h.got.map((e) => e.type)).toEqual(["needs_you", "needs_you"]);
  const again = await h.call("POST", "/issues/12/clear", h.tokens.admin, { version: c.body.version, how: "done" });
  expect(again.status).toBe(200); expect(again.body.version).toBe(c.body.version);
  expect(h.got).toHaveLength(2);
});

test("notes route: 201 and one note event", async () => {
  const h = hub();
  const r = await h.call("POST", "/issues/12/notes", h.tokens.mbp, { text: "n" });
  expect(r.status).toBe(201);
  expect(r.body.comments.at(-1)).toMatchObject({ kind: "note", local: true, author: "mbp", body: "n" });
  expect(h.got.map((e) => e.type)).toEqual(["note"]);
  expect((h.got[0]!.data as any).by).toBe("mbp");
  expect((await h.call("POST", "/issues/12/notes", h.tokens.mbp, { text: "" })).status).toBe(422);
});

test("GET /meta counts the flags in me.needsYou", async () => {
  const h = hub();
  const q = await h.call("POST", "/issues/12/ask", h.tokens.mbp, { text: "hi" });
  expect((await h.call("GET", "/meta", h.tokens.read)).body.me.needsYou).toEqual(["12"]);
  await h.call("POST", "/issues/12/answer", h.tokens.admin, { text: "ok", version: q.body.version });
  expect((await h.call("GET", "/meta", h.tokens.read)).body.me.needsYou).toEqual([]);
});

test("ROUTES lists the four Needs you and notes routes", () => {
  for (const r of ["POST /issues/:id/ask", "POST /issues/:id/answer", "POST /issues/:id/clear", "POST /issues/:id/notes"]) expect(ROUTES).toContain(r);
});
