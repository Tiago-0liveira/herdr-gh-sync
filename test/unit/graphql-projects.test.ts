import { test, expect, describe } from "bun:test";
import { GraphQLGitHub } from "../../src/sync/graphql.ts";
import { classifyError, causeOf } from "../../src/sync/errors.ts";
import { GitHubError } from "../../src/shared/errors.ts";
import { lookupRepos, lookupQuery } from "../../src/sync/lookup.ts";

const dir = new URL("../fixtures/github/", import.meta.url).pathname;
const SANDBOX = "Tiago-0liveira/herdr-gh-sync-sandbox";
const PROJECT = "PVT_kwHOAMdnz84BsVcV";
/** Recorded: a repo name that doesn't exist under the author's account (the login can't read it). */
const MISSING = "Tiago-0liveira/hgs-no-such-repo";

/** Replays fixtures by operation name; `map` renames an operation to another fixture file. */
function replay(map: Record<string, string> = {}, status = 200) {
  const requests: { op: string; variables: any; query: string; auth: string | null }[] = [];
  const f = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body));
    const op = /query\s+(\w+)/.exec(body.query)![1]!;
    requests.push({ op, variables: body.variables, query: body.query, auth: new Headers(init!.headers).get("authorization") });
    const fx = await Bun.file(`${dir}${map[op] ?? op}.json`).json();
    return new Response(JSON.stringify(fx.response), { status, headers: { "content-type": "application/json", ...(fx.responseHeaders ?? {}) } });
  }) as unknown as typeof fetch;
  return { fetch: f, requests };
}
const at = new Date("2026-11-30T07:30:00Z");
const client = (projectId: string | null, r = replay(), repo = SANDBOX) =>
  ({ r, gh: new GraphQLGitHub({ token: "t", repo, repoId: null, projectId, fetch: r.fetch, now: () => at }) });

describe("running without a Project", () => {
  test("projectFields costs nothing and returns no fields", async () => {
    const { gh, r } = client(null);
    expect(await gh.projectFields()).toEqual([]);
    expect(r.requests).toHaveLength(0);
  });
  test("the listing has no Status and reads only which Projects each issue is on", async () => {
    const { gh, r } = client(null);
    const out = await gh.searchAssigned(`repo:${SANDBOX} is:issue is:open assignee:Tiago-0liveira`);
    expect(r.requests[0]!.op).toBe("AssignedNoStatus");
    expect(r.requests[0]!.query).not.toContain("fieldValueByName");
    expect(out.items.length).toBeGreaterThan(0);
    for (const i of out.items) { expect(i.status).toBeNull(); expect(i.onProject).toBe(false); expect(i.projects).toEqual([PROJECT]); }
  });
  test("repo meta reads labels only and has no project", async () => {
    const { gh, r } = client(null, replay({ RepoLabels: "RepoMeta" }));
    const m = await gh.repoMeta();
    expect(r.requests[0]!.op).toBe("RepoLabels");
    expect(r.requests[0]!.variables).toEqual({ owner: "Tiago-0liveira", name: "herdr-gh-sync-sandbox" });
    expect(m.labels.length).toBeGreaterThan(0);
    expect(m.project).toBeNull();
  });
  test("useProject switches at once: the next listing carries Status", async () => {
    const { gh, r } = client(null);
    gh.useProject(PROJECT);
    const out = await gh.searchAssigned(`repo:${SANDBOX} is:issue is:open assignee:Tiago-0liveira`);
    expect(r.requests[0]!.op).toBe("Assigned");
    expect(out.items.some((i) => i.status !== null)).toBe(true);
    expect(out.items.every((i) => i.projects!.includes(PROJECT))).toBe(true);
  });
});

describe("linked Projects and the account reading", () => {
  test("repoInfo reads the repo id and its linked Projects with Status options", async () => {
    const { gh } = client(PROJECT);
    const info = await gh.repoInfo();
    expect(info.repoId).toBe("R_kgDOV0Sneg");
    expect(info.projects).toEqual([{ id: PROJECT, number: 5, title: "herdr-gh-sync sandbox", statusOptions: [
      { name: "Backlog", color: "GREEN" }, { name: "Ready", color: "BLUE" }, { name: "In progress", color: "YELLOW" },
      { name: "In review", color: "PURPLE" }, { name: "Done", color: "ORANGE" }] }]);
    expect(gh.pointsUsed()).toBe(1);
  });
  test("lastRate is the newest reading any response carried, with when it was taken; no call", async () => {
    const { gh, r } = client(PROJECT);
    expect(gh.lastRate()).toBeNull();
    await gh.repoInfo();
    expect(gh.lastRate()).toEqual({ limit: 5000, used: 8, remaining: 4992, resetAt: "2026-11-30T18:48:24Z", at: at.toISOString() });
    expect(r.requests).toHaveLength(1);
  });
  test("a reading without `used` falls back to limit − remaining", async () => {
    const { gh } = client(PROJECT);
    await gh.assignableUsers();
    expect(gh.lastRate()!.used).toBe(gh.lastRate()!.limit - gh.lastRate()!.remaining);
  });
});

describe("error causes", () => {
  test("a repo the login can't read → no_access", async () => {
    const { gh } = client(PROJECT, replay({ RepoInfo: "RepoInfo-noaccess" }), MISSING);
    const e = await gh.repoInfo().catch((x) => x);
    expect(e).toBeInstanceOf(GitHubError);
    expect(classifyError(e).cause).toBe("no_access");
  });
  test("a token without the project scope → no_project_scope", async () => {
    const { gh } = client(PROJECT, replay({ RepoInfo: "RepoInfo-noscope" }));
    expect(classifyError(await gh.repoInfo().catch((x) => x)).cause).toBe("no_project_scope");
  });
  test("401 → not_logged_in; network and 5xx → unreachable", async () => {
    const r401 = replay({}, 401);
    expect(classifyError(await client(PROJECT, r401).gh.repoInfo().catch((x) => x)).cause).toBe("not_logged_in");
    expect(classifyError(await client(PROJECT, replay({}, 502)).gh.repoInfo().catch((x) => x)).cause).toBe("unreachable");
    const down = new GraphQLGitHub({ token: "t", repo: SANDBOX, repoId: null, projectId: null, fetch: (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch });
    expect(classifyError(await down.repoInfo().catch((x) => x)).cause).toBe("unreachable");
  });
  test("a 403 without rate-limit signs (SSO, policy) → no_access, not rate limited; with them → rate limited", async () => {
    const forbid = (headers: Record<string, string>, text: string) => new GraphQLGitHub({ token: "t", repo: SANDBOX, repoId: null, projectId: null,
      fetch: (async () => new Response(text, { status: 403, headers })) as unknown as typeof fetch });
    const sso = await forbid({}, "Resource protected by organization SAML enforcement.").repoInfo().catch((x) => x);
    expect(classifyError(sso).cause).toBe("no_access");
    expect((sso as GitHubError).rateLimited).toBe(false);
    const limited = await forbid({ "x-ratelimit-remaining": "0" }, "API rate limit exceeded").repoInfo().catch((x) => x);
    expect((limited as GitHubError).rateLimited).toBe(true);
    const secondary = await forbid({ "retry-after": "60" }, "You have exceeded a secondary rate limit").repoInfo().catch((x) => x);
    expect((secondary as GitHubError).rateLimited).toBe(true);
  });
  test("untagged errors are classified by message", () => {
    expect(classifyError(new GitHubError("network failure in searchAssigned", false)).cause).toBe("unreachable");
    expect(classifyError(new GitHubError("permanent failure in x", true)).cause).toBe("other");
    expect(classifyError(new Error("no GitHub token: set GH_TOKEN")).cause).toBe("not_logged_in");
    expect(causeOf("The 'projectsV2' field requires one of the following scopes: ['read:project']", "INSUFFICIENT_SCOPES")).toBe("no_project_scope");
    // a missing scope other than project (repo, read:org): adding the project scope wouldn't help
    expect(causeOf("The 'repository' field requires one of the following scopes: ['repo']", "INSUFFICIENT_SCOPES")).toBe("no_access");
    expect(causeOf("Your token has not been granted the required scopes: ['read:org']")).toBe("no_access");
    expect(causeOf("The listed users and repositories cannot be searched")).toBe("no_access");
  });
});

describe("lookupRepos", () => {
  test("one request for every repo, aliased; readable, ids, Projects, scopes and points", async () => {
    const r = replay();
    const out = await lookupRepos({ token: "tok", repos: [SANDBOX, MISSING], fetch: r.fetch });
    expect(r.requests).toHaveLength(1);
    expect(r.requests[0]!.auth).toBe("bearer tok");
    expect(r.requests[0]!.variables).toEqual({ o0: "Tiago-0liveira", n0: "herdr-gh-sync-sandbox", o1: "Tiago-0liveira", n1: "hgs-no-such-repo" });
    expect(out.login).toBe("Tiago-0liveira");
    expect(out.scopes).toEqual(["gist", "project", "read:org", "repo", "workflow"]);
    expect(out.hasProjectScope).toBe(true);
    expect(out.points).toBe(1);
    expect(out.results.map((x) => [x.repo, x.readable, x.repoId, x.projects.length])).toEqual([
      [SANDBOX, true, "R_kgDOV0Sneg", 1], [MISSING, false, null, 0]]);
    expect(out.results[0]!.projects[0]!.statusOptions[1]).toEqual({ name: "Ready", color: "BLUE" });
    expect(out.results[0]!.error).toBeUndefined();
    expect(out.results[1]!.error!.cause).toBe("no_access");
  });
  test("without the project scope: repos still read, Projects empty with no_project_scope", async () => {
    const out = await lookupRepos({ token: "tok", repos: [SANDBOX], fetch: replay({ Lookup: "Lookup-noscope" }).fetch });
    expect(out.hasProjectScope).toBe(false);
    expect(out.results[0]).toMatchObject({ readable: true, repoId: "R_kgDOV0Sneg", projects: [], error: { cause: "no_project_scope" } });
  });
  test("no token or a rejected token → not_logged_in; the query is a query", async () => {
    expect(classifyError(await lookupRepos({ token: "", repos: [SANDBOX] }).catch((x) => x)).cause).toBe("not_logged_in");
    expect(classifyError(await lookupRepos({ token: "t", repos: [SANDBOX], fetch: replay({}, 401).fetch }).catch((x) => x)).cause).toBe("not_logged_in");
    expect(lookupQuery(["a/b"]).query).toMatch(/^query Lookup\(\$o0: String!, \$n0: String!\)/);
  });
});

describe("rate-limit cache", () => {
  test("a cached reading isn't used once its resetAt has passed", async () => {
    let now = new Date("2026-11-30T10:55:00Z"), requests = 0;
    const fetchFn = (async () => {
      requests++;
      const resetAt = requests === 1 ? "2026-11-30T11:00:00Z" : "2026-11-30T12:00:00Z";
      return Response.json({ data: { rateLimit: { limit: 5000, cost: 1, remaining: requests === 1 ? 100 : 5000, used: 0, resetAt } } });
    }) as unknown as typeof fetch;
    const gh = new GraphQLGitHub({ token: "t", repo: SANDBOX, repoId: null, projectId: null, fetch: fetchFn, now: () => now });
    expect((await gh.rateLimit()).remaining).toBe(100);
    now = new Date("2026-11-30T10:58:00Z");
    expect((await gh.rateLimit()).remaining).toBe(100); // cached, same hour
    expect(requests).toBe(1);
    now = new Date("2026-11-30T11:00:30Z");
    expect((await gh.rateLimit()).remaining).toBe(5000); // the hour reset: read again
    expect(requests).toBe(2);
  });
});
