import type { Push } from "./coalesce.ts";

export const GUARD_LIMIT = 20;

/** Destructive = closing an issue (issue deletes and Project removals are found by reconcile, which has its own guard). */
export function isDestructive(p: Push): boolean {
  return p.field === "close" || (p.field === "state" && p.value === "CLOSED");
}

/** Holds the whole destructive group when it has more than `limit` pushes, unless forced. */
export function applyGuard(pushes: Push[], opts: { force: boolean; limit?: number }): { send: Push[]; held: Push[] } {
  const limit = opts.limit ?? GUARD_LIMIT;
  const destructive = pushes.filter(isDestructive);
  if (opts.force || destructive.length <= limit) return { send: pushes, held: [] };
  return { send: pushes.filter((p) => !isDestructive(p)), held: destructive };
}
