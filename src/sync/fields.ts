import type { FieldMap, FieldName, GhIssue, IssueField, Json, Link } from "../shared/types.ts";
import { ISSUE_FIELDS } from "../shared/types.ts";

const SET_FIELDS: FieldName[] = ["labels", "assignees"];
const KEEP_EMPTY: FieldName[] = ["title", "body"];

/** The canonical form of a field value, used for diffing and storing. */
export function normalize(field: FieldName, value: Json | undefined): Json {
  if (value === undefined) value = null;
  if (SET_FIELDS.includes(field)) {
    if (value === null) return [];
    if (!Array.isArray(value)) return [String(value)];
    return [...new Set(value.map(String))].sort();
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

/** Every hub field of a details read plus the search row's Status, normalized, with null for what is unset. */
export function ghFieldMap(gh: GhIssue, status: string | null = null): FieldMap {
  const m: FieldMap = {};
  const issue: Record<IssueField, Json> = {
    title: gh.title, body: gh.body, state: gh.state, stateReason: gh.stateReason, labels: gh.labels, assignees: gh.assignees,
  };
  for (const f of ISSUE_FIELDS) m[f] = normalize(f, issue[f]);
  m.Status = normalize("Status", status);
  return m;
}

export const linkKey = (l: Link) => `${l.kind}:${l.from}>${l.to}`;

/** relates_to has no direction: store it with from < to (numbers follow their ends) so both sides report the same link. */
export function canonLink(l: Link): Link {
  const swap = l.kind === "relates_to" && l.from > l.to;
  const [from, to, fromNumber, toNumber] = swap ? [l.to, l.from, l.toNumber, l.fromNumber] : [l.from, l.to, l.fromNumber, l.toNumber];
  const out: Link = { kind: l.kind, from, to };
  if (typeof fromNumber === "number") out.fromNumber = fromNumber;
  if (typeof toNumber === "number") out.toNumber = toNumber;
  return out;
}
