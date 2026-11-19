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
    request(kind, issue, version, field) {
      const nonce = `${ownerId}:${++counter}:${Math.random().toString(36).slice(2, 8)}`;
      pending.set(nonce, { kind, issue, version, field });
      return nonce;
    },
    accept(shared) {
      if (!shared || shared.owner !== ownerId || !pending.has(shared.nonce)) return null;
      const req = pending.get(shared.nonce);
      pending.delete(shared.nonce);
      return { ...req, value: shared.value };
    },
    cancel(nonce) { pending.delete(nonce); },
  };
}
