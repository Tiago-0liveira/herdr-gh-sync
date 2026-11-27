// Records raw GraphQL responses from the sandbox into test/fixtures/github/. Read-only: queries only,
// never a mutation. Budget: ≤ 15 points. Usage: GH_TOKEN=$(gh auth token) bun scripts/record-fixtures.ts [--only RepoMeta]
import { Q, operationName } from "../src/sync/queries.ts";
import { assignedQuery, closedSince } from "../src/sync/plan.ts";
import state from "../sandbox/state.json";

const token = process.env.GH_TOKEN;
if (!token) throw new Error("GH_TOKEN is required");
const REPO = "Tiago-0liveira/herdr-gh-sync-sandbox";
const PROJECT = "PVT_kwHOAMdnz84BsVcV";
if ((state as any).repo.full !== REPO || (state as any).project.id !== PROJECT) throw new Error("state.json is not the sandbox");
const [owner, name] = REPO.split("/") as [string, string];
const out = new URL("../test/fixtures/github/", import.meta.url).pathname;

async function run(doc: string, variables: Record<string, unknown>, file = operationName(doc)) {
  if (/^\s*mutation/.test(doc)) throw new Error("record-fixtures is read-only");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST", headers: { authorization: `bearer ${token}`, "content-type": "application/json", "user-agent": "herdr-gh-sync-fixtures" },
    body: JSON.stringify({ query: doc, variables }),
  });
  const body = (await res.json()) as any;
  if (body.errors) console.error(file, JSON.stringify(body.errors));
  await Bun.write(`${out}${file}.json`, JSON.stringify({ request: { operationName: operationName(doc), variables }, response: body }, null, 1) + "\n");
  console.log(file, "cost", body.data?.rateLimit?.cost, "remaining", body.data?.rateLimit?.remaining);
  return body;
}

const node = (key: string) => (state as any)[`issue:${key}`].node as string;
// `--only RepoMeta` re-records one query (1 point, no before/after budget reads).
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
if (only === "RepoMeta") { await run(Q.RepoMeta, { owner, name, project: PROJECT }); process.exit(0); }
if (only) throw new Error(`--only supports RepoMeta, not ${only}`);
const rl = (await run(Q.RateLimit, {}, "RateLimit")).data;
const before = rl.rateLimit.remaining as number, login = rl.viewer.login as string;
await run(Q.ProjectFields, { project: PROJECT });
await run(Q.Assigned, { query: assignedQuery(REPO, login, { state: "open" }), after: null });
await run(Q.Assigned, { query: assignedQuery(REPO, login, { state: "closed", since: closedSince(null, new Date()) }), after: null }, "Assigned-closed");
await run(Q.Details, { ids: [node("epic"), node("wordcount"), node("bug-ascii"), node("dup-ascii")] });
await run(Q.AssignableUsers, { owner, name });
await run(Q.RepoMeta, { owner, name, project: PROJECT });
const after = (await run(Q.RateLimit, {}, "RateLimit-after")).data.rateLimit.remaining as number;
console.log(`rateLimit.remaining before ${before}, after ${after}: ${before - after} points used`);
