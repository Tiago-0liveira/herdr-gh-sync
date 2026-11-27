// Small builders for mod tests: HubIssue (v3) and /meta shapes as the hub returns them.
export const STATUS_OPTIONS = [
  { name: "Backlog", color: "GREEN" }, { name: "Ready", color: "BLUE" }, { name: "In progress", color: "YELLOW" },
  { name: "In review", color: "PURPLE" }, { name: "Done", color: "ORANGE" },
];
export const META = {
  me: { name: "tiago", role: "admin", owner: "tiago" },
  repo: "o/hgs-sandbox", project: { title: "hgs-sandbox", number: 5, url: "https://github.com/users/o/projects/5" },
  fields: [{ name: "Status", dataType: "SINGLE_SELECT", options: STATUS_OPTIONS }],
  assignable: ["tiago", "alex"], labels: ["bug", "chore", "enhancement"],
};

/** A HubIssue as GET /issues returns it since schema v3: no sync state, PRs or Project item id. */
export function hubIssue(n, o = {}) {
  const { fields, ...rest } = o;
  return {
    id: String(n), nodeId: `I_${n}`, number: typeof n === "number" ? n : null, version: 1,
    fields: { title: `Issue ${n}`, body: `Body ${n}`, state: "OPEN", labels: [], assignees: [], Status: "Backlog", Worker: null, ...fields },
    comments: [], links: [], author: "tiago", createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z",
    closedAt: null, statusChangedAt: null, claim: null, progress: null, needsYou: null,
    ...rest,
  };
}

/** A comment as the hub returns it: GitHub's (local false, kind null) unless told otherwise. */
export function hubComment(id, o = {}) {
  return { id, ghId: o.local ? null : id + 1000, author: "alex", body: `Comment ${id}`, createdAt: "2026-11-19T09:00:00Z", updatedAt: "2026-11-19T09:00:00Z", deleted: false, local: false, kind: null, options: null, ...o };
}
