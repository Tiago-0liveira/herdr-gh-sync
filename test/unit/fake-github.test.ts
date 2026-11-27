import { test, expect } from "bun:test";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { FakeClock } from "../fakes/clock.ts";
import { GitHubError } from "../../src/shared/errors.ts";
import { assignedQuery } from "../../src/sync/plan.ts";
import { HUB_LOGIN } from "../integration/cycle-helpers.ts";

test("seeded fake has 32 issues and 5 closed", async () => {
  const gh = new FakeGitHub();
  const all = gh.allIssues();
  expect(all).toHaveLength(32);
  expect(all.filter((i) => i.state === "CLOSED")).toHaveLength(5);
  expect(gh.allLinks()).toHaveLength(27);
  expect(all.reduce((n, i) => n + i.comments.length, 0)).toBe(14);
});

test("editOnGitHub bumps updatedAt; the search row carries the new updatedAt and Status", async () => {
  const clock = new FakeClock("2026-11-21T12:00:00Z");
  const gh = new FakeGitHub({ clock });
  const n = gh.allIssues().find((i) => i.state === "OPEN" && i.assignees.includes(HUB_LOGIN))!.number;
  gh.editOnGitHub(n, { title: "Renamed", Status: "Done" });
  const row = (await gh.searchAssigned(assignedQuery(gh.repo, HUB_LOGIN, { state: "open" }))).items.find((i) => i.number === n)!;
  expect(row.updatedAt).toBe("2026-11-21T12:00:00Z");
  expect(row.status).toBe("Done");
  const [d] = await gh.issueDetails([gh.issue(n).nodeId]);
  expect(d!.title).toBe("Renamed");
  expect(d).not.toHaveProperty("projectFields");
});

test("details links carry the numbers of their ends", async () => {
  const gh = new FakeGitHub();
  const [d] = await gh.issueDetails([gh.issue(1).nodeId]);
  expect(d!.links.length).toBeGreaterThan(0);
  for (const l of d!.links) { expect(typeof l.fromNumber).toBe("number"); expect(typeof l.toNumber).toBe("number"); }
});

test("points follow the cost model: search 1 a page, details 1 per 10 issues", async () => {
  const gh = new FakeGitHub();
  await gh.searchAssigned(assignedQuery(gh.repo, HUB_LOGIN, { state: "open" }));
  await gh.issueDetails(gh.allIssues().slice(0, 11).map((i) => i.nodeId));
  expect(gh.pointsUsed()).toBe(1 + 2);
});

test("failNext and unreachable throw GitHubErrors of the right kind", async () => {
  const gh = new FakeGitHub();
  gh.failNext("issueDetails", "permanent");
  const e1 = await gh.issueDetails([gh.issue(1).nodeId]).catch((e) => e);
  expect(e1).toBeInstanceOf(GitHubError); expect(e1.permanent).toBe(true);
  expect(await gh.issueDetails([gh.issue(1).nodeId])).toHaveLength(1);
  gh.unreachable = true;
  const e2 = await gh.searchAssigned(assignedQuery(gh.repo, HUB_LOGIN, { state: "open" })).catch((e) => e);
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

test("assigned search: open and closed", async () => {
  const gh = new FakeGitHub();
  const open = await gh.searchAssigned(assignedQuery(gh.repo, HUB_LOGIN, { state: "open" }));
  expect(open.items).toHaveLength(9);
  expect(open.items.every((i) => i.state === "OPEN")).toBe(true);
  expect((await gh.searchAssigned(assignedQuery(gh.repo, HUB_LOGIN, { state: "closed", since: "2000-01-01T00:00:00Z" }))).items).toHaveLength(1);
  expect((await gh.searchAssigned(assignedQuery(gh.repo, HUB_LOGIN, { state: "closed", since: "2099-01-01T00:00:00Z" }))).items).toHaveLength(0);
});

test("assigned search pages at 100, 1 point a page", async () => {
  const gh = new FakeGitHub();
  gh.addIssues(130, { assignees: [HUB_LOGIN] });
  const q = assignedQuery(gh.repo, HUB_LOGIN, { state: "open" });
  const before = gh.pointsUsed();
  const p1 = await gh.searchAssigned(q);
  expect(p1.items).toHaveLength(100);
  expect(p1.endCursor).not.toBeNull();
  const p2 = await gh.searchAssigned(q, p1.endCursor);
  expect(p2.items).toHaveLength(39);
  expect(p2.endCursor).toBeNull();
  expect(gh.pointsUsed()).toBe(before + 2);
});

test("a Status change on GitHub shows in the next search without bumping updatedAt", async () => {
  const gh = new FakeGitHub();
  const q = assignedQuery(gh.repo, HUB_LOGIN, { state: "open" });
  gh.assignOnGitHub(3, [HUB_LOGIN]); // the seed leaves #3 unassigned
  const before = (await gh.searchAssigned(q)).items.find((i) => i.number === 3)!;
  gh.setStatusOnGitHub(3, "Done");
  const after = (await gh.searchAssigned(q)).items.find((i) => i.number === 3)!;
  expect(after.status).toBe("Done");
  expect(after.updatedAt).toBe(before.updatedAt);
});

test("assigned search checks the repo", async () => {
  const gh = new FakeGitHub();
  await expect(gh.searchAssigned("repo:other/repo is:issue is:open assignee:x")).rejects.toThrow();
});
