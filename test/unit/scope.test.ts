import { test, expect } from "bun:test";
import { ScopedGitHub } from "../../src/sync/scope.ts";
import { ScopeError } from "../../src/shared/errors.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";

const REPO = { repo: "Tiago-0liveira/herdr-gh-sync-sandbox" };

test("any owner/name repo is accepted; a malformed one is refused", () => {
  const fake = new FakeGitHub();
  expect(() => new ScopedGitHub(fake, { repo: "acme/production-repo" })).not.toThrow();
  expect(() => new ScopedGitHub(fake, { repo: "" })).toThrow(ScopeError);
  expect(() => new ScopedGitHub(fake, { repo: "acme" })).toThrow(ScopeError);
});

test("details returning an issue from another repo → dropped", async () => {
  const fake = new FakeGitHub();
  const inner = Object.create(fake) as FakeGitHub;
  inner.issueDetails = async (ids) => { const r = await fake.issueDetails(ids); r[0]!.repo = "acme/production-repo"; return r; };
  const logs: any[] = [];
  const gh = new ScopedGitHub(inner, { repo: fake.repo }, { log: (l) => logs.push(l) });
  const out = await gh.issueDetails([fake.issue(1).nodeId, fake.issue(2).nodeId]);
  expect(out.map((i) => i.number)).toEqual([2]);
  expect(logs[0].msg).toContain("dropped");
});

test("the repo matches without regard to case (the registry key may differ from GitHub's spelling)", async () => {
  const fake = new FakeGitHub();
  const gh = new ScopedGitHub(fake, { repo: fake.repo.toUpperCase() }, { log: () => {} });
  const out = await gh.issueDetails([fake.issue(1).nodeId]);
  expect(out).toHaveLength(1);
  await expect(gh.searchAssigned(`repo:${fake.repo} is:issue is:open assignee:x`)).resolves.toBeDefined();
});

test("search refuses another repo", async () => {
  const fake = new FakeGitHub();
  const inner = Object.create(fake) as FakeGitHub;
  let calls = 0;
  inner.searchAssigned = async (q, a) => { calls++; return fake.searchAssigned(q, a); };
  const gh = new ScopedGitHub(inner, REPO, { log: () => {} });
  await expect(gh.searchAssigned("repo:other/repo is:issue is:open assignee:x")).rejects.toThrow(ScopeError);
  expect(calls).toBe(0);
});

test("search drops another repo's items", async () => {
  const fake = new FakeGitHub();
  const inner = Object.create(fake) as FakeGitHub;
  const item = (n: number, repo: string) => ({ nodeId: `I_${n}`, number: n, updatedAt: "2026-11-20T10:00:00Z", closedAt: null, state: "OPEN" as const, status: null, onProject: true, repo });
  inner.searchAssigned = async () => ({ items: [item(1, REPO.repo), item(2, "other/repo")], endCursor: null });
  const logs: any[] = [];
  const gh = new ScopedGitHub(inner, REPO, { log: (l) => logs.push(l) });
  const out = await gh.searchAssigned(`repo:${REPO.repo} is:issue is:open assignee:x`);
  expect(out.items.map((i) => i.nodeId)).toEqual(["I_1"]);
  expect(logs).toHaveLength(1);
  expect(logs[0].level).toBe("warn");
});
