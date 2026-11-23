import { test, expect } from "bun:test";
import { setupCycle } from "./cycle-helpers.ts";
import { makeHub } from "./helpers.ts";

test("a pull skips a new issue assigned to someone else", async () => {
  const c = await setupCycle(); c.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const gi = c.fake.createOnGitHub("Tiago-0liveira", "Theirs", ""); c.fake.editOnGitHub(gi.number, { assignees: ["alex"] });
  await c.run();
  expect(c.store.getIssue(String(gi.number))).toBeNull();
});
test("a pull takes a new issue assigned to a scope login", async () => {
  const c = await setupCycle(); c.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const gi = c.fake.createOnGitHub("Tiago-0liveira", "Mine", ""); c.fake.editOnGitHub(gi.number, { assignees: ["Tiago-0liveira"] });
  await c.run();
  expect(c.store.getIssue(String(gi.number))?.fields.title).toBe("Mine");
});
test("unassigning on GitHub publishes the issue as gone within one cycle, and reassigning brings it back", async () => {
  const c = await setupCycle(); c.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const n = c.fake.allIssues()[0]!.number; c.fake.editOnGitHub(n, { assignees: ["Tiago-0liveira"] }); await c.run();
  c.fake.editOnGitHub(n, { assignees: [] }); await c.run();
  expect((c.got.filter((e) => e.type === "issue.updated").at(-1)!.data as any).issue.gone).toBe("not assigned to Tiago-0liveira");
  expect(c.store.listIssues().some((i) => i.number === n)).toBe(false);
  c.fake.editOnGitHub(n, { assignees: ["Tiago-0liveira"] }); await c.run();
  expect(c.store.listIssues().some((i) => i.number === n)).toBe(true);
});
test("an unassigned claimed issue stays until stop", async () => {
  const h = makeHub(); h.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  await h.call("PATCH", "/issues/12", h.tokens.admin, { version: h.store.getIssue("12")!.version, fields: { assignees: ["Tiago-0liveira"] } });
  await h.call("POST", "/issues/12/start", h.tokens.mbp, { agent: "lead-12" });
  await h.call("PATCH", "/issues/12", h.tokens.admin, { version: h.store.getIssue("12")!.version, fields: { assignees: [] } });
  expect((await h.call("GET", "/issues", h.tokens.read)).body.map((i: any) => i.id)).toContain("12");
  await h.call("POST", "/issues/12/stop", h.tokens.mbp, {});
  expect((await h.call("GET", "/issues", h.tokens.read)).body.map((i: any) => i.id)).not.toContain("12");
});
test("POST /issues gives a hub-born issue its creator as assignee when a scope is set", async () => {
  const h = makeHub(); h.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"]));
  const me = h.auth.issue("Tiago-0liveira", "write"); // a person's hub name is their GitHub login
  const r = await h.call("POST", "/issues", me, { fields: { title: "Local" } });
  expect(r.body.fields.assignees).toEqual(["Tiago-0liveira"]);
});
test("POST /issues refuses an issue that would be born outside the scope unless an in-scope assignee is given", async () => {
  const h = makeHub(); h.store.meta.set("assignees", JSON.stringify(["Tiago-0liveira"])); const got: any[] = []; h.events.subscribe((e) => got.push(e));
  const r = await h.call("POST", "/issues", h.tokens.write, { fields: { title: "Other" } }); // alex isn't assignable
  expect(r.status).toBe(422); expect(r.body.field).toBe("assignees"); expect(r.body.scope).toEqual(["Tiago-0liveira"]); expect(got).toEqual([]);
  expect((await h.call("POST", "/issues", h.tokens.write, { fields: { title: "Other", assignees: ["Tiago-0liveira"] } })).status).toBe(201);
});
test("GET /meta lists the steps", async () => {
  const h = makeHub(); expect((await h.call("GET", "/meta", h.tokens.read)).body.steps.map((s: any) => s.id)).toContain("verify");
});
