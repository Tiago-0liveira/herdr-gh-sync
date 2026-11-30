// The repo lookup for `hgs repos scan`: one GraphQL request for every repo (aliases), reads only.
import type { ErrorCause, LinkedProject } from "../shared/types.ts";
import { GitHubError } from "../shared/errors.ts";
import { LINKED_PROJECTS } from "./queries.ts";
import { causeOf, ghError } from "./errors.ts";
import { parseLinkedProjects } from "./graphql.ts";

const ENDPOINT = "https://api.github.com/graphql";
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface LookupResult {
  repo: string; readable: boolean; repoId: string | null; projects: LinkedProject[];
  error?: { cause: ErrorCause; message: string };
}
export interface Lookup { login: string; scopes: string[]; hasProjectScope: boolean; points: number; results: LookupResult[] }

/** The query: viewer, rateLimit and one aliased `repository` per repo (r0, r1, …) with its linked Projects. */
export function lookupQuery(repos: string[]): { query: string; variables: Record<string, string> } {
  const vars: string[] = [], parts: string[] = [], variables: Record<string, string> = {};
  repos.forEach((repo, i) => {
    const [owner, name] = repo.split("/") as [string, string];
    vars.push(`$o${i}: String!, $n${i}: String!`);
    variables[`o${i}`] = owner; variables[`n${i}`] = name;
    parts.push(`r${i}: repository(owner: $o${i}, name: $n${i}) { id nameWithOwner ${LINKED_PROJECTS} }`);
  });
  const head = vars.length ? `(${vars.join(", ")})` : "";
  return { query: `query Lookup${head} { rateLimit { cost remaining limit resetAt used } viewer { login }\n  ${parts.join("\n  ")} }`, variables };
}

/**
 * Who the token is, its scopes (from `x-oauth-scopes`), and per repo whether it can be read, its id and linked Projects.
 * A repo the login can't read → `readable: false`, cause no_access. A token without the project scope still reads repos:
 * their projects are empty with cause no_project_scope. A failure of the whole request throws a tagged GitHubError.
 */
export async function lookupRepos(o: { token: string; repos: string[]; fetch?: typeof fetch }): Promise<Lookup> {
  if (!o.token) throw ghError("no GitHub token", true, "not_logged_in");
  const repos = [...new Set(o.repos)];
  for (const r of repos) if (!REPO_RE.test(r)) throw new GitHubError(`not a GitHub repo: ${r}`, true);
  const { query, variables } = lookupQuery(repos);
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)(ENDPOINT, {
      method: "POST",
      headers: { authorization: `bearer ${o.token}`, "content-type": "application/json", "user-agent": "herdr-gh-sync" },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) {
    throw ghError(`network: Lookup: ${(e as Error).message}`, false, "unreachable");
  }
  if (res.status === 401) throw ghError("Lookup: GitHub token rejected (401)", false, "not_logged_in");
  if (res.status >= 500) throw ghError(`Lookup: GitHub ${res.status}`, false, "unreachable");
  let body: any;
  try { body = await res.json(); } catch { throw ghError(`Lookup: invalid JSON (${res.status})`, false, "unreachable"); }
  if (!body?.data) {
    const e = body?.errors?.[0];
    const msg = `Lookup: ${e?.type ?? ""} ${e?.message ?? `HTTP ${res.status}`}`.trim();
    throw ghError(msg, res.status < 500, causeOf(msg, e?.type));
  }
  const scopes = (res.headers.get("x-oauth-scopes") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const errors: any[] = body.errors ?? [];
  const results = repos.map((repo, i): LookupResult => {
    const alias = `r${i}`;
    const node = body.data[alias];
    const errs = errors.filter((e) => Array.isArray(e.path) && e.path[0] === alias);
    if (!node) {
      const e = errs[0];
      const message = e?.message ?? `no access to ${repo}`;
      const cause = e ? causeOf(message, e.type) : "no_access";
      return { repo, readable: false, repoId: null, projects: [], error: { cause: cause === "other" ? "no_access" : cause, message } };
    }
    const out: LookupResult = { repo, readable: true, repoId: node.id ?? null, projects: parseLinkedProjects(node.projectsV2) };
    const e = errs[0];
    if (e) out.error = { cause: causeOf(e.message ?? "", e.type), message: e.message ?? String(e.type) };
    return out;
  });
  return {
    login: body.data.viewer?.login ?? "",
    scopes,
    hasProjectScope: scopes.includes("project") || scopes.includes("read:project"),
    points: body.data.rateLimit?.cost ?? 0,
    results,
  };
}
