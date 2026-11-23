import { test, expect } from "bun:test";
import { ScopedGitHub, SANDBOX, checkScope } from "../../src/sync/scope.ts";
import { ScopeError } from "../../src/shared/errors.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";

function scoped(known = (n: string) => n.startsWith("I_kwDOV0Snes")) {
  const fake = new FakeGitHub();
  const logs: unknown[] = [];
  const gh = new ScopedGitHub(fake, SANDBOX, { issue: known }, { log: (l) => logs.push(l) });
  return { fake, gh, logs };
}

test("a config for another repo or Project is refused", () => {
  const fake = new FakeGitHub();
  expect(() => new ScopedGitHub(fake, { ...SANDBOX, repo: "syncroPro/syncropro-one" }, { issue: () => true })).toThrow(ScopeError);
  expect(() => new ScopedGitHub(fake, { ...SANDBOX, projectId: "PVT_other" }, { issue: () => true })).toThrow(ScopeError);
  expect(() => new ScopedGitHub(fake, { ...SANDBOX, repoId: "R_other" }, { issue: () => true })).toThrow(ScopeError);
});

test("mutation on an unknown issue node → ScopeError, nothing sent", async () => {
  const { gh, fake } = scoped();
  await expect(gh.updateIssue("I_somewhere_else", { title: "x" })).rejects.toBeInstanceOf(ScopeError);
  await expect(gh.closeIssue("I_somewhere_else", "COMPLETED")).rejects.toBeInstanceOf(ScopeError);
  await expect(gh.addComment("I_somewhere_else", "x")).rejects.toBeInstanceOf(ScopeError);
  await expect(gh.addToProject("I_somewhere_else")).rejects.toBeInstanceOf(ScopeError);
  expect(fake.mutations).toEqual([]);
});

test("mutation on a known issue goes through", async () => {
  const { gh, fake } = scoped();
  await gh.updateIssue(fake.issue(8).nodeId, { title: "x" });
  expect(fake.mutations.map((m) => m.op)).toEqual(["updateIssue"]);
});

test("details returning an issue with repo syncroPro/syncropro-one → dropped", async () => {
  const fake = new FakeGitHub();
  const inner = Object.create(fake) as FakeGitHub;
  inner.issueDetails = async (ids) => { const r = await fake.issueDetails(ids); r[0]!.repo = "syncroPro/syncropro-one"; return r; };
  const logs: any[] = [];
  const gh = new ScopedGitHub(inner, SANDBOX, { issue: () => true }, { log: (l) => logs.push(l) });
  const out = await gh.issueDetails([fake.issue(1).nodeId, fake.issue(2).nodeId]);
  expect(out.map((i) => i.number)).toEqual([2]);
  expect(logs[0].msg).toContain("dropped");
});

test("pull status returning a PR of another repo → dropped", async () => {
  const fake = new FakeGitHub();
  const inner = Object.create(fake) as FakeGitHub;
  const pr = (id: string, url: string) => ({ id, number: 1, url, title: "t", state: "OPEN" as const });
  inner.pullStatus = async () => [pr("PR_1", `https://github.com/${SANDBOX.repo}/pull/1`), pr("PR_2", "https://github.com/syncroPro/syncropro-one/pull/1")];
  const logs: any[] = [];
  const gh = new ScopedGitHub(inner, SANDBOX, { issue: () => true }, { log: (l) => logs.push(l) });
  expect((await gh.pullStatus(["PR_1", "PR_2"])).map((p) => p.id)).toEqual(["PR_1"]);
  expect(logs[0].msg).toContain("dropped");
});
test("a link to an issue outside the repo → ScopeError", async () => {
  const { gh, fake } = scoped();
  await expect(gh.addLink({ kind: "blocked_by", from: fake.issue(8).nodeId, to: "I_outside" })).rejects.toBeInstanceOf(ScopeError);
  await expect(gh.removeLink({ kind: "parent", from: "I_outside", to: fake.issue(8).nodeId })).rejects.toBeInstanceOf(ScopeError);
  expect(fake.mutations).toEqual([]);
});

test("checkScope refuses a hub config without repo or project", () => {
  expect(() => checkScope({ repo: "", repoId: "R", projectId: "P" })).toThrow(ScopeError);
  expect(() => checkScope({ repo: SANDBOX.repo, repoId: SANDBOX.repoId, projectId: "" })).toThrow(ScopeError);
  expect(() => checkScope({ repo: "syncroPro/syncropro-one", repoId: SANDBOX.repoId, projectId: SANDBOX.projectId })).toThrow(ScopeError);
  expect(checkScope(SANDBOX)).toEqual(SANDBOX);
});
