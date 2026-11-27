// The sandbox seed (test/fixtures/github/sandbox-seed.json) as the hub serves it: HubIssue[] and /meta.
import seed from "../fixtures/github/sandbox-seed.json";

export const SANDBOX_META = {
  me: { name: "Tiago-0liveira", role: "admin", owner: "Tiago-0liveira", needsYou: [] },
  repo: seed.repo, project: seed.project,
  fields: seed.fields.filter((f) => f.name === "Status").map((f) => ({ name: f.name, dataType: f.dataType, options: (f.options ?? []).map((o) => ({ name: o.name, color: o.color })) })),
  assignable: seed.assignable, labels: seed.labels,
};

/** HubIssue v3: Status is the only Project field read; no sync state, PRs or item id. */
export function sandboxIssues() {
  return seed.issues.map((g) => ({
    id: String(g.number), nodeId: g.nodeId, number: g.number, version: 1,
    fields: { title: g.title, body: g.body, state: g.state, stateReason: g.stateReason, labels: g.labels, assignees: g.assignees, Status: g.projectFields?.Status ?? null },
    comments: [], links: g.links, author: g.author, createdAt: g.createdAt, updatedAt: g.updatedAt, closedAt: null,
    statusChangedAt: null, claim: null, progress: null, needsYou: null,
  }));
}
