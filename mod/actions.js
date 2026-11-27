// The main copy's actions: the row menu, Start with agent, github.com, the Agents popup, review chips and
// toasts. The hub only reads GitHub, so nothing here writes an issue. Mixed into the Pane class in main.js;
// the decisions are in ./lib.
import { openOverlay, notify, exec, run, focused, panes, spaces, terminals } from "herdr";
import { rowMenuSpec, openAction } from "./lib/nav.js";
import { issueId, githubLink } from "./lib/format.js";
import { startAllowed, startCandidates, isCheckoutOf, launchArgs, startSubtitle, parseLaunch, chipAction, outputTail } from "./lib/runs.js";
import { agentsPopup, agentAction, doAgentAction } from "./lib/issue-agents.js";
import { agentsPopupHeight } from "./ui/popup.js";

const githubUrl = (repo, i) => `https://github.com/${repo}/issues/${i.number}`;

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
    const url = githubLink(i.number != null && this.model.meta?.repo ? githubUrl(this.model.meta.repo, i) : null);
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
    if (action === "copyLink") { cx.write_to_clipboard(i.number != null ? githubUrl(this.model.meta?.repo, i) : `${this.cfg.hubUrl}/issues/${i.id}`); return; }
    if (action === "github") { await this.openOnGithub(i); return; }
    if (action === "start") return this.startWithAgent(i, cx);
  },

  /** Issue-view keys: g opens it on github.com. */
  issueKey(view, a, cx) {
    const i = this.model.issue(view.id);
    if (!i) return false;
    if (a === "github") { void this.openOnGithub(i); return true; }
    return false;
  },

  /** Only the search box takes typing now: the pane has no editors. */
  isEditing() { return !!this.searchFocused; },
};
