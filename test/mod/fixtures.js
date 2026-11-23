// Small builders for mod tests: HubIssue and /meta shapes as the hub returns them.
export const STATUS_OPTIONS = [
  { name: "Backlog", color: "GREEN" }, { name: "Ready", color: "BLUE" }, { name: "In progress", color: "YELLOW" },
  { name: "In review", color: "PURPLE" }, { name: "Done", color: "ORANGE" },
];
export const META = {
  me: { name: "tiago", role: "admin", owner: "tiago" },
  repo: "o/hgs-sandbox", project: { title: "hgs-sandbox", number: 5, url: "https://github.com/users/o/projects/5" },
  fields: [
    { name: "Status", dataType: "SINGLE_SELECT", options: STATUS_OPTIONS },
    { name: "Priority", dataType: "SINGLE_SELECT", options: [{ name: "P0", color: "RED" }, { name: "P1", color: "ORANGE" }, { name: "P2", color: "GRAY" }] },
    { name: "Size", dataType: "SINGLE_SELECT", options: ["XS", "S", "M", "L", "XL"].map((name) => ({ name, color: "GRAY" })) },
    { name: "Estimate", dataType: "NUMBER", options: [] },
    { name: "Worker", dataType: "TEXT", options: [] },
  ],
  assignable: ["tiago", "alex"], labels: ["bug", "chore", "enhancement"], milestones: ["v0.1"],
};

export function hubIssue(n, o = {}) {
  const { fields, sync, ...rest } = o;
  return {
    id: String(n), nodeId: `I_${n}`, number: typeof n === "number" ? n : null, itemId: `PVTI_${n}`, version: 1,
    fields: { title: `Issue ${n}`, body: `Body ${n}`, state: "OPEN", labels: [], assignees: [], milestone: null, Status: "Backlog", Priority: null, Size: null, Worker: null, ...fields },
    comments: [], links: [], prs: [], author: "tiago", createdAt: "2026-11-19T08:00:00Z", updatedAt: "2026-11-19T08:00:00Z",
    statusChangedAt: null, claim: null,
    sync: { state: "synced", matchedAt: "2026-11-19T12:00:00Z", pendingFields: [], conflicts: [], errors: [], ...sync },
    ...rest,
  };
}
