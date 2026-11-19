// The in-pane view stack, drafts and popup picks (pane-design.md §7, §10).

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

// ------------------------------------------------------------------ the stacked board's keyboard rows

export const headerKey = (status) => `§${status ?? ""}`;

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
