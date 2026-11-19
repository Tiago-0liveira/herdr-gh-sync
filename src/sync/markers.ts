import type { FieldName, Json } from "../shared/types.ts";

const ISSUE_RE = /<!-- hub:(L-\d+) -->/;
const COMMENT_RE = /<!-- hub:c(\d+) -->/;
const ANY_RE = /\s*<!-- hub:(?:L-\d+|c\d+) -->/g;

export const issueMarker = (localId: string) => `<!-- hub:${localId} -->`;

export function withIssueMarker(body: string, localId: string): string {
  const m = issueMarker(localId);
  if (body.includes(m)) return body;
  return body === "" ? m : `${body}\n\n${m}`;
}

export function findIssueMarker(body: string): string | null {
  return ISSUE_RE.exec(body)?.[1] ?? null;
}

const PREFIX_RE = /^\*\*@([^ *]+) via hub(?: \(([^)]+)\))?:\*\* /;

/** `login` is a GitHub login (a person, or a machine token's owner); `via` names the machine/agent when an agent wrote it. */
export const hubComment = (login: string, body: string, commentId: number, via?: string) =>
  `**@${login} via hub${via ? ` (${via})` : ""}:** ${body}\n\n<!-- hub:c${commentId} -->`;

export function parseHubPrefix(body: string): { login: string; via: string | null } | null {
  const m = PREFIX_RE.exec(body);
  return m ? { login: m[1]!, via: m[2] ?? null } : null;
}

export const stripHubPrefix = (body: string) => body.replace(PREFIX_RE, "");

export function findCommentMarker(body: string): number | null {
  const m = COMMENT_RE.exec(body);
  return m ? Number(m[1]) : null;
}

/** What the hub stores and shows. */
export const stripMarkers = (body: string) => body.replace(ANY_RE, "");

function show(v: Json): string {
  if (v === null || v === "" || (Array.isArray(v) && v.length === 0)) return "(empty)";
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ");
  return typeof v === "string" ? v : JSON.stringify(v);
}

export function conflictComment(conflicts: { field: FieldName; gh: Json }[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const c of conflicts) {
    if (seen.has(c.field)) continue;
    seen.add(c.field);
    lines.push(`- **${c.field}:** ${show(c.gh)}`);
  }
  return ["Overwritten by hub; GitHub had:", ...lines].join("\n");
}
