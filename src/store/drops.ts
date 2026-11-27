// What the v3 migration drops: the unpushed work of the old write path, summarised for the log and stderr. Pure.

export interface DropInput {
  changes: { id: number; issue: string; field: string }[]; comments: { id: number; issue: string }[];
  localIssues: string[]; conflicts: { issue: string; field: string }[];
}
export interface DropSummary {
  counts: { changes: number; comments: number; localIssues: number; conflicts: number };
  ids: { changes: number[]; comments: number[]; localIssues: string[]; conflicts: string[] };
  text: string;
}

const byStr = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

export function dropSummary(d: DropInput): DropSummary {
  const ids = {
    changes: d.changes.map((c) => c.id).sort((a, b) => a - b),
    comments: d.comments.map((c) => c.id).sort((a, b) => a - b),
    localIssues: [...d.localIssues].sort(byStr),
    conflicts: d.conflicts.map((c) => `${c.issue}/${c.field}`).sort(byStr),
  };
  const counts = { changes: ids.changes.length, comments: ids.comments.length, localIssues: ids.localIssues.length, conflicts: ids.conflicts.length };
  const part = (n: number, noun: string, list: (string | number)[]) => `${n} ${noun}${n === 1 ? "" : "s"} [${list.join(", ")}]`;
  const parts = [
    counts.changes ? part(counts.changes, "change", ids.changes) : "",
    counts.comments ? part(counts.comments, "comment", ids.comments) : "",
    counts.localIssues ? part(counts.localIssues, "local issue", ids.localIssues) : "",
    counts.conflicts ? part(counts.conflicts, "conflict", ids.conflicts) : "",
  ].filter(Boolean);
  return { counts, ids, text: parts.length ? `dropped ${parts.join(", ")}` : "nothing unpushed to drop" };
}
