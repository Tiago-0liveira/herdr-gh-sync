// The in-pane view stack, drafts, popup picks, the row menu and commands (pane-design.md §7, §10).
import { parseCommand } from "./agents.js";
import { canStart } from "./runs.js";

/** Views: { kind: "board" } | { kind: "issue", id } | { kind: "settings" }. The board is the floor. */
export function createNav() {
  const stack = [{ kind: "board" }];
  const drafts = new Map(); // "<issue>\u0000<field>" → text; kept across views and breakpoints
  const key = (id, field) => `${id}\u0000${field}`;
  return {
    board: { selection: null, scroll: 0, folds: new Set() }, // Archive's fold is saved per person (main.js archiveFolded)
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

/**
 * Flat rows in display order: a header per section, then its issues (or "No issues"); folded → header only.
 * An empty Needs you is its header line only. limits: { [status]: n } shows the first n, then a "Show N more" row.
 */
export function boardRows(sections, folds, { limits = {} } = {}) {
  const rows = [];
  for (const s of sections) {
    const key = s.status ?? "__none";
    rows.push({ kind: "header", key: headerKey(s.status), status: s.status, section: s });
    if (folds.has(key)) continue;
    if (!s.issues.length && s.status !== "Needs you") rows.push({ kind: "empty", key: `empty:${s.status}`, status: s.status });
    const n = limits[key] ?? Infinity;
    for (const i of s.issues.slice(0, n)) rows.push({ kind: "issue", key: i.id, id: i.id, status: s.status, issue: i });
    if (s.issues.length > n) rows.push({ kind: "more", key: `more:${s.status}`, status: s.status, text: `Show ${s.issues.length - n} more` });
  }
  return rows;
}

/** Archive shows this many at a time (view.js columnView and the panel both use it). */
export const ARCHIVE_PAGE = 10;

/** The rows the board draws, in the panel and in column mode alike: Archive limited to the `archiveShown` it shows,
 *  so j/k and ↵ never reach a card that isn't drawn. */
export function shownRows(sections, folds, archiveShown = ARCHIVE_PAGE) {
  return boardRows(sections, folds, { limits: { Archive: archiveShown } });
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

// ------------------------------------------------------------------ the row menu (read-only: nothing in it edits GitHub)

/** Right-click on a row or card, and the issue view's ⋯: open, open beside, copy link, github.com; Start first when startable. */
export function rowMenuSpec(issue, repo, start = null) {
  const o = [["open", "Open", "chevron-right"], ["openBeside", "Open beside", "panel-right"], ["copyLink", "Copy link", "link"]];
  if (issue.number != null) o.push(["github", "Open issue on github.com", "external-link", "g"]);
  const groups = [{ options: o.map(([value, text, icon, key]) => ({ value, text, icon, ...(key ? { key } : {}) })) }];
  if (start && canStart(issue)) {
    groups.unshift({ options: [{ value: "start", text: "Start with agent", icon: "play", key: "s", sub: start.subtitle }] });
  }
  return { kind: "row", groups };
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
