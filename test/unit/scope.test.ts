import { test, expect } from "bun:test";
import { ScopedGitHub, SANDBOX, checkScope } from "../../src/sync/scope.ts";
import { ScopeError } from "../../src/shared/errors.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";

test("a config for another repo or Project is refused", () => {
  const fake = new FakeGitHub();
  expect(() => new ScopedGitHub(fake, { ...SANDBOX, repo: "acme/production-repo" })).toThrow(ScopeError);
  expect(() => new ScopedGitHub(fake, { ...SANDBOX, projectId: "PVT_other" })).toThrow(ScopeError);
  expect(() => new ScopedGitHub(fake, { ...SANDBOX, repoId: "R_other" })).toThrow(ScopeError);
});

test("details returning an issue with repo acme/production-repo → dropped", async () => {
  const fake = new FakeGitHub();
  const inner = Object.create(fake) as FakeGitHub;
  inner.issueDetails = async (ids) => { const r = await fake.issueDetails(ids); r[0]!.repo = "acme/production-repo"; return r; };
  const logs: any[] = [];
  const gh = new ScopedGitHub(inner, SANDBOX, { log: (l) => logs.push(l) });
  const out = await gh.issueDetails([fake.issue(1).nodeId, fake.issue(2).nodeId]);
  expect(out.map((i) => i.number)).toEqual([2]);
  expect(logs[0].msg).toContain("dropped");
});

test("pull status returning a PR of another repo → dropped", async () => {
  const fake = new FakeGitHub();
  const inner = Object.create(fake) as FakeGitHub;
  const pr = (id: string, url: string) => ({ id, number: 1, url, title: "t", state: "OPEN" as const });
  inner.pullStatus = async () => [pr("PR_1", `https://github.com/${SANDBOX.repo}/pull/1`), pr("PR_2", "https://github.com/acme/production-repo/pull/1")];
  const logs: any[] = [];
  const gh = new ScopedGitHub(inner, SANDBOX, { log: (l) => logs.push(l) });
  expect((await gh.pullStatus(["PR_1", "PR_2"])).map((p) => p.id)).toEqual(["PR_1"]);
  expect(logs[0].msg).toContain("dropped");
});
test("checkScope refuses a hub config without repo or project", () => {
  expect(() => checkScope({ repo: "", repoId: "R", projectId: "P" })).toThrow(ScopeError);
  expect(() => checkScope({ repo: SANDBOX.repo, repoId: SANDBOX.repoId, projectId: "" })).toThrow(ScopeError);
  expect(() => checkScope({ repo: "acme/production-repo", repoId: SANDBOX.repoId, projectId: SANDBOX.projectId })).toThrow(ScopeError);
  expect(checkScope(SANDBOX)).toEqual(SANDBOX);
});
