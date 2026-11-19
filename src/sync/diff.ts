import type { FieldMap, FieldName, Json } from "../shared/types.ts";
import { normalize, sameValue } from "./fields.ts";

export type FieldDecision = "none" | "pull" | "push" | "settle" | "conflict";

export function diffField(field: FieldName, base: Json | undefined, hub: Json | undefined, gh: Json | undefined): FieldDecision {
  const hubChanged = !sameValue(field, base, hub);
  const ghChanged = !sameValue(field, base, gh);
  if (!hubChanged && !ghChanged) return "none";
  if (!hubChanged) return "pull";
  if (!ghChanged) return "push";
  return sameValue(field, hub, gh) ? "settle" : "conflict";
}

export interface IssueDiff {
  pull: FieldMap; push: FieldMap; settle: FieldName[];
  conflicts: { field: FieldName; hub: Json; gh: Json }[];
}

/** Three-way diff over every field present on any side. A conflict's field is also in push (hub wins). */
export function diffIssue(base: FieldMap, hub: FieldMap, gh: FieldMap): IssueDiff {
  const out: IssueDiff = { pull: {}, push: {}, settle: [], conflicts: [] };
  const fields = new Set([...Object.keys(base), ...Object.keys(hub), ...Object.keys(gh)] as FieldName[]);
  for (const f of fields) {
    const d = diffField(f, base[f], hub[f], gh[f]);
    if (d === "pull") out.pull[f] = normalize(f, gh[f]);
    else if (d === "push") out.push[f] = normalize(f, hub[f]);
    else if (d === "settle") out.settle.push(f);
    else if (d === "conflict") {
      out.conflicts.push({ field: f, hub: normalize(f, hub[f]), gh: normalize(f, gh[f]) });
      out.push[f] = normalize(f, hub[f]);
    }
  }
  return out;
}
