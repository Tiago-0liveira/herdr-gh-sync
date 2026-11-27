// The main copy's actions: the row menu, Start with agent, github.com, the Agents popup, review chips, toasts, and
// the Needs you ask (reply, options, Go to terminal, Peek, Done, drag) and local notes. The hub only reads GitHub,
// so nothing here writes GitHub. Mixed into the Pane class in main.js; the decisions are in ./lib.
import { openOverlay, notify, exec, run, focused, panes, spaces, terminals, agents } from "herdr";
import { rowMenuSpec, openAction, afterRender } from "./lib/nav.js";
import { optionReply, sendReply, replyPost, answerRetry, replyArgs } from "./lib/asks.js";
import { StaleError, UnreachableError } from "./lib/api.js";
import { issueUrl } from "./lib/issue-page.js";
import { issueId, githubLink } from "./lib/format.js";
import { startAllowed, startCandidates, isCheckoutOf, launchArgs, startSubtitle, parseLaunch, chipAction, outputTail } from "./lib/runs.js";
import { agentsPopup, agentAction, doAgentAction } from "./lib/issue-agents.js";
import { agentsPopupHeight } from "./ui/popup.js";

export const actions = {
  toast(title, body, level, id) {
    notify({ title, body, level, ...(id ? { action: openAction(id) } : {}) });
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

  /** g, "Open on GitHub", the open buttons and the row menu: the issue in the macOS default browser. */
  async openOnGithub(i) {
    if (!i) return;
    const url = githubLink(issueUrl(this.model.meta?.repo, i));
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
    await doAgentAction(a, row, {
      run, read: (x) => this.openChip({ reviewer: row.name, text: row.ended ?? "finished", address: x.address, live: false }, cx),
      toast: (title) => this.toast(title, row?.name ? `${row.name} isn't running here any more.` : undefined, "info"),
    });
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

  /** Popup results, applied once by the copy that asked. */
  async applyPickAction(pick, cx) {
    const i = pick.issue ? this.model.issue(pick.issue) : null;
    switch (pick.kind) {
      case "row": return this.rowAction(i, pick.value, cx);
      case "agents": this.nav.push({ kind: "issue", id: pick.value }); return;
      case "issueAgents": if (pick.value?.agent) await this.agentGo(pick.value.agent, pick.value.how === "peek" ? "peek" : "go", cx); return;
    }
  },

  async rowAction(i, action, cx) {
    if (!i) return;
    if (action === "open" || action === "openBeside") return this.open(i.id, cx, action === "openBeside");
    if (action === "copyLink") { cx.write_to_clipboard(issueUrl(this.model.meta?.repo, i) ?? `${this.cfg.hubUrl}/issues/${i.id}`); return; }
    if (action === "github") { await this.openOnGithub(i); return; }
    if (action === "start") return this.startWithAgent(i, cx);
  },

  /** Issue-view keys: g opens it on github.com; r t d p and 1–6 act on the ask block; c focuses the note box. */
  issueKey(view, a, cx) {
    const i = this.model.issue(view.id);
    if (!i) return false;
    if (a === "github") { void this.openOnGithub(i); return true; }
    if (a === "note") { this.noteInput.focus(); return true; }
    if (a === "ask:reply") { if (this.askViewOf(i)?.canReply) this.replyInput.focus(); return true; }
    if (a === "ask:terminal") { this.askJump(i.id, cx); return true; }
    if (a === "ask:done") { this.askDone(i.id, cx); return true; }
    if (a === "ask:peek") { this.askPeek(i.id, cx); return true; }
    const m = /^ask:option:(\d)$/.exec(a);
    if (m) { this.askOption(i.id, Number(m[1]), cx); return true; }
    return false;
  },

  /** The search box, the reply box and the note box take typing (the editing key map applies). */
  isEditing() { return !!(this.searchFocused || this.replyFocused || this.noteFocused); },

  // ---------------------------------------------------------------- the Needs you ask (spec 2026-11-27 "Clearing the flag")

  /** Herdr reports the agent at this terminal (here) blocked on a permission prompt. */
  terminalBlocked(terminal) {
    return agents().find((a) => a.address === terminal)?.status === "blocked";
  },

  /** ↵ or the send button: the reply box's text. */
  replyFromBox(id, cx) { this.reply(id, this.replyInput.value(), null, cx); },

  /** A click on an option, or its digit: that choice goes the same way a typed reply does. */
  askOption(id, n, cx) {
    const text = optionReply(this.askViewOf(this.model.issue(id)), n);
    if (text) this.reply(id, text, text, cx);
  },

  /**
   * The Reply sequence, from a click or a key and never render (afterRender): type it into the terminal (pressing Esc
   * first at a permission prompt), then save it. Once typed it is never typed again: a failed save leaves "Mark done".
   */
  reply(id, text, choice, cx) {
    afterRender(cx, async (cx) => {
      this.runs = null; // Herdr's state as it is now, not as the last render saw it
      const i = this.model.issue(id), view = this.askViewOf(i);
      if (!i || !view?.canReply || this.askBusy.get(id)?.sending || this.typed.has(id) || !replyArgs(view.terminal, text)) return;
      this.askBusy.set(id, { sending: true, phase: view.dismissFirst ? "dismissing" : "typing", choice });
      cx.notify();
      const r = await sendReply(view, text, { exec: (a) => exec("hc", a), isBlocked: () => this.terminalBlocked(view.terminal), sleep: (ms) => cx.sleep(ms), now: Date.now });
      if (!r.typed) {
        if (r.hint) this.askBusy.set(id, { hint: r.hint, error: true }); else this.askBusy.delete(id);
        return;
      }
      this.typed.set(id, { post: replyPost(view, text), text, session: view.session, before: i });
      if (!choice) { this.nav.clearDraft(id, "reply"); if (this.replyFor === id) this.replyInput.set_value(""); }
      await this.saveTyped(id, cx);
    });
  },

  /** Saves a typed reply: the answer (it clears the flag), or on a permission-only card a local note. A 409 retries
   *  once when the same question is still open; otherwise a toast. A failure keeps it typed: only Mark done is left. */
  async saveTyped(id, cx) {
    const t = this.typed.get(id);
    if (!t || !this.api) return;
    this.askBusy.set(id, { sending: true, phase: "saving", choice: null });
    cx.notify();
    try {
      if (t.post.route === "note") await this.api.note(id, t.post.text);
      else {
        try { await this.api.answer(id, t.post.text, this.model.issue(id)?.version ?? t.before.version); }
        catch (e) {
          if (!(e instanceof StaleError)) throw e;
          const a = answerRetry(t.before, e.current);
          if (a.action === "retry") await this.api.answer(id, t.post.text, a.version);
          else this.toast(a.title, `Your reply was typed into ${t.session}.`, "info", id);
        }
      }
      this.typed.delete(id);
      this.askBusy.delete(id);
      this.jumped.delete(id);
      if (this.replyFocused) this.handle.focus(); // the box goes with the flag: give the keys back to the pane
    } catch (e) {
      this.askBusy.delete(id); // still typed: the block shows "didn't save" and Mark done
      if (e instanceof UnreachableError) this.toast("Can't reach the hub", `Typed into ${t.session}, but the answer wasn't saved.`, "error", id);
    }
    cx.notify();
  },

  /** Go to terminal (t): focus the asker's terminal. It throws when the terminal is gone. */
  askJump(id, cx) {
    const view = this.askViewOf(this.model.issue(id));
    if (!view?.canJump) return;
    afterRender(cx, async () => {
      try { await run("pane.focus", { terminal: view.terminal }); this.jumped.set(id, Date.now()); }
      catch { this.toast("That terminal is gone", `${view.session} isn't running here any more.`, "info"); }
    });
  },

  /** Peek (p): the terminal in a peek over the pane. */
  askPeek(id, cx) {
    const view = this.askViewOf(this.model.issue(id));
    if (!view?.canPeek) return;
    afterRender(cx, async () => {
      try { await run("terminal.peek", { terminal: view.terminal }); }
      catch { this.toast("That terminal is gone", `${view.session} isn't running here any more.`, "info"); }
    });
  },

  /** Done (d), Dismiss on Agent gone, or Mark done after a typed reply that wasn't saved (that retries only the save). */
  askDone(id, cx) {
    const i = this.model.issue(id);
    if (!i) return;
    if (this.typed.has(id)) { afterRender(cx, (cx) => this.saveTyped(id, cx)); return; }
    if (!i.needsYou || this.connection !== "live") return;
    this.askClear(id, i.version, "done", cx);
  },

  /** POST /issues/:id/clear (Done or a drag out of Needs you); a 409 retries once if the flag is still set. */
  askClear(id, version, how, cx) {
    afterRender(cx, async () => {
      if (!this.api) return;
      try { await this.api.clear(id, version, how); }
      catch (e) {
        if (e instanceof StaleError && e.current?.needsYou) { try { await this.api.clear(id, e.current.version, how); return; } catch (e2) { e = e2; } }
        if (e instanceof StaleError) return; // already cleared elsewhere
        this.toast(`Couldn't clear the flag on #${this.model.issue(id)?.number ?? id}`, e instanceof UnreachableError ? "Can't reach the hub." : e.message, "error", id);
      }
      this.jumped.delete(id);
    });
  },

  /** ⌘↵ or "Add note": a local note on the issue shown. The text leaves the box at once and comes back on failure. */
  addNote(cx) {
    const id = this.replyFor, text = String(this.noteInput.value() ?? "").trim();
    if (!id || !text || !this.api || this.noteSaving) return;
    this.noteSaving = id;
    this.noteError = null;
    this.noteInput.set_value("");
    this.nav.clearDraft(id, "note");
    afterRender(cx, async () => {
      try { await this.api.note(id, text); }
      catch (e) {
        if (this.replyFor === id) this.noteInput.set_value(text); else this.nav.setDraft(id, "note", text);
        this.noteError = e instanceof UnreachableError ? "Can't reach the hub. The note is kept." : `Couldn't add the note: ${e.message}`;
      }
      this.noteSaving = null;
    });
  },
};
