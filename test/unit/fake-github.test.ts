import { test, expect } from "bun:test";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { FakeClock } from "../fakes/clock.ts";
import { GitHubError } from "../../src/shared/errors.ts";

test("seeded fake has 32 issues and 5 closed", async () => {
  const gh = new FakeGitHub();
  const all = gh.allIssues();
  expect(all).toHaveLength(32);
  expect(all.filter((i) => i.state === "CLOSED")).toHaveLength(5);
  expect(gh.allLinks()).toHaveLength(27);
  expect(all.reduce((n, i) => n + i.comments.length, 0)).toBe(14);
});

test("editOnGitHub bumps updatedAt so listItems and searchIssues return it", async () => {
  const clock = new FakeClock("2026-11-21T12:00:00Z");
  const gh = new FakeGitHub({ clock });
  expect((await gh.listItems({ query: "updated:>=2026-11-20" })).items).toHaveLength(0);
  expect((await gh.searchIssues("2026-11-21T11:00:00Z")).items).toHaveLength(0);
  gh.editOnGitHub(8, { title: "Renamed", Status: "Done" });
  const items = (await gh.listItems({ query: "updated:>=2026-11-20" })).items;
  expect(items.map((i) => i.issueNodeId)).toEqual([gh.issue(8).nodeId]);
  expect((await gh.searchIssues("2026-11-21T11:00:00Z")).items.map((i) => i.nodeId)).toEqual([gh.issue(8).nodeId]);
  const [d] = await gh.issueDetails([gh.issue(8).nodeId]);
  expect(d!.title).toBe("Renamed");
  expect(d!.projectFields.Status).toBe("Done");
});

test("crashAfter('createIssue') creates the issue and then throws", async () => {
  const gh = new FakeGitHub();
  gh.crashAfter("createIssue");
  await expect(gh.createIssue({ title: "x", body: "b" })).rejects.toBeInstanceOf(GitHubError);
  expect(gh.allIssues()).toHaveLength(33);
  expect(gh.mutations.map((m) => m.op)).toEqual(["createIssue"]);
});

test("points follow the cost model: scans 1, details 1 per 10 issues, mutations 1", async () => {
  const gh = new FakeGitHub();
  await gh.listItems({});
  await gh.searchIssues("2026-01-01T00:00:00Z");
  await gh.issueDetails(gh.allIssues().slice(0, 11).map((i) => i.nodeId));
  await gh.updateIssue(gh.issue(1).nodeId, { title: "t" });
  expect(gh.pointsUsed()).toBe(1 + 1 + 2 + 1);
});

test("failNext and unreachable throw GitHubErrors of the right kind", async () => {
  const gh = new FakeGitHub();
  gh.failNext("updateIssue", "permanent");
  const e1 = await gh.updateIssue(gh.issue(1).nodeId, { title: "t" }).catch((e) => e);
  expect(e1).toBeInstanceOf(GitHubError); expect(e1.permanent).toBe(true);
  await gh.updateIssue(gh.issue(1).nodeId, { title: "t" });
  gh.unreachable = true;
  const e2 = await gh.listItems({}).catch((e) => e);
  expect(e2.permanent).toBe(false);
});

test("an unknown Project option is a permanent error", async () => {
  const gh = new FakeGitHub();
  const e = await gh.setProjectField(gh.issue(1).itemId!, "Status", "Doing").catch((x) => x);
  expect(e).toBeInstanceOf(GitHubError); expect(e.permanent).toBe(true);
});

test("details page comments past 100", async () => {
  const gh = new FakeGitHub();
  for (let i = 0; i < 130; i++) gh.commentOnGitHub(3, "someone", `c${i}`);
  const [d] = await gh.issueDetails([gh.issue(3).nodeId]);
  expect(d!.comments).toHaveLength(100);
  const more = await gh.moreComments(d!.nodeId, d!.commentsEndCursor!);
  expect(more.comments).toHaveLength(30);
  expect(more.endCursor).toBeNull();
});
