// GraphQL documents. Every query selects rateLimit so its cost is counted. Operation names are what the
// recorded fixtures are keyed by (test/fixtures/github/<OperationName>.json).

const RATE = "rateLimit { cost remaining limit resetAt used }";
/** A repo's linked Projects (first 20), each with its Status options. */
export const LINKED_PROJECTS = `projectsV2(first: 20) { nodes { id number title
    field(name: "Status") { ... on ProjectV2SingleSelectField { options { name color } } } } }`;
/** The details read: the issue, its comments (pages past 100 via MoreComments) and its native links, read-only.
 *  Each link end carries its number so an end outside the hub's scope can render as #n. Status comes from Assigned. */
export const ISSUE_FRAGMENT = `
fragment HubIssue on Issue {
  id number title body state stateReason(enableDuplicate: true) createdAt updatedAt closedAt
  repository { nameWithOwner }
  author { login }
  labels(first: 50) { nodes { name } }
  assignees(first: 20) { nodes { login } }
  parent { id number }
  subIssues(first: 50) { nodes { id number } }
  blockedBy(first: 50) { nodes { id number } }
  blocking(first: 50) { nodes { id number } }
  relatesTo(first: 50) { nodes { id number } }
  comments(first: 100) { pageInfo { hasNextPage endCursor } nodes { databaseId id author { login } body createdAt updatedAt } }
}`;

export const Q = {
  RateLimit: `query RateLimit { ${RATE} viewer { login } }`,
  Viewer: `query Viewer { ${RATE} viewer { login } }`,
  ProjectFields: `query ProjectFields($project: ID!) { ${RATE}
  node(id: $project) { ... on ProjectV2 { title number url
    fields(first: 50) { nodes {
      __typename
      ... on ProjectV2FieldCommon { id name dataType }
      ... on ProjectV2SingleSelectField { options { id name color } }
      ... on ProjectV2IterationField { configuration { iterations { id title startDate } completedIterations { id title startDate } } }
    } } } } }`,
  RepoMeta: `query RepoMeta($owner: String!, $name: String!, $project: ID!) { ${RATE}
  repository(owner: $owner, name: $name) {
    labels(first: 100) { nodes { id name color description } }
  }
  node(id: $project) { ... on ProjectV2 { title number url } } }`,
  /** Labels only: a hub that runs without a Project. */
  RepoLabels: `query RepoLabels($owner: String!, $name: String!) { ${RATE}
  repository(owner: $owner, name: $name) { labels(first: 100) { nodes { id name color description } } } }`,
  /** The repo's id and linked Projects: at start, and hourly while no Project is chosen. */
  RepoInfo: `query RepoInfo($owner: String!, $name: String!) { ${RATE}
  repository(owner: $owner, name: $name) { id nameWithOwner ${LINKED_PROJECTS} } }`,
  AssignableUsers: `query AssignableUsers($owner: String!, $name: String!) { ${RATE}
  repository(owner: $owner, name: $name) { assignableUsers(first: 100) { nodes { id login } } } }`,
  /** The hub's whole list: one search for open (or recently closed) issues assigned to the hub user, with the Project Status. */
  Assigned: `query Assigned($query: String!, $after: String) { ${RATE}
  search(type: ISSUE, first: 100, after: $after, query: $query) { pageInfo { hasNextPage endCursor }
    nodes { ... on Issue { id number updatedAt closedAt state repository { nameWithOwner }
      projectItems(first: 10, includeArchived: true) { nodes { project { id }
        fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } } } }`,
  /** The same list for a hub without a Project: no Status, only which Projects each issue is on. */
  AssignedNoStatus: `query AssignedNoStatus($query: String!, $after: String) { ${RATE}
  search(type: ISSUE, first: 100, after: $after, query: $query) { pageInfo { hasNextPage endCursor }
    nodes { ... on Issue { id number updatedAt closedAt state repository { nameWithOwner }
      projectItems(first: 10, includeArchived: true) { nodes { project { id } } } } } } }`,
  Details: `query Details($ids: [ID!]!) { ${RATE} nodes(ids: $ids) { ... on Issue { ...HubIssue } } }
${ISSUE_FRAGMENT}`,
  MoreComments: `query MoreComments($id: ID!, $after: String) { ${RATE}
  node(id: $id) { ... on Issue { comments(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
    nodes { databaseId id author { login } body createdAt updatedAt } } } } }`,
} as const;

/** The operation name of a document: "query Details(...)" → "Details". */
export function operationName(doc: string): string {
  return /(?:query|mutation)\s+(\w+)/.exec(doc)?.[1] ?? "anonymous";
}
