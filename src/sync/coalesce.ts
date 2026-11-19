import type { Change, ChangeKind, FieldName, Json } from "../shared/types.ts";
import { isFieldName } from "../shared/types.ts";
import { normalize, sameValue } from "./fields.ts";

export interface Push { issue: string; field: ChangeKind; value: Json; changeIds: number[] }

/**
 * Pending changes → pushes. Field changes coalesce per (issue, field) to the latest value and drop out
 * when back at base (reported through onDropped). create/close/link/comment pass through as their own pushes.
 * Output: creates first, then the rest by first change id.
 */
export function coalesce(pending: Change[], base: (issue: string, field: FieldName) => Json, onDropped?: (ids: number[]) => void): Push[] {
  const sorted = [...pending].sort((a, b) => a.id - b.id);
  const creates: Push[] = [], rest: Push[] = [];
  const byField = new Map<string, Push>();
  for (const c of sorted) {
    if (c.field === "create") { creates.push({ issue: c.issue, field: c.field, value: c.value, changeIds: [c.id] }); continue; }
    if (!isFieldName(c.field)) { rest.push({ issue: c.issue, field: c.field, value: c.value, changeIds: [c.id] }); continue; }
    const key = `${c.issue}\u0000${c.field}`;
    const p = byField.get(key);
    if (p) { p.value = normalize(c.field, c.value); p.changeIds.push(c.id); }
    else { const np: Push = { issue: c.issue, field: c.field, value: normalize(c.field, c.value), changeIds: [c.id] }; byField.set(key, np); rest.push(np); }
  }
  const kept = rest.filter((p) => {
    if (!isFieldName(p.field)) return true;
    if (!sameValue(p.field, p.value, base(p.issue, p.field))) return true;
    onDropped?.(p.changeIds);
    return false;
  });
  return [...creates, ...kept];
}
