// The in-pane view stack, drafts, popup picks and edit decisions (pane-design.md §7, §9, §10).
import { clock, fieldLabel, issueId } from "./format.js";
import { parseCommand } from "./agents.js";
import { canStart } from "./runs.js";

/** Views: { kind: "board" } | { kind: "issue", id } | { kind: "settings" }. The board is the floor. */
export function createNav() {
  const stack = [{ kind: "board" }];
  const drafts = new Map(); // "<issue>\u0000<field>" → text; kept across views and breakpoints
  const key = (id, field) => `${id}\u0000${field}`;
  return {
    board: { selection: null, scroll: 0, folds: new Set(["Done"]) },
    get depth() { return stack.length; },
    top: () => stack[stack.length - 1],
    push(view) {
      const t = stack[stack.length - 1];
      if (t.kind === view.kind && t.id === view.id) return;
      stack.push(view);
    },
    back() { if (stack.length > 1) stack.pop(); },
    replaceTop(view) { if (stack.length > 1) stack[stack.length - 1] = view; },
    draft: (id, field) => drafts.get(key(id, field)),
    setDraft(id, field, value) { drafts.set(key(id, field), value); },
    clearDraft(id, field) { drafts.delete(key(id, field)); },
  };
}

let counter = 0;

/**
 * Picks made in a popup copy come back through setShared("herdr-gh-sync.pick", { nonce, owner, value }).
 * Only the copy that asked (its owner id) applies one, and only once.
 */
export function createPicks(ownerId) {
  const pending = new Map();
  return {
    owner: ownerId,
    /** { multi: true }: the popup may send several results (seq 1, 2, …) before it closes. */
    request(kind, issue, version, field, { multi = false } = {}) {
      const nonce = `${ownerId}:${++counter}:${Math.random().toString(36).slice(2, 8)}`;
      pending.set(nonce, { req: { kind, issue, version, field }, multi, seq: 0 });
      return nonce;
    },
    accept(shared) {
      if (!shared || shared.owner !== ownerId || !pending.has(shared.nonce)) return null;
      const p = pending.get(shared.nonce);
      if (p.multi) {
        const seq = shared.seq ?? 0;
        if (seq <= p.seq) return null;
        p.seq = seq;
      } else pending.delete(shared.nonce);
      return { ...p.req, value: shared.value };
    },
    cancel(nonce) { pending.delete(nonce); },
  };
}

/**
 * Runs work(cx) as a task, out of the render phase, then redraws. A copy sees a pick only when it renders,
 * but a cx.spawn body runs at once in the caller's phase, and cx.notify() throws in render: write() threw
 * there before its PATCH (the picker bug, 19 Nov). Any await leaves render; sleep(0) says so plainly.
 */
export function afterRender(cx, work) {
  return cx.spawn(async (cx) => { await cx.sleep(0); await work(cx); cx.notify(); });
}

// ------------------------------------------------------------------ the stacked board's keyboard rows

export const headerKey = (status) => `§${status ?? ""}`;

/** The Status a New issue (n) starts in for a selected row: the issue's own, none for the synthetic Needs you section. */
export function newStatus(row) {
  if (!row) return null;
  if (row.kind === "issue") return row.issue?.fields?.Status ?? null;
  return row.section?.needsYou ? null : row.status ?? null;
}

/** Flat rows in display order: a header per section, then its issues (or "No issues"); folded → header only. */
export function boardRows(sections, folds) {
  const rows = [];
  for (const s of sections) {
    const key = s.status ?? "__none";
    rows.push({ kind: "header", key: headerKey(s.status), status: s.status, section: s });
    if (folds.has(key)) continue;
    if (!s.issues.length) rows.push({ kind: "empty", key: `empty:${s.status}`, status: s.status });
    for (const i of s.issues) rows.push({ kind: "issue", key: i.id, id: i.id, status: s.status, issue: i });
  }
  return rows;
}

/** The next selection (an issue id, or a header key after ←) for down / up / first / last / left. */
export function moveSelection(rows, sel, action) {
  const issues = rows.filter((r) => r.kind === "issue");
  if (!issues.length) return sel;
  const at = rows.findIndex((r) => r.key === sel);
  if (action === "first") return issues[0].key;
  if (action === "last") return issues.at(-1).key;
  if (at < 0) return action === "up" ? issues.at(-1).key : issues[0].key;
  if (action === "left") return rows[at].kind === "issue" ? headerKey(rows[at].status) : sel;
  if (action === "down") return rows.slice(at + 1).find((r) => r.kind === "issue")?.key ?? (rows[at].kind === "issue" ? sel : issues.at(-1).key);
  if (action === "up") return [...rows.slice(0, at)].reverse().find((r) => r.kind === "issue")?.key ?? (rows[at].kind === "issue" ? sel : issues[0].key);
  return sel;
}

// ------------------------------------------------------------------ edits: pickers, patches, 409s (pane-design.md §9)

const optionsOf = (meta, name) => meta?.fields?.find((f) => f.name === name)?.options ?? [];
const initials = (login) => login.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
const mark = (o, on) => (on ? { ...o, on: true } : o);
const clearRow = { value: null, text: "Clear" };
const TEXT_FIELDS = { Worker: { placeholder: "machine/agent", clear: "Clear claim" }, Estimate: { placeholder: "Points", number: true, clear: "Clear" }, "Start date": { placeholder: "YYYY-MM-DD", clear: "Clear" }, "Target date": { placeholder: "YYYY-MM-DD", clear: "Clear" } };

/** The popup a field opens: select (single or multi), text, or issue search; null when read-only. */
export function pickerSpec(field, issue, meta) {
  const v = issue.fields[field];
  const title = fieldLabel(field);
  if (field === "Created by") return null;
  if (field === "parent") return { kind: "issue", title: "Parent" };
  if (TEXT_FIELDS[field]) return { kind: "text", title, value: v == null ? "" : String(v), ...TEXT_FIELDS[field] };
  if (field === "assignees" || field === "labels") {
    const values = field === "assignees" ? meta?.assignable ?? [] : meta?.labels ?? [];
    const on = new Set(v ?? []);
    return {
      kind: "select", title, multi: true, search: true,
      ...(field === "assignees" ? { footnote: `Only people with access to ${meta?.repo ?? "the repo"}` } : {}),
      groups: [{ options: values.map((x) => mark({ value: x, text: field === "assignees" ? `@${x}` : x, ...(field === "assignees" ? { avatar: initials(x) } : {}) }, on.has(x))) }],
    };
  }
  const opts = field === "milestone" ? (meta?.milestones ?? []).map((name) => ({ name })) : optionsOf(meta, field);
  if (field === "Status") return { kind: "select", title, digits: true, groups: [{ options: opts.map((o, i) => mark({ value: o.name, text: o.name, dot: o.color, hint: String(i + 1) }, o.name === v)) }] };
  return { kind: "select", title, groups: [{ options: [...opts.map((o) => mark({ value: o.name, text: o.name }, o.name === v)), clearRow] }] };
}

/** A popup result → PATCH fields, or null when the value isn't valid for the field. */
export function pickPatch(field, value) {
  if (field === "Estimate") {
    if (value === "" || value == null) return { Estimate: null };
    const n = Number(value);
    return Number.isFinite(n) ? { Estimate: n } : null;
  }
  if (field === "Start date" || field === "Target date") {
    if (value === "" || value == null) return { [field]: null };
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? { [field]: value } : null;
  }
  if (field === "Worker") return { Worker: typeof value === "string" && value.trim() ? value.trim() : null };
  return { [field]: value };
}

const same = (a, b) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a ?? null) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b ?? null);

/** A 409 on a picker change (no draft): re-apply against the new version only if that field didn't move. */
export function resolveStale(field, before, current) {
  if (same(before.fields[field], current.fields[field])) return { action: "reapply", version: current.version };
  return { action: "toast", title: `${issueId(current)} ${fieldLabel(field)} changed on the hub`, body: "Your change wasn't saved." };
}

/** A 409 while an editor is open: the note above the kept draft, and their value. */
export function staleNote(field, before, current) {
  const changed = Object.keys({ ...before.fields, ...current.fields }).filter((k) => !same(before.fields[k], current.fields[k])).map(fieldLabel);
  const names = changed.length <= 1 ? changed.join("") : `${changed.slice(0, -1).join(", ")} and ${changed.at(-1)}`;
  return {
    heading: "This issue changed while you were editing",
    text: `${names || "It"} changed at ${clock(current.updatedAt)}. Your text is kept here; nothing was saved.`,
    theirs: current.fields[field] ?? "", version: current.version, field,
  };
}

export function rowMenuSpec(issue, repo, start = null) {
  const o = [["open", "Open", "chevron-right"], ["openBeside", "Open beside", "panel-right"], ["pick:Status", "Status…"], ["pick:assignees", "Assignees…"], ["pick:labels", "Labels…"], ["pick:Priority", "Priority…"], ["copyLink", "Copy link", "link"]];
  if (issue.number != null) {
    o.push(["github", "Open issue on github.com", "external-link", "g"]);
    if (issue.prs?.length) o.push(["githubPr", `Open PR #${issue.prs[0].number} on github.com`, "git-pull-request", "⇧G"]);
  }
  o.push(["close", "Close issue", "x"]);
  const groups = [{ options: o.map(([value, text, icon, key]) => ({ value, text, ...(icon ? { icon } : {}), ...(key ? { key } : {}), ...(value === "close" ? { danger: true } : {}) })) }];
  if (start && canStart(issue)) {
    groups.unshift({ options: [{ value: "start", text: "Start with agent", icon: "play", key: "s", sub: start.subtitle }] });
  }
  return { kind: "row", groups };
}

export function linkKinds() {
  return { kind: "linkKind", title: "Link as", groups: [{ options: [["blocked_by", "Blocked by"], ["relates_to", "Relates to"], ["parent", "Parent"], ["sub", "Sub-issue"]].map(([value, text]) => ({ value, text })) }] };
}

/** Issues to pick from (parent, link, sub-issue): searchable by id or title, never the issue itself. */
export function issueSearchSpec(issues, selfId, title) {
  return { kind: "issue", title, search: true, searchPlaceholder: "Search by id or title", groups: [{ options: issues.filter((i) => i.id !== selfId).map((i) => ({ value: i.id, text: `${issueId(i)} ${i.fields.title}` })) }] };
}

/** "Clear claim" on a claimed issue goes through POST /stop (it clears Worker and the claim). */
export function workerAction(issue, value) {
  return issue.claim && !(typeof value === "string" && value.trim()) ? "stop" : "patch";
}

/** A toast for a push of mine that just failed, when the issue isn't on screen (§10 "Toast"). */
export function pushErrorToast(before, after, { mine, onScreen }) {
  if (!mine || onScreen) return null;
  const known = new Set((before?.sync.errors ?? []).map((e) => e.field));
  const e = after.sync.errors.find((x) => !known.has(x.field));
  return e ? { title: `${issueId(after)} ${fieldLabel(e.field)} didn't reach GitHub`, body: e.message, level: "error" } : null;
}

/** Which copy this is. Herdr hands overlay (popup, dialog) and split props through `props()`, not init's
 *  argument, so `props()` wins; init's argument is only a fallback. */
export function copyRole(initArg, propsFn) {
  const p = propsFn() ?? initArg ?? {};
  const role = p.menu ? "menu" : p.dialog ? "dialog" : p.button ? "button" : p.board ? "board" : p.issue != null ? "split" : "main";
  return { role, props: p };
}

/**
 * Herdr delivers to nextCommand() only the text after "herdr-gh-sync." in a command's name; an args
 * object is dropped. So the issue travels in the name: "herdr-gh-sync.open:<id>" (or "open <id>").
 */
export function openAction(id) { return { name: `herdr-gh-sync.open:${id}` }; }

/** A nextCommand() string → what this copy does with it, or null. Only the panel and board copies open issues. */
export function commandAction(cmd, role) {
  const c = parseCommand(cmd);
  if (c.name === "focus") return { kind: "focus" };
  if (c.name === "board") return role === "main" ? { kind: "boardTab" } : null;
  if (c.name === "view") return role === "board" && (c.issue === "table" || c.issue === "board") ? { kind: "boardView", view: c.issue } : null;
  if (c.name === "filter") return (role === "main" || role === "board") && ["assignee", "label", "worker", "state"].includes(c.issue) ? { kind: "filterMenu", menu: c.issue } : null;
  if (c.name === "open" && c.issue && (role === "main" || role === "board")) return { kind: "open", id: c.issue };
  return null;
}
