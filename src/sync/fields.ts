import type { FieldName, Json } from "../shared/types.ts";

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
