// Core types shared by the hub, the sync worker and the CLI. No I/O here.

export const ISSUE_FIELDS = ["title", "body", "state", "stateReason", "labels", "assignees"] as const;
/** The only Project field the hub reads: Status, from the assigned-issues search. */
export const PROJECT_FIELDS = ["Status"] as const;
export const ALL_FIELDS = [...ISSUE_FIELDS, ...PROJECT_FIELDS] as const;
export type IssueField = (typeof ISSUE_FIELDS)[number];
export type ProjectField = (typeof PROJECT_FIELDS)[number];
export type FieldName = IssueField | ProjectField;
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
export type FieldMap = Partial<Record<FieldName, Json>>;
export type IssueId = string; // "123" or "L-3"
export type Role = "read" | "write" | "admin";
export type LinkKind = "parent" | "blocked_by" | "relates_to";
/** Node ids. parent: from = parent, to = child. blocked_by: from is blocked by to. relates_to: from relates to to.
 *  The numbers, when GitHub gave them, let an end outside the hub's scope render as #n. */
export interface Link { kind: LinkKind; from: string; to: string; fromNumber?: number; toNumber?: number }

export const EVENT_TYPES = ["issue.updated", "issue.created", "comment.created", "comment.updated", "comment.deleted", "sync.state", "cycle", "needs_you", "note", "hub.state", "snapshot.required"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
/** snapshot.required: data = { reason: "import" | "project" }: the store changed under every client (the first import,
 *  or the fetch after a Project switch); reload the snapshot and /meta. Also sent without seq when a replay can't be served.
 *  issue.* and comment.*: data = { issue: HubIssue, by: string | null }. cycle / sync.state / hub.state: data = GET /sync body. needs_you and note: { issue: HubIssue, by: string | null } (by null: the cycle cleared a flag when the issue closed). */
export type HubEvent = { seq: number; type: EventType; data: Json };

export function isFieldName(s: string): s is FieldName {
  return (ALL_FIELDS as readonly string[]).includes(s);
}
export function isProjectField(s: string): s is ProjectField {
  return (PROJECT_FIELDS as readonly string[]).includes(s);
}

// ---- GitHub snapshot types (what a GitHubClient returns)

export interface GhComment { id: number; nodeId: string; author: string; body: string; createdAt: string; updatedAt: string }
/** A details read of one issue. Status isn't here: it comes from the search row (ListedIssue). */
export interface GhIssue {
  nodeId: string; number: number; repo: string; title: string; body: string;
  state: "OPEN" | "CLOSED"; stateReason: string | null;
  author: string; createdAt: string; updatedAt: string; closedAt: string | null;
  labels: string[]; assignees: string[]; links: Link[];
  comments: GhComment[]; commentsEndCursor: string | null;
}
/** A repo label as GitHub gives it: color is 6-hex without "#". */
export interface RepoLabel { name: string; color: string; description: string | null }
export interface ProjectFieldOption { id: string; name: string; color: string }
export interface ProjectFieldDef { id: string; name: string; dataType: string; options: ProjectFieldOption[] }

// ---- Hub shapes (what the API returns; the pane displays these as they are)

export interface Claim { worker: string; owner: string; since: string; host: string | null; terminal: string | null }
export type NoteKind = "note" | "question" | "answer";
/** local: a hub-only note (never on GitHub). kind: what a local note is. options: a question's choices, else null. */
export interface HubComment {
  id: number; ghId: number | null; author: string; body: string; createdAt: string; updatedAt: string;
  deleted: boolean; local: boolean; kind: NoteKind | null; options: string[] | null;
}
export interface Step { id: string; label: string }
export interface Progress { step: string; label: string; index: number; total: number; round: number; at: string; by: string }
export interface HubIssue {
  id: IssueId; nodeId: string | null; number: number | null; version: number;
  fields: FieldMap; comments: HubComment[]; links: Link[];
  author: string; createdAt: string; updatedAt: string; closedAt: string | null; statusChangedAt: string | null;
  claim: Claim | null;
  progress: Progress | null;
  /** The Needs you flag, or null. */
  needsYou: NeedsYou | null;
  /** Set when the issue left the scope (unassigned, transferred, deleted) or, on its last event, aged out of Archive. */
  gone?: string;
}
/** One change in an issue's history, as GET /issues/:id's `timeline` carries it (oldest first).
 *  `by` is the hub user, or null for a change pulled from GitHub. */
export interface TimelineEvent { at: string; by: string | null; source: "hub" | "github"; field: string; from: Json; to: Json }

export type HubStateName = "starting" | "live" | "asleep" | "waking" | "paused" | "error";
export type ErrorCause = "no_access" | "no_project_scope" | "not_logged_in" | "unreachable" | "other";
/** A Project as the registry and GET /sync name it (number/title may be unknown for a migrated hub). */
export interface ProjectRef { id: string; number: number | null; title: string | null }
export interface StatusOption { name: string; color: string }
/** A Project linked to the repo, with its Status options. */
export interface LinkedProject { id: string; number: number; title: string; statusOptions: StatusOption[] }
/** The newest rateLimit reading (the whole account) and when it was taken. */
export interface AccountReading { limit: number; used: number; remaining: number; resetAt: string; at: string }
export interface FetchLogEntry { at: string; points: number }
export interface PointsSummary { thisHour: number; today: number; byHour: number[]; avgPerFetch: number | null }

export interface SyncStatus {
  repo: string;
  lastCycle: { startedAt: string; finishedAt: string; durationMs: number; points: number; pulled: number } | null;
  nextCycleAt: string | null; running: boolean;
  /** The last 12 cycles, newest first. */
  recent: { at: string; durationMs: number; points: number; pulled: number }[];
  cycleIntervalS: number;
  budget: { remaining: number; limit: number; resetAt: string } | null;
  paused: { since: string; reason: "budget" | "unreachable"; banner: string } | null;
  // ---- per-repo hubs (spec §2)
  state: HubStateName; stateSince: string;
  error: { cause: ErrorCause; message: string } | null;
  lastActionAt: string | null; sleepsAt: string | null; herdrOpen: boolean; pausedUntil: string | null;
  account: AccountReading | null;
  points: PointsSummary;
  /** The Project the hub reads now: chosen, the only linked one, "none", or null (several linked, none chosen). */
  project: ProjectRef | "none" | null;
  projects: (LinkedProject & { held: number })[];
}
/** pulled: issues created or changed. gone: issues that left the scope. expired: closed issues purged after ARCHIVE_DAYS. */
export interface CycleReport {
  startedAt: string; finishedAt: string; pulled: number; gone: number; expired: number; points: number; paused?: "budget" | "unreachable";
  /** Why a paused-unreachable cycle stopped. */
  error?: { cause: ErrorCause; message: string };
}

// ---- Read-only hub

/** One row of the assigned-issues search: enough to decide what to detail, who left and where it sits. */
export interface ListedIssue {
  nodeId: string; number: number; updatedAt: string; closedAt: string | null;
  state: "OPEN" | "CLOSED"; status: string | null; onProject: boolean; repo: string;
  /** Ids of every Project the issue has an item on (for projects[].held). Absent in older callers = unknown. */
  projects?: string[];
}
/** The Needs you flag: when it was first raised, by whom, and the asker's terminal. */
export interface NeedsYou { at: string; by: string; host: string | null; terminal: string | null }
