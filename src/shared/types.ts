// Core types shared by the hub, the sync worker and the CLI. No I/O here.

export const ISSUE_FIELDS = ["title", "body", "state", "stateReason", "labels", "assignees", "milestone", "issueType"] as const;
export const PROJECT_FIELDS = ["Status", "Priority", "Size", "Estimate", "Iteration", "Start date", "Target date", "Worker", "Created by"] as const;
export const ALL_FIELDS = [...ISSUE_FIELDS, ...PROJECT_FIELDS] as const;
export type IssueField = (typeof ISSUE_FIELDS)[number];
export type ProjectField = (typeof PROJECT_FIELDS)[number];
export type FieldName = IssueField | ProjectField;
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
export type FieldMap = Partial<Record<FieldName, Json>>;
export type IssueId = string; // "123" or "L-3"
export type Role = "read" | "write" | "admin";
export type ChangeState = "pending" | "pushed" | "failed";
export type SyncState = "synced" | "pending" | "conflict" | "error";
export type LinkKind = "parent" | "blocked_by" | "relates_to";
/** Node ids. parent: from = parent, to = child. blocked_by: from is blocked by to. relates_to: from relates to to. */
export interface Link { kind: LinkKind; from: string; to: string }
export type ChangeKind = FieldName | "link" | "comment" | "create" | "close";
export interface Change {
  id: number; issue: string; field: ChangeKind;
  value: Json; user: string; at: string; state: ChangeState; error?: string;
}

export const EVENT_TYPES = ["issue.updated", "issue.created", "comment.created", "comment.updated", "comment.deleted", "sync.state", "cycle", "needs_you"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
/** issue.* and comment.*: data = { issue: HubIssue, by: string | null }. cycle / sync.state: data = GET /sync body. needs_you: { user, ids }. */
export type HubEvent = { seq: number; type: EventType; data: Json };

export function isFieldName(s: string): s is FieldName {
  return (ALL_FIELDS as readonly string[]).includes(s);
}
export function isProjectField(s: string): s is ProjectField {
  return (PROJECT_FIELDS as readonly string[]).includes(s);
}

// ---- GitHub snapshot types (what a GitHubClient returns)

export interface GhComment { id: number; nodeId: string; author: string; body: string; createdAt: string; updatedAt: string }
export interface PrChecks { passed: number; failed: number; running: number; total: number }
/** A linked PR. Fields after `state` are optional: a PR saved before 23 Nov has none of them. */
export interface GhPr {
  number: number; url: string; title: string; state: "OPEN" | "MERGED" | "CLOSED";
  id?: string; draft?: boolean; review?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  /** reviewsOnHead: submitted reviews on the head commit by anyone but the PR's author. deciders: logins whose latest
   *  approve / request-changes review matches the decision, newest first. decidedOnHead: one of those is on the head. */
  reviewsOnHead?: number; deciders?: string[]; decidedOnHead?: boolean; headOid?: string | null; headAt?: string | null;
  checks?: PrChecks | null; failedChecks?: string[]; branch?: string | null;
}
export interface GhIssue {
  nodeId: string; number: number; repo: string; title: string; body: string;
  state: "OPEN" | "CLOSED"; stateReason: string | null; duplicateOf: string | null;
  author: string; createdAt: string; updatedAt: string;
  labels: string[]; assignees: string[]; milestone: string | null; issueType: string | null;
  itemId: string | null; itemArchived: boolean; projectFields: FieldMap;
  comments: GhComment[]; commentsEndCursor: string | null;
  links: Link[]; prs: GhPr[];
}
/** A repo label as GitHub gives it: color is 6-hex without "#". */
export interface RepoLabel { name: string; color: string; description: string | null }
export interface ProjectFieldOption { id: string; name: string; color: string }
export interface ProjectFieldDef { id: string; name: string; dataType: string; options: ProjectFieldOption[] }

// ---- Hub shapes (what the API returns; the pane displays these as they are)

export interface Claim { worker: string; owner: string; since: string; host: string | null; terminal: string | null }
export interface IssueSync {
  state: SyncState; matchedAt: string | null; pendingFields: FieldName[];
  conflicts: { field: FieldName; ghValue: Json; detectedAt: string; commentId: number | null }[];
  errors: { field: FieldName; message: string; attempts: number; firstFailedAt: string; nextTryAt: string | null; permanent: boolean }[];
}
export interface HubComment {
  id: number; ghId: number | null; author: string; hubUser: string | null; viaHub: boolean;
  state: "pending" | "posted"; deleted: boolean; body: string; createdAt: string; updatedAt: string;
}
export interface Step { id: string; label: string }
export interface Progress { step: string; label: string; index: number; total: number; round: number; at: string; by: string }
export interface HubIssue {
  id: IssueId; nodeId: string | null; number: number | null; itemId: string | null; version: number;
  fields: FieldMap; comments: HubComment[]; links: Link[]; prs: GhPr[];
  author: string; createdAt: string; updatedAt: string; statusChangedAt: string | null;
  claim: Claim | null; sync: IssueSync;
  progress: Progress | null;
  /** Set when the issue left the board (deleted, transferred out, removed from the Project); it stays in history. */
  gone?: string;
}
/** One change in an issue's history, as GET /issues/:id's `timeline` carries it (oldest first).
 *  `by` is the hub user, or null for a change pulled from GitHub. */
export interface TimelineEvent { at: string; by: string | null; source: "hub" | "github"; field: string; from: Json; to: Json }

export interface SyncStatus {
  repo: string; project: string;
  lastCycle: { startedAt: string; finishedAt: string; durationMs: number; points: number; pulled: number; pushed: number } | null;
  nextCycleAt: string | null; running: boolean; queueLength: number;
  /** The last 12 cycles, newest first. */
  recent: { at: string; durationMs: number; points: number; pushed: number; pulled: number }[];
  cycleIntervalS: number;
  errors: { issue: string; field: string; message: string }[];
  budget: { remaining: number; limit: number; resetAt: string } | null;
  paused: { since: string; reason: "budget" | "unreachable"; banner: string } | null;
}
export interface CycleReport {
  startedAt: string; finishedAt: string; pulled: number; pushed: number; held: number; failed: number;
  conflicts: number; points: number; paused?: "budget" | "unreachable"; planned?: string[];
}

// ---- Read-only hub

/** One row of the assigned-issues search: enough to decide what to detail, who left and where it sits. */
export interface ListedIssue {
  nodeId: string; number: number; updatedAt: string; closedAt: string | null;
  state: "OPEN" | "CLOSED"; status: string | null; onProject: boolean; repo: string;
}
/** The Needs you flag: when it was first raised, by whom, and the asker's terminal. */
export interface NeedsYou { at: string; by: string; host: string | null; terminal: string | null }
