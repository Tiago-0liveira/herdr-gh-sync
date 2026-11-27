import type { FieldMap, FieldName, GhIssue, IssueField, Json, Link } from "../shared/types.ts";
import { ISSUE_FIELDS, PROJECT_FIELDS } from "../shared/types.ts";

const SET_FIELDS: FieldName[] = ["labels", "assignees"];
const KEEP_EMPTY: FieldName[] = ["title", "body"];
const NUMBER_FIELDS: FieldName[] = ["Estimate"];

/** The canonical form of a field value, used for diffing and storing. */
export function normalize(field: FieldName, value: Json | undefined): Json {
  if (value === undefined) value = null;
  if (SET_FIELDS.includes(field)) {
    if (value === null) return [];
    if (!Array.isArray(value)) return [String(value)];
    return [...new Set(value.map(String))].sort();
  }
  if (NUMBER_FIELDS.includes(field)) {
    if (value === null || value === "") return null;
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "string") {
    const s = value.replace(/\r\n?/g, "\n");
    return s === "" && !KEEP_EMPTY.includes(field) ? null : s;
  }
  return value;
}

export function sameValue(field: FieldName, a: Json | undefined, b: Json | undefined): boolean {
  return JSON.stringify(normalize(field, a)) === JSON.stringify(normalize(field, b));
}

/** Every hub field of a GitHub snapshot, normalized, with null for what is unset. The body is GitHub's as it is. */
export function ghFieldMap(gh: GhIssue): FieldMap {
  const m: FieldMap = {};
  const issue: Record<IssueField, Json> = {
    title: gh.title, body: gh.body, state: gh.state, stateReason: gh.stateReason,
    labels: gh.labels, assignees: gh.assignees, milestone: gh.milestone, issueType: gh.issueType,
  };
  for (const f of ISSUE_FIELDS) m[f] = normalize(f, issue[f]);
  for (const f of PROJECT_FIELDS) m[f] = normalize(f, gh.projectFields[f] ?? null);
  return m;
}

export const linkKey = (l: Link) => `${l.kind}:${l.from}>${l.to}`;

/** relates_to has no direction: store it with from < to so both sides report the same link. */
export function canonLink(l: Link): Link {
  if (l.kind === "relates_to" && l.from > l.to) return { kind: l.kind, from: l.to, to: l.from };
  return { kind: l.kind, from: l.from, to: l.to };
}
