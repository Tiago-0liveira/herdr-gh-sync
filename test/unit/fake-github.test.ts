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

test("points follow the cost model: scans 1, details 1 per 10 issues", async () => {
  const gh = new FakeGitHub();
  await gh.listItems({});
  await gh.searchIssues("2026-01-01T00:00:00Z");
  await gh.issueDetails(gh.allIssues().slice(0, 11).map((i) => i.nodeId));
  expect(gh.pointsUsed()).toBe(1 + 1 + 2);
});

test("failNext and unreachable throw GitHubErrors of the right kind", async () => {
  const gh = new FakeGitHub();
  gh.failNext("issueDetails", "permanent");
  const e1 = await gh.issueDetails([gh.issue(1).nodeId]).catch((e) => e);
  expect(e1).toBeInstanceOf(GitHubError); expect(e1.permanent).toBe(true);
  expect(await gh.issueDetails([gh.issue(1).nodeId])).toHaveLength(1);
  gh.unreachable = true;
  const e2 = await gh.listItems({}).catch((e) => e);
  expect(e2.permanent).toBe(false);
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
