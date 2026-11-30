import { GitHubError } from "../shared/errors.ts";
import type { ErrorCause } from "../shared/types.ts";

/** A GitHubError tagged with why it happened (kept in the standard `cause` property). */
export function ghError(message: string, permanent: boolean, cause: ErrorCause, rateLimited = false): GitHubError {
  const e = new GitHubError(message, permanent, rateLimited);
  (e as Error).cause = cause;
  return e;
}

const CAUSES: readonly ErrorCause[] = ["no_access", "no_project_scope", "not_logged_in", "unreachable", "other"];

/** The cause of a failed GitHub read: the tag when the client set one, else from the message. */
export function classifyError(e: unknown): { cause: ErrorCause; message: string } {
  const message = e instanceof Error ? e.message : String(e);
  const tag = e instanceof Error ? (e as Error).cause : undefined;
  if (typeof tag === "string" && (CAUSES as readonly string[]).includes(tag)) return { cause: tag as ErrorCause, message };
  return { cause: causeOf(message), message };
}

/** GitHub error type (GraphQL `errors[].type`) or message → cause. */
export function causeOf(text: string, type?: string): ErrorCause {
  if (type === "INSUFFICIENT_SCOPES" || /INSUFFICIENT_SCOPES|\bscopes?\b/i.test(text)) return "no_project_scope";
  if (type === "NOT_FOUND" || type === "FORBIDDEN" || /NOT_FOUND|Could not resolve to a Repository|cannot be searched|no access/i.test(text)) return "no_access";
  if (/\b401\b|token rejected|bad credentials|no GitHub token/i.test(text)) return "not_logged_in";
  if (/network|unreachable|GitHub 5\d\d|ECONN|timed? ?out/i.test(text)) return "unreachable";
  return "other";
}
