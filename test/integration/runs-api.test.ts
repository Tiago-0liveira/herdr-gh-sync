import { test, expect } from "bun:test";
import { makeHub } from "./helpers.ts";
import { setupCycle } from "./cycle-helpers.ts";

test("start refuses an issue that isn't Ready with 409 and its status", async () => {
  const h = makeHub(); const r = await h.call("POST", "/issues/7/start", h.tokens.mbp, { agent: "lead-7" });
  expect(r.status).toBe(409); expect(r.body.status).toBe("Backlog");
});
test("start on a Ready issue sets progress to 1/11 Intake", async () => {
  const h = makeHub(); const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect(r.body.progress).toMatchObject({ step: "intake", index: 1, total: 11, round: 1, by: "mbp/lead-12" });
});
test("start re-run from the same host and terminal passes and keeps progress", async () => {
  const h = makeHub(); await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "design" });
  const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect(r.status).toBe(200); expect(r.body.progress.step).toBe("design");
});
test("start re-run keeps a Status past Ready (In review stays put)", async () => {
  const h = makeHub(); const s = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  await h.call("PATCH", "/issues/12", h.tokens.mbp, { version: s.body.version, fields: { Status: "In review" } });
  const r = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect(r.status).toBe(200); expect(r.body.fields.Status).toBe("In review"); expect(r.body.fields.Worker).toBe("mbp/lead-12");
  expect(r.body.claim).toMatchObject({ worker: "mbp/lead-12", host: "mbp", terminal: "t11" });
});
test("a second lead in another terminal is refused even with the same claim name", async () => {
  const h = makeHub(); await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect((await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t99" })).status).toBe(409);
});
test("a claimed issue moved back to Ready is not taken over: another terminal gets 409 naming the worker", async () => {
  const h = makeHub();
  const s = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" });
  expect((await h.call("PATCH", "/issues/12", h.tokens.mbp, { version: s.body.version, fields: { Status: "Ready" } })).status).toBe(200);
  const other = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t99" });
  expect(other.status).toBe(409); expect(other.body.error).toContain("lead-12");
  expect((await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12", host: "mbp", terminal: "t11" })).status).toBe(200);
  expect((await h.call("POST", "/issues/12/start", h.tokens.write, { agent: "x", host: "mbp", terminal: "t5" })).status).toBe(409);
  expect((await h.call("POST", "/issues/12/start", h.tokens.admin, { agent: "x", host: "mbp", terminal: "t5", force: true })).status).toBe(200);
});
test("force starts a non-Ready issue for an admin only", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues/7/start", h.tokens.write, { agent: "x", force: true })).status).toBe(409);
  expect((await h.call("POST", "/issues/7/start", h.tokens.admin, { agent: "x", force: true })).status).toBe(200);
});
test("step on a claimed issue sets 8/11 Verify and publishes issue.updated", async () => {
  const h = makeHub(); const got: any[] = []; h.events.subscribe((e) => got.push(e));
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12" });
  const r = await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "verify" });
  expect(r.body.progress).toMatchObject({ step: "verify", label: "Verify", index: 8, total: 11, round: 1 });
  expect(got.at(-1).type).toBe("issue.updated");
  expect((await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "verify" })).body.progress.round).toBe(2);
});
test("step refuses an unclaimed issue with 409 and an unknown step with 422 and the list", async () => {
  const h = makeHub();
  expect((await h.call("POST", "/issues/13/step", h.tokens.mbp, { step: "verify" })).status).toBe(409);
  await h.call("POST", "/issues/13/start", h.tokens.mbp, { agent: "lead-13" });
  const r = await h.call("POST", "/issues/13/step", h.tokens.mbp, { step: "deploy" });
  expect(r.status).toBe(422); expect(r.body.allowed).toContain("verify");
});
test("step works on a closed issue", async () => {
  const h = makeHub();
  const s = await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12" });
  const p = await h.call("PATCH", "/issues/12", h.tokens.mbp, { version: s.body.version, fields: { state: "CLOSED" } });
  expect(p.status).toBe(200);
  const r = await h.call("POST", "/issues/12/step", h.tokens.mbp, { step: "close" });
  expect(r.status).toBe(200); expect(r.body.progress.index).toBe(11);
});
test("a cycle after hgs step pushes nothing for it", async () => {
  const c = await setupCycle();
  const id = String(c.fake.allIssues()[0]!.number);
  c.store.claim(id, { worker: "mbp/lead", owner: "tiago", since: "2026-11-19T12:00:00Z", host: null, terminal: null });
  c.store.setProgress(id, { step: "verify", label: "Verify", index: 8, total: 11, round: 1, at: "2026-11-19T12:00:00Z", by: "mbp/lead" }, "mbp");
  await c.run();
  expect(c.fake.mutations).toEqual([]);
});
