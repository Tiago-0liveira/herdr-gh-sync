// GraphQL documents. Every query selects rateLimit so its cost is counted. Operation names are what the
// recorded fixtures are keyed by (test/fixtures/github/<OperationName>.json).

const RATE = "rateLimit { cost remaining limit resetAt }";
/** On the two list reads, so the hub can skip the details of issues outside its assignee scope (GitHub allows 10). */
const ASSIGNEES = "assignees(first: 20) { nodes { login } }";

/** What the hub reads per linked PR: state, draft, review and checks (checked against GitHub on 23 Nov). */
export const PR_FIELDS = `id number url title author { login } state isDraft reviewDecision headRefName headRefOid
    reviews(last: 30) { nodes { state submittedAt author { login } commit { oid } } }
    commits(last: 1) { nodes { commit { oid committedDate statusCheckRollup { contexts(first: 50) { totalCount nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }`;

export const ISSUE_FRAGMENT = `
fragment HubIssue on Issue {
  id number title body state stateReason(enableDuplicate: true) createdAt updatedAt
  repository { nameWithOwner }
  author { login }
  duplicateOf { id }
  labels(first: 50) { nodes { name } }
  assignees(first: 20) { nodes { login } }
  milestone { title }
  issueType { name }
  parent { id }
  subIssues(first: 50) { nodes { id } }
  blockedBy(first: 50) { nodes { id } }
  blocking(first: 50) { nodes { id } }
  relatesTo(first: 50) { nodes { id } }
  closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes { ${PR_FIELDS} } }
  comments(first: 100) { pageInfo { hasNextPage endCursor } nodes { databaseId id author { login } body createdAt updatedAt } }
  projectItems(first: 10, includeArchived: true) {
    nodes {
      id isArchived project { id }
      fieldValues(first: 30) {
        nodes {
          __typename
          ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } }
          ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { name } } }
          ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { name } } }
          ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { name } } }
          ... on ProjectV2ItemFieldIterationValue { title field { ... on ProjectV2FieldCommon { name } } }
        }
      }
    }
  }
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
    milestones(first: 50, states: [OPEN, CLOSED]) { nodes { id title } }
  }
  node(id: $project) { ... on ProjectV2 { title number url } } }`,
  AssignableUsers: `query AssignableUsers($owner: String!, $name: String!) { ${RATE}
  repository(owner: $owner, name: $name) { assignableUsers(first: 100) { nodes { id login } } } }`,
  Items: `query Items($project: ID!, $query: String, $after: String) { ${RATE}
  node(id: $project) { ... on ProjectV2 {
    items(first: 100, after: $after, query: $query) { pageInfo { hasNextPage endCursor }
      nodes { id updatedAt isArchived content { __typename ... on Issue { id updatedAt ${ASSIGNEES} } } } } } } }`,
  Search: `query Search($query: String!, $after: String) { ${RATE}
  search(type: ISSUE, first: 50, after: $after, query: $query) { pageInfo { hasNextPage endCursor }
    nodes { ... on Issue { id number updatedAt ${ASSIGNEES} } } } }`,
  Details: `query Details($ids: [ID!]!) { ${RATE} nodes(ids: $ids) { ... on Issue { ...HubIssue } } }
${ISSUE_FRAGMENT}`,
  PullStatus: `query PullStatus($ids: [ID!]!) { ${RATE} nodes(ids: $ids) { ... on PullRequest { ${PR_FIELDS} } } }`,
  MoreComments: `query MoreComments($id: ID!, $after: String) { ${RATE}
  node(id: $id) { ... on Issue { comments(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
    nodes { databaseId id author { login } body createdAt updatedAt } } } } }`,
  RecentIssues: `query RecentIssues($owner: String!, $name: String!, $n: Int!) { ${RATE}
  repository(owner: $owner, name: $name) { issues(first: $n, orderBy: { field: CREATED_AT, direction: DESC }) {
    nodes { id number body author { login } } } } }`,
} as const;

export const M = {
  CreateIssue: `mutation CreateIssue($repo: ID!, $title: String!, $body: String) {
  createIssue(input: { repositoryId: $repo, title: $title, body: $body }) { issue { id number } } }`,
  UpdateIssue: `mutation UpdateIssue($input: UpdateIssueInput!) { updateIssue(input: $input) { issue { id } } }`,
  CloseIssue: `mutation CloseIssue($id: ID!, $reason: IssueClosedStateReason, $dup: ID) {
  closeIssue(input: { issueId: $id, stateReason: $reason, duplicateIssueId: $dup }) { issue { id } } }`,
  ReopenIssue: `mutation ReopenIssue($id: ID!) { reopenIssue(input: { issueId: $id }) { issue { id } } }`,
  AddToProject: `mutation AddToProject($project: ID!, $content: ID!) {
  addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } } }`,
  SetField: `mutation SetField($project: ID!, $item: ID!, $field: ID!, $value: ProjectV2FieldValue!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: $value }) { projectV2Item { id } } }`,
  ClearField: `mutation ClearField($project: ID!, $item: ID!, $field: ID!) {
  clearProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field }) { projectV2Item { id } } }`,
  AddComment: `mutation AddComment($id: ID!, $body: String!) {
  addComment(input: { subjectId: $id, body: $body }) { commentEdge { node { id databaseId } } } }`,
  UpdateComment: `mutation UpdateComment($id: ID!, $body: String!) { updateIssueComment(input: { id: $id, body: $body }) { issueComment { id } } }`,
  DeleteComment: `mutation DeleteComment($id: ID!) { deleteIssueComment(input: { id: $id }) { clientMutationId } }`,
  AddSubIssue: `mutation AddSubIssue($a: ID!, $b: ID!) { addSubIssue(input: { issueId: $a, subIssueId: $b }) { issue { id } } }`,
  RemoveSubIssue: `mutation RemoveSubIssue($a: ID!, $b: ID!) { removeSubIssue(input: { issueId: $a, subIssueId: $b }) { issue { id } } }`,
  AddBlockedBy: `mutation AddBlockedBy($a: ID!, $b: ID!) { addBlockedBy(input: { issueId: $a, blockingIssueId: $b }) { clientMutationId } }`,
  RemoveBlockedBy: `mutation RemoveBlockedBy($a: ID!, $b: ID!) { removeBlockedBy(input: { issueId: $a, blockingIssueId: $b }) { clientMutationId } }`,
  AddRelatesTo: `mutation AddRelatesTo($a: ID!, $b: ID!) { addRelatesTo(input: { issueId: $a, relatedIssueId: $b }) { clientMutationId } }`,
  RemoveRelatesTo: `mutation RemoveRelatesTo($a: ID!, $b: ID!) { removeRelatesTo(input: { issueId: $a, relatedIssueId: $b }) { clientMutationId } }`,
  CreateTextField: `mutation CreateTextField($project: ID!, $name: String!) {
  createProjectV2Field(input: { projectId: $project, dataType: TEXT, name: $name }) { projectV2Field { ... on ProjectV2FieldCommon { id name dataType } } } }`,
} as const;

/** The operation name of a document: "query Details(...)" → "Details". */
export function operationName(doc: string): string {
  return /(?:query|mutation)\s+(\w+)/.exec(doc)?.[1] ?? "anonymous";
}
