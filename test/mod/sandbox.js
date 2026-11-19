// The sandbox seed (test/fixtures/github/sandbox-seed.json) as the hub serves it: HubIssue[] and /meta.
import seed from "../fixtures/github/sandbox-seed.json";

export const SANDBOX_META = {
  me: { name: "Tiago-0liveira", role: "admin", owner: "Tiago-0liveira", needsYou: [] },
  repo: seed.repo, project: seed.project,
  fields: seed.fields.map((f) => ({ name: f.name, dataType: f.dataType, options: (f.options ?? []).map((o) => ({ name: o.name, color: o.color })) })),
  assignable: seed.assignable, labels: seed.labels, milestones: seed.milestones,
};

export function sandboxIssues() {
  return seed.issues.map((g) => ({
    id: String(g.number), nodeId: g.nodeId, number: g.number, itemId: g.itemId, version: 1,
    fields: { title: g.title, body: g.body, state: g.state, stateReason: g.stateReason, labels: g.labels, assignees: g.assignees, milestone: g.milestone, issueType: g.issueType, ...g.projectFields },
    comments: [], links: g.links, prs: g.prs ?? [], author: g.author, createdAt: g.createdAt, updatedAt: g.updatedAt,
    statusChangedAt: null, claim: null,
    sync: { state: "synced", matchedAt: "2026-11-19T12:00:00Z", pendingFields: [], conflicts: [], errors: [] },
  }));
}
