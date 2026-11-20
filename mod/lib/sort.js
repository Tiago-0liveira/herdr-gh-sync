// Sorting issues within a Status: keys, parsing, the comparator and the view models for the
// button, menu and table cell (docs/superpowers/specs/2026-11-20-sort-options-design.md). Pure.
import { short } from "./format.js";

const TIME = { asc: "Oldest first", desc: "Newest first" };
const AZ = { asc: "A → Z", desc: "Z → A" };

export const SORT_KEYS = [
  { id: "board", text: "Board order", dir: null, labels: null },
  { id: "priority", text: "Priority", dir: "asc", labels: { asc: "Highest first", desc: "Lowest first" } },
  { id: "updated", text: "Updated", dir: "desc", labels: TIME },
  { id: "created", text: "Created", dir: "desc", labels: TIME },
  { id: "number", text: "Number", dir: "asc", labels: { asc: "Lowest first", desc: "Highest first" } },
  { id: "title", text: "Title", dir: "asc", labels: AZ },
  { id: "size", text: "Size", dir: "asc", labels: { asc: "Smallest first", desc: "Largest first" } },
  { id: "assignee", text: "Assignee", dir: "asc", labels: AZ },
  { id: "target", text: "Target date", dir: "asc", labels: { asc: "Soonest first", desc: "Latest first" } },
];

export const BOARD_SORT = { key: "board", dir: null };
const keyDef = (id) => SORT_KEYS.find((k) => k.id === id);

export function parseSort(v) {
  if (typeof v !== "string") return BOARD_SORT;
  const [key, dir, ...rest] = v.split(":");
  if (v === "board") return BOARD_SORT;
  const def = keyDef(key);
  if (!def || def.id === "board" || rest.length || (dir !== "asc" && dir !== "desc")) return BOARD_SORT;
  return { key, dir };
}

export const formatSort = (sort) => (sort.key === "board" ? "board" : `${sort.key}:${sort.dir}`);
export const isDefaultSort = (sort) => sort.key === "board";

const optionIndex = (meta, field, value) => {
  const f = meta?.fields?.find((x) => x.name === field);
  if (!f || value == null || value === "") return null;
  const i = (f.options ?? []).findIndex((o) => (o.name ?? o) === value);
  return i < 0 ? (f.options ?? []).length : i;
};
const time = (iso) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};
const text = (s) => (s == null || s === "" ? null : String(s));

/** The comparable value of an issue for a key, or null when missing. */
function valueOf(key, issue, meta) {
  const f = issue.fields ?? {};
  switch (key) {
    case "priority": return optionIndex(meta, "Priority", f.Priority);
    case "size": return optionIndex(meta, "Size", f.Size);
    case "updated": return time(issue.updatedAt);
    case "created": return time(issue.createdAt);
    case "number": return issue.number ?? null;
    case "title": return text(f.title);
    case "assignee": return text(f.assignees?.[0]);
    case "target": return text(f["Target date"]);
    default: return null;
  }
}

const STRINGY = new Set(["title", "assignee"]);
const isDone = (i) => i.fields?.Status === "Done";

export function compareIssues(sort, meta) {
  if (sort.key === "board") return () => 0;
  const sign = sort.dir === "desc" ? -1 : 1;
  const str = STRINGY.has(sort.key);
  return (a, b) => {
    if (isDone(a) && isDone(b)) return 0;
    const x = valueOf(sort.key, a, meta), y = valueOf(sort.key, b, meta);
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    let c;
    if (str) c = String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
    else c = x < y ? -1 : x > y ? 1 : 0;
    return c * sign;
  };
}

export function sortIssues(list, sort, meta) {
  const cmp = compareIssues(sort, meta);
  return list.map((issue, i) => ({ issue, i })).sort((a, b) => cmp(a.issue, b.issue) || a.i - b.i).map((e) => e.issue);
}
