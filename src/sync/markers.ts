import type { FieldName, Json } from "../shared/types.ts";

const ISSUE_RE = /<!-- hub:(L-\d+) -->/;
const COMMENT_RE = /<!-- hub:c(\d+) -->/;
const ANY_RE = /(\n\n)?<!-- hub:(?:L-\d+|c\d+) -->/g;

export const issueMarker = (localId: string) => `<!-- hub:${localId} -->`;

export function withIssueMarker(body: string, localId: string): string {
  const m = issueMarker(localId);
  if (body.includes(m)) return body;
  return body === "" ? m : `${body}\n\n${m}`;
}

export function findIssueMarker(body: string): string | null {
  return ISSUE_RE.exec(body)?.[1] ?? null;
}

export const hubComment = (user: string, body: string, commentId: number) =>
  `**@${user} via hub:** ${body}\n\n<!-- hub:c${commentId} -->`;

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
