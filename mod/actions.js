// The main copy's writes (the one writer): field pickers, editors, comments, links, new issues,
// 409s and toasts. Mixed into the Pane class in main.js; the decisions are in ./lib/nav.js.
import { InputState, TextareaState } from "gpui-base";
import { openOverlay, notify, exec, run, focused, panes, spaces, terminals } from "herdr";
import { StaleError, UnreachableError, HubError } from "./lib/api.js";
import { pickerSpec, pickPatch, resolveStale, staleNote, rowMenuSpec, linkKinds, issueSearchSpec, workerAction, openAction } from "./lib/nav.js";
import { issueId, githubLink } from "./lib/format.js";
import { startAllowed, startCandidates, isCheckoutOf, launchArgs, startSubtitle, parseLaunch, chipAction, outputTail } from "./lib/runs.js";
import { popupHeight } from "./lib/view.js";
import { agentsPopup, agentAction } from "./lib/issue-agents.js";
import { agentsPopupHeight } from "./ui/popup.js";
import { titleEditor, bodyEditor, composer, commentEditor, staleBlock } from "./ui/editors.js";

const KEY_FIELD = { status: "Status", assignees: "assignees", labels: "labels", priority: "Priority", size: "Size", iteration: "Iteration" };
const githubUrl = (repo, i) => `https://github.com/${repo}/issues/${i.number}`;

export const actions = {
  initEditors() {
    this.composerArea = TextareaState.new({ placeholder: "Comment…" });
    this.composerArea.set_auto_grow(1, 8);
    this.composerArea.on("change", (_e, cx) => { const v = this.nav.top(); if (v.kind === "issue") this.nav.setDraft(v.id, "comment", this.composerArea.value()); cx.notify(); });
    this.composerArea.on("focus", (_e, cx) => { this.composerFocused = true; this.composerOpen = true; cx.notify(); });
    this.composerArea.on("blur", (_e, cx) => { this.composerFocused = false; cx.notify(); });
    this.composerFor = null;
  },

  /** Takes the server's copy of an issue after my own write (the event will say the same). */
  took(issue) { this.model.applyEvent({ type: "issue.updated", data: { issue, by: this.model.me } }); },

  toast(title, body, level, id) {
    notify({ title, body, level, ...(id ? { action: openAction(id) } : {}) });
  },

  failed(e, i) {
    if (e instanceof UnreachableError) this.toast("Can't reach the hub", "Your change wasn't saved.", "error", i?.id);
    else this.toast(`${i ? issueId(i) : "Hub"}: ${e.message}`, e instanceof HubError && Array.isArray(e.body?.allowed) ? `Allowed: ${e.body.allowed.join(", ")}` : undefined, "error", i?.id);
  },

  /** A picker change: PATCH; on 409 re-apply only if that field didn't change, else a toast. */
  async write(i, patch, field, cx) {
    this.saving = true; cx.notify();
    this.myWrites.add(i.id);
    try {
      this.took(await this.api.patch(i.id, patch, i.version));
    } catch (e) {
      if (e instanceof StaleError) {
        this.took(e.current);
        const r = resolveStale(field, i, e.current);
        if (r.action === "reapply") { try { this.took(await this.api.patch(i.id, patch, r.version)); } catch (e2) { this.failed(e2, i); } }
        else this.toast(r.title, r.body, "warning", i.id);
      } else this.failed(e, i);
    }
    this.saving = false;
  },

  editField(i, key, viaKey, cx) {
    if (this.connection === "unreachable") return;
    const spec = pickerSpec(key, i, this.model.meta);
    if (!spec) return;
    if (spec.kind === "issue") { this.openPick("parent", issueSearchSpec(this.model.all(), i.id, "Parent"), { issue: i, field: "parent", viaKey }); return; }
    this.openPick(spec.kind === "text" ? "text" : "field", spec, { issue: i, field: key, viaKey, width: key === "Status" ? 220 : 260 });
  },

  rowMenu(id, _e, cx) {
    const i = this.model.issue(id);
    if (i) this.openPick("row", rowMenuSpec(i, this.model.meta?.repo, this.startingOf(i) ? null : { subtitle: startSubtitle(this.launch ?? parseLaunch(null), i) }), { issue: i, width: 230 });
  },

  /** Table / Board tab Start button. */
  startAgent(id, _e, cx) { return this.startWithAgent(this.model.issue(id), cx); },

  /** `hgs launch <n> --focus --cwd <focused pane's folder>`; the row says "starting…" until the claim shows. */
  async startWithAgent(i, cx) {
    if (!i || !startAllowed(i, this.starting.get(i.id), Date.now())) return;
    this.starting.set(i.id, Date.now()); // before the folder checks, so a second click can't start twice
    cx.notify();
    // The agent must work in a checkout of the issue's repo: the focused Space first, then any other Space.
    const repo = this.model.meta?.repo;
    let pick = null;
    for (const c of startCandidates(focused(), panes(), spaces())) {
      try {
        const r = await exec("git", ["-C", c.folder, "remote", "get-url", "origin"]);
        if (r.code === 0 && isCheckoutOf(r.stdout, repo)) { pick = c; break; }
      } catch { /* not a git folder */ }
    }
    if (!pick) {
      this.starting.delete(i.id);
      const name = String(repo ?? "").split("/").pop() || "the project";
      this.toast(`Open ${name} in Herdr to start ${issueId(i)}`, `The agent works in your ${name} checkout, and no Space has it open yet. Open a terminal in it, then click Start again.`, "info");
      cx.notify();
      return;
    }
    try {
      const r = await exec("hgs", launchArgs(i, pick.folder, pick.space));
      if (r.code !== 0) { this.starting.delete(i.id); this.toast(`${issueId(i)}: couldn't start an agent`, r.stderr.trim() || r.stdout.trim() || `hgs exited ${r.code}`, "error"); }
    } catch (e) { this.starting.delete(i.id); this.toast("Couldn't run hgs", `${e.message}. Is it on your PATH?`, "error"); }
    this.readLocalNow?.(cx); // the new worktree and branch show in Local without waiting for the next read
    cx.notify();
  },

  /** g / ⇧G, the open buttons and the row menu: the issue or its first PR in the macOS default browser. */
  async openOnGithub(i, kind) {
    if (!i) return;
    const url = githubLink(kind === "pr" ? i.prs?.[0]?.url : i.number != null && this.model.meta?.repo ? githubUrl(this.model.meta.repo, i) : null);
    if (url) await exec("open", [url]).catch(() => {});
  },

  /** ⇧A, a click on the Agent cell or the collapsed stack: "Agents on #10", anchored at the pointer (a dialog from a key). */
  openIssueAgents(i, viaKey = false) {
    if (!i) return;
    const rows = this.runsNow().agentsOf(i);
    if (!rows.length) return;
    const spec = agentsPopup(i, rows);
    const nonce = this.picks.request("issueAgents", i.id, i.version, null);
    openOverlay({ mod: "herdr-gh-sync", ...(viaKey ? { kind: "dialog", modal: false } : { kind: "popup", at: "pointer" }), width: 380, height: agentsPopupHeight(rows.length),
      props: { menu: "issueAgents", nonce, owner: this.owner, ...spec } });
  },

  /** A row of the Agents popup or the Agents section: go to its terminal, peek it, or read a finished reviewer's output.
   *  Checked against the live panes first: a terminal that went away between the popup and the click is a toast, not a throw. */
  async agentGo(row, how, cx) {
    const a = agentAction(row, how, { panes: panes(), terminals: terminals() });
    if (a.kind === "focus") run("pane.focus", { pane: a.pane });
    else if (a.kind === "peek") run("terminal.peek", { terminal: a.terminal });
    else if (a.kind === "read") await this.openChip({ reviewer: row.name, text: row.ended ?? "finished", address: a.address, live: false }, cx);
    else this.toast("That terminal is gone", row?.name ? `${row.name} isn't running here any more.` : undefined, "info");
  },

  /** A click on a review chip (handlers only, never render): a live reviewer opens in a peek over the tab;
   *  a finished one's `hc read` output opens in a read-only popup. */
  async openChip(chip, cx) {
    const a = chipAction(chip);
    if (!a) return;
    if (a.kind === "peek") { run("terminal.peek", { terminal: a.address }); return; }
    try {
      const r = await exec("hc", ["read", a.address]);
      if (r.code !== 0) { this.toast(`${chip.reviewer} review: couldn't read its output`, r.stderr.trim() || `hc exited ${r.code}`, "error"); return; }
      openOverlay({ mod: "herdr-gh-sync", kind: "dialog", modal: false, width: 620, height: 420,
        props: { menu: "output", title: `${chip.reviewer} review · ${chip.text}`, text: outputTail(r.stdout, 400) } });
    } catch (e) { this.toast("Couldn't run hc", `${e.message}. Is it on your PATH?`, "error"); }
  },

  commentMenu(i, cv, cx) {
    this.openPick("comment", { groups: [{ options: [{ value: "edit", text: "Edit", icon: "square-pen" }, { value: "copy", text: "Copy text" }, { value: "delete", text: "Delete…", danger: true }] }] }, { issue: i, field: String(cv.id), width: 200 });
  },

  newIssue(status, cx) {
    if (!this.api || this.connection === "unreachable") return;
    const nonce = this.picks.request("new", null, null, null);
    openOverlay({ mod: "herdr-gh-sync", kind: "dialog", modal: true, width: 560, height: 560, props: { dialog: "new", nonce, owner: this.owner, status: status ?? this.model.statusOptions()[0]?.name, statuses: this.model.statusOptions(), me: this.model.me } });
  },

  /** Popup results, applied once by the copy that asked. */
  async applyPickAction(pick, cx) {
    const i = pick.issue ? this.model.issue(pick.issue) : null;
    switch (pick.kind) {
      case "field": case "text": {
        if (!i) return;
        if (pick.field === "Worker" && workerAction(i, pick.value) === "stop") { try { this.took(await this.api.stop(i.id)); } catch (e) { this.failed(e, i); } return; }
        const patch = pickPatch(pick.field, pick.value);
        if (!patch) { this.toast(`${issueId(i)}: that isn't a valid ${pick.field}`, undefined, "warning"); return; }
        await this.write(i, patch, pick.field, cx);
        return;
      }
      case "parent": case "link": {
        if (!i) return;
        const kind = pick.kind === "parent" ? "parent" : pick.field;
        try { this.took(await this.api.link(i.id, kind, pick.value)); } catch (e) { this.failed(e, i); }
        return;
      }
      case "linkKind":
        if (i) this.openPick("link", issueSearchSpec(this.model.all(), i.id, "Link to"), { issue: i, field: pick.value });
        return;
      case "row": return this.rowAction(i, pick.value, cx);
      case "comment": return this.commentAction(i, Number(pick.field), pick.value, cx);
      case "agents": this.nav.push({ kind: "issue", id: pick.value }); return;
      case "issueAgents": if (pick.value?.agent) await this.agentGo(pick.value.agent, pick.value.how === "peek" ? "peek" : "go", cx); return;
      case "new": {
        try {
          const created = await this.api.create(pick.value);
          this.model.applyEvent({ type: "issue.created", data: { issue: created, by: this.model.me } });
          this.nav.board.selection = created.id;
        } catch (e) { this.failed(e, null); }
        return;
      }
    }
  },

  async rowAction(i, action, cx) {
    if (!i) return;
    if (action === "open" || action === "openBeside") return this.open(i.id, cx, action === "openBeside");
    if (action.startsWith("pick:")) return this.editField(i, action.slice(5), false, cx);
    if (action === "copyLink") { cx.write_to_clipboard(i.number != null ? githubUrl(this.model.meta?.repo, i) : `${this.cfg.hubUrl}/issues/${i.id}`); return; }
    if (action === "github" || action === "githubPr") { await this.openOnGithub(i, action === "githubPr" ? "pr" : "issue"); return; }
    if (action === "start") return this.startWithAgent(i, cx);
    if (action === "close") await this.write(i, { state: "CLOSED", stateReason: "COMPLETED" }, "state", cx);
  },

  async commentAction(i, cid, action, cx) {
    const c = i?.comments.find((x) => x.id === cid);
    if (!c) return;
    if (action === "copy") cx.write_to_clipboard(c.body);
    else if (action === "delete") this.confirmDelete = cid;
    else if (action === "edit") {
      const area = TextareaState.new({ value: c.body });
      area.set_auto_grow(2, 12);
      area.focus();
      this.commentEdit = { id: cid, issue: i.id, area };
    }
  },

  async deleteComment(i, cv, cx) {
    this.confirmDelete = null;
    try { this.took(await this.api.deleteComment(cv.id)); } catch (e) { this.failed(e, i); }
    cx.notify();
  },

  async saveCommentEdit(cx) {
    const ed = this.commentEdit;
    if (!ed) return;
    const i = this.model.issue(ed.issue);
    try { this.took(await this.api.editComment(ed.id, ed.area.value())); this.commentEdit = null; } catch (e) { this.failed(e, i); }
    cx.notify();
  },

  async sendComment(i, cx) {
    const body = this.composerArea.value();
    if (!body.trim() || this.connection === "unreachable") return;
    try {
      this.took(await this.api.comment(i.id, body));
      this.composerArea.set_value("");
      this.nav.clearDraft(i.id, "comment");
    } catch (e) { this.failed(e, i); }
    cx.notify();
  },

  // ---------------------------------------------------------------- title and body editors

  startEdit(i, field, cx) {
    if (this.connection === "unreachable") return;
    const draft = this.nav.draft(i.id, field);
    const value = draft ?? i.fields[field] ?? "";
    let state;
    if (field === "title") {
      state = InputState.new({ value });
      state.on("submit", (_e, cx) => { void this.saveEditor(cx); });
    } else {
      state = TextareaState.new({ value });
      state.set_auto_grow(6, 24);
    }
    state.on("change", (_e, cx) => { this.nav.setDraft(i.id, field, state.value()); cx.notify(); });
    state.focus();
    this.editor = { issue: i.id, field, version: i.version, before: i, state };
    this.stale = null;
    cx.notify();
  },

  cancelEditor(cx) {
    if (!this.editor) return;
    this.nav.clearDraft(this.editor.issue, this.editor.field);
    this.editor = null; this.stale = null;
    this.handle.focus();
    cx.notify();
  },

  /** Saves the open editor against the version it started from; a 409 keeps the draft and shows both buttons. */
  async saveEditor(cx, version) {
    const ed = this.editor;
    if (!ed || this.connection === "unreachable") return;
    const value = ed.state.value();
    if (ed.field === "title" && !value.trim()) return;
    this.myWrites.add(ed.issue);
    this.saving = true; cx.notify();
    try {
      this.took(await this.api.patch(ed.issue, { [ed.field]: value }, version ?? ed.version));
      this.nav.clearDraft(ed.issue, ed.field);
      this.editor = null; this.stale = null;
      this.handle.focus();
    } catch (e) {
      if (e instanceof StaleError) {
        this.took(e.current);
        this.stale = { issue: ed.issue, ...staleNote(ed.field, ed.before, e.current) };
      } else this.failed(e, this.model.issue(ed.issue));
    }
    this.saving = false;
    cx.notify();
  },

  staleNotice(n, i) {
    return {
      kind: "stale", field: n.field, heading: n.heading, lines: [n.text],
      actions: [
        { id: "stale-theirs", text: "Use theirs", kind: "secondary", onClick: (_e, cx) => this.cancelEditor(cx) },
        { id: "stale-mine", text: "Save mine", kind: "primary", onClick: (_e, cx) => { void this.saveEditor(cx, n.version); } },
      ],
      theirs: n.theirs,
    };
  },

  /** The editor elements the issue view draws in place. */
  editorsFor(i, iv) {
    const s = this.styleNow;
    const ed = this.editor?.issue === i.id ? this.editor : null;
    if (this.composerFor !== i.id) { this.composerFor = i.id; this.composerArea.set_value(this.nav.draft(i.id, "comment") ?? ""); this.composerOpen = false; }
    const out = { confirmDelete: this.confirmDelete, commentEditors: new Map() };
    if (ed?.field === "title") out.titleEditor = titleEditor(s, ed.state, {});
    if (ed?.field === "body") out.bodyEditor = bodyEditor(s, ed.state, { canSave: iv.editable, onCancel: (_e, cx) => this.cancelEditor(cx), onSave: (_e, cx) => { void this.saveEditor(cx); } });
    if (this.commentEdit?.issue === i.id) out.commentEditors.set(this.commentEdit.id, commentEditor(s, this.commentEdit.area, { onCancel: (_e, cx) => { this.commentEdit = null; cx.notify(); }, onSave: (_e, cx) => { void this.saveCommentEdit(cx); } }));
    out.composer = composer(s, this.composerArea, {
      editable: iv.editable, mode: iv.composer, open: this.composerOpen, focused: this.composerFocused, me: this.model.me,
      canSend: Boolean(this.composerArea.value().trim()), onOpen: (cx) => { this.composerOpen = true; this.composerArea.focus(); cx.notify(); }, onSend: (_e, cx) => { void this.sendComment(i, cx); },
    });
    return out;
  },

  /** Issue-view keys that edit. */
  issueKey(view, a, cx) {
    const i = this.model.issue(view.id);
    if (!i) return false;
    if (a === "editTitle") { this.startEdit(i, "title", cx); return true; }
    if (a === "editBody") { this.startEdit(i, "body", cx); return true; }
    if (a === "compose") { this.composerOpen = true; this.composerArea.focus(); return true; }
    if (a === "github" || a === "githubPr") { void this.openOnGithub(i, a === "githubPr" ? "pr" : "issue"); return true; }
    if (a.startsWith("pick:")) { this.editField(i, KEY_FIELD[a.slice(5)], true, cx); return true; }
    return false;
  },

  /** ⌘↵ and Esc while something is being edited. */
  editKey(a, cx) {
    if (a === "save") {
      if (this.editor) void this.saveEditor(cx);
      else if (this.commentEdit) void this.saveCommentEdit(cx);
      else if (this.composerFocused) { const v = this.nav.top(); const i = v.kind === "issue" && this.model.issue(v.id); if (i) void this.sendComment(i, cx); }
      return true;
    }
    if (a === "cancel") {
      if (this.editor) this.cancelEditor(cx);
      else if (this.commentEdit) this.commentEdit = null;
      else if (this.composerFocused) { this.composerFocused = false; this.handle.focus(); }
      else return false;
      return true;
    }
    return false;
  },

  isEditing() { return !!(this.searchFocused || this.editor || this.commentEdit || this.composerFocused); },
};
