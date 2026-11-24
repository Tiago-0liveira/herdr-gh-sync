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

// ---------------------------------------------------------------- assigned-only sync (24 Nov): details only for the scope

const detailed = (c: { fake: { calls: { op: string; args: unknown }[] } }) =>
  c.fake.calls.filter((x) => x.op === "issueDetails").flatMap((x) => x.args as string[]);
const scoped = async () => { const c = await setupCycle(); c.store.meta.set("assignees", "me"); c.fake.calls = []; return c; };

test("a cycle reads details only of new issues assigned to the hub login", async () => {
  const c = await scoped();
  const mine = c.fake.createOnGitHub("alex", "Mine", ""); c.fake.editOnGitHub(mine.number, { assignees: ["Tiago-0liveira"] });
  const theirs = c.fake.createOnGitHub("alex", "Theirs", ""); c.fake.editOnGitHub(theirs.number, { assignees: ["alex"] });
  const nobody = c.fake.createOnGitHub("alex", "Nobody's", "");
  await c.run();
  expect(detailed(c)).toEqual([mine.nodeId]);
  expect(c.store.getIssue(String(mine.number))?.fields.title).toBe("Mine");
  expect(c.store.getIssue(String(theirs.number))).toBeNull();
  expect(c.store.getIssue(String(nobody.number))).toBeNull();
});

test("an unassigned issue is read once so it hides, then no longer while it stays someone else's", async () => {
  const c = await scoped();
  const n = c.fake.allIssues()[0]!.number, node = c.fake.issue(n).nodeId;
  c.fake.editOnGitHub(n, { assignees: ["Tiago-0liveira"] }); await c.run();
  c.fake.editOnGitHub(n, { assignees: ["alex"] }); c.fake.calls = []; await c.run();
  expect(detailed(c)).toEqual([node]);
  expect(c.store.listIssues().some((i) => i.number === n)).toBe(false);
  c.fake.editOnGitHub(n, { title: "Alex renamed it" }); c.fake.calls = []; await c.run();
  expect(detailed(c)).toEqual([]);
});

test("a comment on someone else's issue isn't read; one on mine is", async () => {
  const c = await scoped();
  const [a, b] = c.fake.allIssues().map((i) => i.number);
  c.fake.editOnGitHub(a!, { assignees: ["Tiago-0liveira"] }); c.fake.editOnGitHub(b!, { assignees: ["alex"] });
  await c.run(); c.fake.calls = [];
  c.fake.commentOnGitHub(a!, "alex", "on mine"); c.fake.commentOnGitHub(b!, "alex", "on theirs");
  await c.run();
  expect(detailed(c)).toEqual([c.fake.issue(a!).nodeId]);
});

test("the open-PR refresh leaves out hidden issues", async () => {
  const c = await scoped();
  const n = c.fake.allIssues()[0]!.number;
  const pr = { id: "PR_x", number: 90, url: `https://github.com/${c.fake.repo}/pull/90`, title: "x", author: "alex", state: "OPEN", isDraft: false, reviewDecision: null, headRefName: "x", headRefOid: "abc", reviews: [], checks: null } as any;
  c.fake.setPrOnGitHub(n, pr); c.fake.editOnGitHub(n, { assignees: ["alex"] }); // hidden, holding an open PR
  await c.run(); c.fake.calls = [];
  await c.run();
  expect(c.fake.calls.filter((x) => x.op === "pullStatus")).toEqual([]);
});

test("assignees \"all\" (no scope) still reads every new issue", async () => {
  const c = await setupCycle(); c.fake.calls = [];
  const a = c.fake.createOnGitHub("alex", "A", ""); c.fake.editOnGitHub(a.number, { assignees: ["alex"] });
  const b = c.fake.createOnGitHub("alex", "B", "");
  await c.run();
  expect(detailed(c).sort()).toEqual([a.nodeId, b.nodeId].sort());
});
