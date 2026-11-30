import { test, expect } from "bun:test";
import { GraphQLGitHub } from "../../src/sync/graphql.ts";
import { ghFieldMap } from "../../src/sync/fields.ts";
import { Q } from "../../src/sync/queries.ts";
import state from "../../sandbox/state.json";

const dir = new URL("../fixtures/github/", import.meta.url).pathname;
const node = (k: string) => (state as any)[`issue:${k}`].node as string;

/** A fetch that replays recorded fixtures by operation name and records each request. */
function replay() {
  const requests: { operationName: string; variables: any; query: string }[] = [];
  const f = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body));
    const op = /(?:query|mutation)\s+(\w+)/.exec(body.query)![1]!;
    requests.push({ operationName: op, variables: body.variables, query: body.query });
    const fx = await Bun.file(`${dir}${op}.json`).json();
    return new Response(JSON.stringify(fx.response), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetch: f, requests };
}
const client = (r = replay()) => ({ r, gh: new GraphQLGitHub({ token: "t", repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV", fetch: r.fetch }) });

test("details of #1 parse with 4 sub-issue links", async () => {
  const { gh } = client();
  const issues = await gh.issueDetails([node("epic")]);
  const epic = issues.find((i) => i.number === 1)!;
  expect(epic.labels).toEqual(["epic"]);
  expect(epic.links.filter((l) => l.kind === "parent" && l.from === epic.nodeId)).toHaveLength(4);
  expect(epic.repo).toBe("Tiago-0liveira/herdr-gh-sync-sandbox");
  expect(epic.comments).toHaveLength(2);
  expect(epic.comments[0]!.id).toBe((state as any)["comment:0"]);
});

test("the recorded Details parse to GhIssue; every link end carries the sandbox number of its node", async () => {
  const { gh } = client();
  const issues = await gh.issueDetails([node("epic")]);
  expect(issues.map((i) => i.number)).toEqual([1, 9, 22, 26]);
  const numberOf = new Map(Object.entries(state as any).filter(([k]) => k.startsWith("issue:")).map(([, v]: any) => [v.node as string, v.number as number]));
  for (const i of issues) {
    expect(Object.keys(i).sort()).toEqual(["assignees", "author", "body", "closedAt", "comments", "commentsEndCursor", "createdAt", "labels", "links", "nodeId", "number", "repo", "state", "stateReason", "title", "updatedAt"]);
    for (const l of i.links) {
      expect(l.from === i.nodeId || l.to === i.nodeId).toBe(true);
      expect(l.fromNumber).toBe(numberOf.get(l.from)!);
      expect(l.toNumber).toBe(numberOf.get(l.to)!);
    }
  }
});

test("link ends carry numbers", () => {
  const { gh } = client();
  const i = gh.parseIssue({ id: "I_1", number: 1, subIssues: { nodes: [{ id: "I_2", number: 2 }] }, blockedBy: { nodes: [{ id: "I_9", number: 9 }] } });
  expect(i.links).toEqual([
    { kind: "parent", from: "I_1", to: "I_2", fromNumber: 1, toNumber: 2 },
    { kind: "blocked_by", from: "I_1", to: "I_9", fromNumber: 1, toNumber: 9 },
  ]);
});

test("the details fragment selects the links and nothing removed", async () => {
  const { ISSUE_FRAGMENT } = await import("../../src/sync/queries.ts");
  for (const s of ["subIssues", "blockedBy", "blocking", "relatesTo", "parent"]) expect(ISSUE_FRAGMENT).toContain(s);
  for (const s of ["closedByPullRequestsReferences", "projectItems", "milestone"]) expect(ISSUE_FRAGMENT).not.toContain(s);
});

test("#9 body keeps its CRLF in GhIssue and normalizes in the FieldMap", async () => {
  const { gh } = client();
  const i = (await gh.issueDetails([node("wordcount")])).find((x) => x.number === 9)!;
  expect(i.body).toContain("\r\n");
  expect(ghFieldMap(i).body).not.toContain("\r");
  expect(i.links).toContainEqual(expect.objectContaining({ kind: "parent", from: node("s-helpers"), to: node("wordcount") }));
  expect(i.links.filter((l) => l.kind === "relates_to")).toHaveLength(1);
});

test("#26 is CLOSED with stateReason DUPLICATE", async () => {
  const { gh } = client();
  const i = (await gh.issueDetails([node("dup-ascii")])).find((x) => x.number === 26)!;
  expect(i.state).toBe("CLOSED");
  expect(i.stateReason).toBe("DUPLICATE");
});

test("project fields include Status with Backlog, Ready, In progress, In review, Done in board order", async () => {
  const { gh } = client();
  const fields = await gh.projectFields();
  const status = fields.find((f) => f.name === "Status")!;
  expect(status.options.map((o) => o.name)).toEqual(["Backlog", "Ready", "In progress", "In review", "Done"]);
  expect(status.options[0]!.color).toBe("GREEN");
  // Sprint 1 is recorded under completedIterations; it still comes first by start date.
  expect(fields.find((f) => f.name === "Iteration")!.options.map((o) => o.name)).toEqual(["Sprint 1", "Sprint 2", "Sprint 3"]);
  expect(fields.find((f) => f.name === "Worker")).toMatchObject({ dataType: "TEXT", options: [] });
});

test("each response's rateLimit.cost is added to pointsUsed", async () => {
  const { gh } = client();
  await gh.projectFields();
  await gh.searchAssigned("repo:Tiago-0liveira/herdr-gh-sync-sandbox is:issue is:open assignee:Tiago-0liveira");
  await gh.issueDetails([node("epic")]);
  const fx = async (op: string) => ((await Bun.file(`${dir}${op}.json`).json()) as any).response.data.rateLimit.cost as number;
  expect(gh.pointsUsed()).toBe((await fx("ProjectFields")) + (await fx("Assigned")) + (await fx("Details")));
});

test("assignable users and labels parse; milestones are no longer read", async () => {
  const { gh, r } = client();
  expect(await gh.assignableUsers()).toEqual(["Tiago-0liveira"]);
  const m = await gh.repoMeta();
  expect(m).not.toHaveProperty("milestones");
  expect(r.requests.at(-1)!.query).not.toContain("milestones");
  const epic = m.labels.find((l) => l.name === "epic")!;
  expect(epic.color).toMatch(/^[0-9a-f]{6}$/);
  expect(m.labels.every((l) => /^[0-9a-f]{6}$/.test(l.color) && (l.description === null || typeof l.description === "string"))).toBe(true);
  expect(m.project).toEqual({ title: "herdr-gh-sync sandbox", number: 5, url: "https://github.com/users/Tiago-0liveira/projects/5" });
});

test("rateLimit parses remaining, limit and resetAt", async () => {
  const { gh } = client();
  const rl = await gh.rateLimit();
  expect(rl.limit).toBe(5000);
  expect(typeof rl.remaining).toBe("number");
});

test("details are fetched in pages of 10", async () => {
  const { gh, r } = client();
  await gh.issueDetails(Array.from({ length: 23 }, (_, i) => `I_${i}`));
  expect(r.requests.map((x) => x.variables.ids.length)).toEqual([10, 10, 3]);
});

test("HTTP 502 is a transient error; a GraphQL NOT_FOUND is permanent", async () => {
  const mk = (res: () => Response) => new GraphQLGitHub({ token: "t", repo: "a/b", repoId: "R", projectId: "P", fetch: (async () => res()) as unknown as typeof fetch });
  const e1 = await mk(() => new Response("bad gateway", { status: 502 })).searchAssigned("repo:a/b is:issue is:open assignee:x").catch((e) => e);
  expect(e1.permanent).toBe(false);
  const e2 = await mk(() => new Response(JSON.stringify({ errors: [{ type: "NOT_FOUND", message: "Could not resolve" }] }))).viewerLogin().catch((e) => e);
  expect(e2.permanent).toBe(true);
  const e3 = await mk(() => new Response(JSON.stringify({ errors: [{ type: "RATE_LIMITED", message: "slow down" }] }))).searchAssigned("repo:a/b is:issue is:open assignee:x").catch((e) => e);
  expect(e3.permanent).toBe(false); expect(e3.rateLimited).toBe(true);
});

test("the recorded open Assigned page parses; its last page has no endCursor", async () => {
  const { gh } = client();
  const page = await gh.searchAssigned("repo:Tiago-0liveira/herdr-gh-sync-sandbox is:issue is:open assignee:Tiago-0liveira");
  expect(page.items.map((i) => i.number)).toEqual([32, 29, 20, 17, 12, 7, 6, 5, 2, 1]);
  const by = (n: number) => page.items.find((i) => i.number === n)!;
  expect(by(29)).toEqual({ nodeId: "I_kwDOV0Snes8AAAABgs_a3g", number: 29, updatedAt: "2026-11-20T09:11:08Z", closedAt: null, state: "OPEN", status: "In progress", onProject: true, repo: "Tiago-0liveira/herdr-gh-sync-sandbox", projects: ["PVT_kwHOAMdnz84BsVcV"] });
  expect(by(32).status).toBe("Backlog");
  expect(by(7).status).toBe("In review");
  expect(page.endCursor).toBeNull(); // hasNextPage is false
  for (const i of page.items) expect(i).toMatchObject({ state: "OPEN", closedAt: null, onProject: true, repo: "Tiago-0liveira/herdr-gh-sync-sandbox" });
});

test("the recorded closed Assigned page parses with closedAt and the last Status", async () => {
  const fx = await Bun.file(`${dir}Assigned-closed.json`).json();
  const f = (async () => new Response(JSON.stringify(fx.response), { status: 200 })) as unknown as typeof fetch;
  const gh = new GraphQLGitHub({ token: "t", repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV", fetch: f });
  const page = await gh.searchAssigned(fx.request.variables.query);
  expect(page.items).toEqual([
    { nodeId: "I_kwDOV0Snes8AAAABgs_PRA", number: 24, updatedAt: "2026-11-19T12:36:09Z", closedAt: "2026-11-19T12:36:09Z", state: "CLOSED", status: "Done", onProject: true, repo: "Tiago-0liveira/herdr-gh-sync-sandbox", projects: ["PVT_kwHOAMdnz84BsVcV"] },
    { nodeId: "I_kwDOV0Snes8AAAABgs-qWw", number: 10, updatedAt: "2026-11-23T14:04:14Z", closedAt: "2026-11-23T14:04:14Z", state: "CLOSED", status: "In review", onProject: true, repo: "Tiago-0liveira/herdr-gh-sync-sandbox", projects: ["PVT_kwHOAMdnz84BsVcV"] },
  ]);
  expect(page.endCursor).toBeNull();
});

test("an issue only on another project is onProject false with no Status; a page with more has an endCursor", async () => {
  const response = { data: { rateLimit: { cost: 1, remaining: 4999, limit: 5000, resetAt: "2026-11-30T09:00:00Z" }, search: {
    pageInfo: { hasNextPage: true, endCursor: "c1" },
    nodes: [
      { id: "I_9", number: 9, updatedAt: "2026-11-20T10:00:00Z", closedAt: null, state: "OPEN", repository: { nameWithOwner: "a/b" }, projectItems: { nodes: [{ project: { id: "PVT_other" }, fieldValueByName: { name: "Done" } }] } },
      { id: "I_8", number: 8, updatedAt: "2026-11-20T10:00:00Z", closedAt: null, state: "OPEN", repository: { nameWithOwner: "a/b" }, projectItems: { nodes: [] } },
      { id: "I_7", number: 7, updatedAt: "2026-11-20T10:00:00Z", closedAt: null, state: "OPEN", repository: { nameWithOwner: "a/b" }, projectItems: { nodes: [{ project: { id: "P" }, fieldValueByName: null }] } },
    ] } } };
  const gh = new GraphQLGitHub({ token: "t", repo: "a/b", repoId: "R", projectId: "P", fetch: (async () => new Response(JSON.stringify(response))) as unknown as typeof fetch });
  const page = await gh.searchAssigned("repo:a/b is:issue is:open assignee:x");
  expect(page.items.map((i) => [i.number, i.onProject, i.status])).toEqual([[9, false, null], [8, false, null], [7, true, null]]);
  expect(page.items.map((i) => i.projects)).toEqual([["PVT_other"], [], ["P"]]);
  expect(page.endCursor).toBe("c1");
});

test("the Assigned document pages at 100 and reads the Status by name", () => {
  expect(Q.Assigned).toContain("first: 100");
  expect(Q.Assigned).toContain('fieldValueByName(name: "Status")');
});
