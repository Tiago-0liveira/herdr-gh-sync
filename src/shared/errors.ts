import type { HubIssue } from "./types.ts";

export class StaleVersionError extends Error {
  constructor(public current: HubIssue) { super("stale version"); this.name = "StaleVersionError"; }
}
export class ForbiddenError extends Error {
  constructor(message = "forbidden") { super(message); this.name = "ForbiddenError"; }
}
export class ScopeError extends Error {
  constructor(message: string) { super(message); this.name = "ScopeError"; }
}
export class ValidationError extends Error {
  constructor(message: string, public details: Record<string, unknown> = {}) { super(message); this.name = "ValidationError"; }
}
/** The request is valid but the issue is in the wrong state for it (not Ready, not claimed). */
export class StateError extends Error {
  constructor(message: string, public details: Record<string, unknown> = {}) { super(message); this.name = "StateError"; }
}
export class NotFoundError extends Error {
  constructor(message = "not found") { super(message); this.name = "NotFoundError"; }
}
/** A GitHub call failure. permanent: retrying will not help (unknown option, unknown user, 404). */
export class GitHubError extends Error {
  constructor(message: string, public permanent: boolean, public rateLimited = false) { super(message); this.name = "GitHubError"; }
}
/** Something is already running (e.g. a sync cycle). */
export class BusyError extends Error {
  constructor(message: string) { super(message); this.name = "BusyError"; }
}
/** A hub API error as a client sees it. */
export class HttpError extends Error {
  constructor(public status: number, public body: Record<string, unknown>) { super(String(body.error ?? `HTTP ${status}`)); this.name = "HttpError"; }
}
/** Bad command-line usage. */
export class UsageError extends Error {
  constructor(message: string) { super(message); this.name = "UsageError"; }
}
