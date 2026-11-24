import { test, expect } from "bun:test";
import { GraphQLGitHub } from "../../src/sync/graphql.ts";
import { itemsQuery, searchSince } from "../../src/sync/github.ts";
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

test("details of #1 parse to an epic with 4 sub-issues and Status In progress", async () => {
  const { gh } = client();
  const issues = await gh.issueDetails([node("epic")]);
  const epic = issues.find((i) => i.number === 1)!;
  expect(epic.labels).toEqual(["epic"]);
  expect(epic.links.filter((l) => l.kind === "parent" && l.from === epic.nodeId)).toHaveLength(4);
  expect(epic.projectFields.Status).toBe("In progress");
  expect(epic.projectFields.Estimate).toBe(21);
  expect(epic.projectFields.Iteration).toBe("Sprint 1");
  expect(epic.projectFields["Start date"]).toBe("2026-11-09");
  expect(epic.itemId).toBe((state as any)["item:epic"]);
  expect(epic.repo).toBe("Tiago-0liveira/herdr-gh-sync-sandbox");
  expect(epic.comments).toHaveLength(2);
  expect(epic.comments[0]!.id).toBe((state as any)["comment:0"]);
  expect(epic.projectFields).not.toHaveProperty("Title");
});

test("#9 body keeps its CRLF in GhIssue and normalizes in the FieldMap", async () => {
  const { gh } = client();
  const i = (await gh.issueDetails([node("wordcount")])).find((x) => x.number === 9)!;
  expect(i.body).toContain("\r\n");
  expect(ghFieldMap(i).body).not.toContain("\r");
  expect(i.links).toContainEqual({ kind: "parent", from: node("s-helpers"), to: node("wordcount") });
  expect(i.links.filter((l) => l.kind === "relates_to")).toHaveLength(1);
});

test("#26 is CLOSED with stateReason DUPLICATE and duplicateOf the node id of #22", async () => {
  const { gh } = client();
  const i = (await gh.issueDetails([node("dup-ascii")])).find((x) => x.number === 26)!;
  expect(i.state).toBe("CLOSED");
  expect(i.stateReason).toBe("DUPLICATE");
  expect(i.duplicateOf).toBe(node("bug-ascii"));
});

test("project fields include Status with Backlog, Ready, In progress, In review, Done in board order", async () => {
  const { gh } = client();
  const fields = await gh.projectFields();
  const status = fields.find((f) => f.name === "Status")!;
  expect(status.options.map((o) => o.name)).toEqual(["Backlog", "Ready", "In progress", "In review", "Done"]);
  expect(status.options[0]!.color).toBe("GREEN");
  expect(fields.find((f) => f.name === "Iteration")!.options.map((o) => o.name)).toEqual(["Sprint 1", "Sprint 2", "Sprint 3"]);
  expect(fields.map((f) => f.name)).not.toContain("Worker");
});

test("each response's rateLimit.cost is added to pointsUsed", async () => {
  const { gh } = client();
  await gh.projectFields();
  await gh.listItems({ query: "updated:>=2026-11-18" });
  await gh.searchIssues("2026-11-18T00:00:00Z");
  expect(gh.pointsUsed()).toBe(3);
});

test("items query string for last pull 2026-11-19T00:05Z is updated:>=2026-11-18", async () => {
  expect(itemsQuery("2026-11-19T00:05:00Z")).toBe("updated:>=2026-11-18");
  const { gh, r } = client();
  const page = await gh.listItems({ query: itemsQuery("2026-11-19T00:05:00Z") });
  expect(r.requests[0]!.variables.query).toBe("updated:>=2026-11-18");
  expect(page.items).toHaveLength(32);
  expect(page.items[0]).toEqual({ itemId: (state as any)["item:epic"], issueNodeId: node("epic"), updatedAt: expect.any(String), assignees: null }); // recorded before the field: unknown
});

test("search query string is repo:<repo> is:issue updated:>=<last pull − 10 min>", async () => {
  expect(searchSince("2026-11-19T00:05:00Z")).toBe("2026-11-18T23:55:00Z");
  const { gh, r } = client();
  const s = await gh.searchIssues(searchSince("2026-11-19T00:05:00Z"));
  expect(r.requests[0]!.variables.query).toBe("repo:Tiago-0liveira/herdr-gh-sync-sandbox is:issue updated:>=2026-11-18T23:55:00Z");
  expect(s.items).toHaveLength(32);
});

test("assignable users, labels and milestones parse", async () => {
  const { gh } = client();
  expect(await gh.assignableUsers()).toEqual(["Tiago-0liveira"]);
  const m = await gh.repoMeta();
  expect(m.milestones).toEqual(["v0.1", "v0.2"]);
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

test("setProjectField resolves the option id and sends one mutation", async () => {
  const requests: any[] = [];
  const f = (async (_u: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body));
    requests.push(body);
    const op = /(?:query|mutation)\s+(\w+)/.exec(body.query)![1]!;
    if (op === "ProjectFields") return new Response(JSON.stringify((await Bun.file(`${dir}ProjectFields.json`).json()).response));
    return new Response(JSON.stringify({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: "x" } } } }));
  }) as unknown as typeof fetch;
  const gh = new GraphQLGitHub({ token: "t", repo: "Tiago-0liveira/herdr-gh-sync-sandbox", repoId: "R_kgDOV0Sneg", projectId: "PVT_kwHOAMdnz84BsVcV", fetch: f });
  await gh.setProjectField("PVTI_x", "Status", "Done");
  const m = requests.at(-1);
  expect(m.query).toContain("mutation SetField");
  expect(m.variables.value.singleSelectOptionId).toBeString();
  expect(m.variables.field).toBe((state as any)["field:Status"]);
  const err = await gh.setProjectField("PVTI_x", "Status", "Doing").catch((e) => e);
  expect(err.permanent).toBe(true);
});

test("HTTP 502 is a transient error; a GraphQL NOT_FOUND is permanent", async () => {
  const mk = (res: () => Response) => new GraphQLGitHub({ token: "t", repo: "a/b", repoId: "R", projectId: "P", fetch: (async () => res()) as unknown as typeof fetch });
  const e1 = await mk(() => new Response("bad gateway", { status: 502 })).listItems({}).catch((e) => e);
  expect(e1.permanent).toBe(false);
  const e2 = await mk(() => new Response(JSON.stringify({ errors: [{ type: "NOT_FOUND", message: "Could not resolve" }] }))).reopenIssue("I_x").catch((e) => e);
  expect(e2.permanent).toBe(true);
  const e3 = await mk(() => new Response(JSON.stringify({ errors: [{ type: "RATE_LIMITED", message: "slow down" }] }))).listItems({}).catch((e) => e);
  expect(e3.permanent).toBe(false); expect(e3.rateLimited).toBe(true);
});

test("pull request status parses", async () => {
  const { parsePr } = await import("../../src/sync/graphql.ts");
  const fixture = await Bun.file(`${dir}PullStatus.json`).json();
  const [a, b] = fixture.response.data.nodes.map(parsePr);
  expect(a).toMatchObject({ id: "PR_kwDOV0Sneg33", number: 33, state: "OPEN", draft: false, review: "CHANGES_REQUESTED", reviewsOnHead: 1, deciders: ["alex"], decidedOnHead: true, headOid: "aaa", headAt: "2026-11-23T09:46:00Z",
    checks: { passed: 3, failed: 2, running: 0, total: 5 }, failedChecks: ["lint", "test (bun)"], branch: "10-cli-parse-arguments" });
  expect(b).toMatchObject({ number: 35, draft: true, review: null, reviewsOnHead: 0, deciders: [], decidedOnHead: false, checks: null, failedChecks: [] });
});

test("sparse pull request", async () => {
  const { parsePr } = await import("../../src/sync/graphql.ts");
  expect(parsePr({ number: 1, url: "u", title: "t", state: "MERGED" })).toEqual(expect.objectContaining({ number: 1, state: "MERGED", reviewsOnHead: 0, checks: null }));
  expect(() => parsePr({ number: 2, url: "u", title: "t", state: "OPEN", headRefOid: "x", reviews: { nodes: [{ state: "APPROVED", author: null, commit: null }] } })).not.toThrow();
  expect(parsePr({ number: 3, url: "u", title: "t", state: "OPEN", headRefOid: "x", reviews: { nodes: [{ state: "COMMENTED", author: null, commit: { oid: "x" } }] } })).toMatchObject({ reviewsOnHead: 1, deciders: [], decidedOnHead: false });
});

test("the issue fragment selects the PR fields", async () => {
  const { ISSUE_FRAGMENT, PR_FIELDS } = await import("../../src/sync/queries.ts");
  expect(PR_FIELDS).toContain("reviewDecision");
  expect(ISSUE_FRAGMENT).toContain(PR_FIELDS);
});

test("recorded details without the new PR fields still parse", async () => {
  const { gh } = client();
  const issues = await gh.issueDetails([node("epic")]);
  for (const i of issues) for (const p of i.prs) expect(p).toMatchObject({ number: expect.any(Number), state: expect.any(String) });
});

const rv = (state: string, login: string | null, oid: string, at: string) => ({ state, submittedAt: at, author: login ? { login } : null, commit: { oid } });
const prWith = (decision: string | null, reviews: unknown[]) => ({ number: 9, url: "u", title: "t", state: "OPEN", author: { login: "tiago" }, reviewDecision: decision, headRefOid: "head", reviews: { nodes: reviews } });

test("review credit: approved on an old commit, the PR's author commented on the head", async () => {
  const { parsePr } = await import("../../src/sync/graphql.ts");
  const p = parsePr(prWith("APPROVED", [rv("APPROVED", "alex", "old", "2026-11-23T09:00:00Z"), rv("COMMENTED", "tiago", "head", "2026-11-23T10:00:00Z")]));
  expect(p).toMatchObject({ reviewsOnHead: 0, deciders: ["alex"], decidedOnHead: false });
});

test("review credit: a non-author comment on the head counts but does not decide; an approval on the head decides", async () => {
  const { parsePr } = await import("../../src/sync/graphql.ts");
  const old = rv("APPROVED", "alex", "old", "2026-11-23T09:00:00Z");
  expect(parsePr(prWith("APPROVED", [old, rv("COMMENTED", "ana", "head", "2026-11-23T10:00:00Z")]))).toMatchObject({ reviewsOnHead: 1, deciders: ["alex"], decidedOnHead: false });
  expect(parsePr(prWith("APPROVED", [old, rv("APPROVED", "ana", "head", "2026-11-23T10:00:00Z")]))).toMatchObject({ reviewsOnHead: 1, deciders: ["ana", "alex"], decidedOnHead: true });
  // A reviewer's latest decision is what counts: alex approved, then asked for changes.
  const flip = parsePr(prWith("CHANGES_REQUESTED", [old, rv("CHANGES_REQUESTED", "alex", "head", "2026-11-23T11:00:00Z"), rv("APPROVED", "ana", "old", "2026-11-23T08:00:00Z")]));
  expect(flip).toMatchObject({ deciders: ["alex"], decidedOnHead: true, reviewsOnHead: 1 });
  expect(parsePr(prWith(null, [old]))).toMatchObject({ deciders: [], decidedOnHead: false });
  expect(parsePr(prWith("APPROVED", [rv("APPROVED", "tiago", "head", "2026-11-23T10:00:00Z")]))).toMatchObject({ reviewsOnHead: 0, deciders: [], decidedOnHead: false });
});

test("PR_FIELDS selects the PR's author", async () => {
  const { PR_FIELDS } = await import("../../src/sync/queries.ts");
  expect(PR_FIELDS).toMatch(/title author \{ login \} state/);
});

test("more checks than were read: the unread ones count as running", async () => {
  const { parsePr } = await import("../../src/sync/graphql.ts");
  const nodes = Array.from({ length: 50 }, (_, i) => ({ __typename: "CheckRun", name: `c${i}`, status: "COMPLETED", conclusion: i < 2 ? "FAILURE" : "SUCCESS" }));
  const p = parsePr({ number: 1, url: "u", title: "t", state: "OPEN", commits: { nodes: [{ commit: { oid: "a", statusCheckRollup: { contexts: { totalCount: 60, nodes } } } }] } });
  expect(p.checks).toEqual({ passed: 48, failed: 2, running: 10, total: 60 });
});

test("pull status is read in chunks of 50 ids; unknown ids are left out", async () => {
  const sizes: number[] = [];
  const f = (async (_u: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body));
    sizes.push(body.variables.ids.length);
    const nodes = body.variables.ids.map((id: string) => (id === "gone" ? null : { id, number: 1, url: "u", title: "t", state: "OPEN" }));
    return new Response(JSON.stringify({ data: { rateLimit: { cost: 1, remaining: 4000, limit: 5000, resetAt: "x" }, nodes } }));
  }) as unknown as typeof fetch;
  const gh = new GraphQLGitHub({ token: "t", repo: "a/b", repoId: "R", projectId: "P", fetch: f });
  const ids = [...Array.from({ length: 119 }, (_, i) => `PR_${i}`), "gone"];
  const out = await gh.pullStatus(ids);
  expect(sizes).toEqual([50, 50, 20]);
  expect(out).toHaveLength(119);
  expect(gh.pointsUsed()).toBe(3);
});

test("Items and Search select and parse each issue's assignees (missing → null)", async () => {
  expect(Q.Items).toContain("assignees(first: 20) { nodes { login } }");
  expect(Q.Search).toContain("assignees(first: 20) { nodes { login } }");
  const rate = { cost: 1, remaining: 4999, limit: 5000, resetAt: "2026-11-24T12:00:00Z" };
  const mk = (data: unknown) => new GraphQLGitHub({ token: "t", repo: "a/b", repoId: "R", projectId: "P",
    fetch: (async () => new Response(JSON.stringify({ data: { rateLimit: rate, ...(data as object) } }))) as unknown as typeof fetch });
  const items = await mk({ node: { items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
    { id: "PVTI_1", updatedAt: "2026-11-24T10:00:00Z", isArchived: false, content: { __typename: "Issue", id: "I_1", updatedAt: "2026-11-24T10:00:00Z", assignees: { nodes: [{ login: "a" }] } } },
    { id: "PVTI_2", updatedAt: "2026-11-24T10:00:00Z", isArchived: false, content: { __typename: "Issue", id: "I_2", updatedAt: "2026-11-24T10:00:00Z" } },
  ] } } }).listItems({});
  expect(items.items.map((i) => i.assignees)).toEqual([["a"], null]);
  const search = await mk({ search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
    { id: "I_1", number: 1, updatedAt: "2026-11-24T10:00:00Z", assignees: { nodes: [{ login: "a" }, { login: "b" }] } },
    { id: "I_2", number: 2, updatedAt: "2026-11-24T10:00:00Z" },
  ] } }).searchIssues("2026-11-24T00:00:00Z");
  expect(search.items).toEqual([{ nodeId: "I_1", assignees: ["a", "b"] }, { nodeId: "I_2", assignees: null }]);
});
