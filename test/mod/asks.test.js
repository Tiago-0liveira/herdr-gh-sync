import { expect, test } from "bun:test";
import { openQuestions, askTarget, askView, askCard, optionReply, replyArgs, escArgs, sendReply, replyPost, answerRetry, ESC, DISMISS_WAIT_MS, DISMISS_POLL_MS } from "../../mod/lib/asks.js";
import { hubIssue } from "./fixtures.js";
import { typedEntry, typedValid, typedDropTitle, saveTyped, clearRetry, clearFlag, markDonePlan, askKey } from "../../mod/lib/asks.js";


// The Needs you ask (pane-design v3 "The ask block"; spec 2026-11-27 "Clearing the flag").
const FLAG = { at: "2026-11-27T10:00:00Z", by: "mbp", host: "mac.local", terminal: "t3" };
const NOW = Date.parse("2026-11-27T10:04:00Z");
const q = (id, at, o = {}) => ({ id, ghId: null, author: "lead-12", body: `Question ${id}`, createdAt: at, updatedAt: at, deleted: false, local: true, kind: "question", options: null, ...o });
const note = (id, at) => ({ ...q(id, at), kind: "note", body: "a note" });
const flagged = (comments = [q(1, "2026-11-27T10:00:00Z")], o = {}) => hubIssue(12, { needsYou: FLAG, claim: { worker: "lead-12", owner: "tiago", since: "2026-11-27T09:00:00Z", host: "mac.local", terminal: "t3" }, comments, ...o });
const HERE = { terminal: "t3", name: "lead-12", here: true, exists: true };
/** The agent asks again while flagged: the hub keeps the first `at` (src/sync/needs.ts) and adds a new question comment. */
const askedAgain = (i, o = {}) => ({ ...i, ...o, comments: [...(i.comments ?? []), q(2, "2026-11-27T10:03:00Z")] });

test("the dismiss numbers are the plan's", () => {
  expect(ESC).toBe("\u001b");
  expect(DISMISS_WAIT_MS).toBe(3000);
  expect(DISMISS_POLL_MS).toBe(250);
});

test("openQuestions: the questions asked since the flag, oldest first", () => {
  const i = flagged([q(4, "2026-11-27T10:02:00Z"), q(1, "2026-11-27T09:59:00Z"), q(2, "2026-11-27T10:00:00Z"), note(3, "2026-11-27T10:01:00Z")]);
  expect(openQuestions(i).map((c) => c.id)).toEqual([2, 4]);
});

test("openQuestions: none when unflagged", () => {
  expect(openQuestions(hubIssue(12, { needsYou: null, comments: [q(1, "2026-11-27T10:00:00Z")] }))).toEqual([]);
});

test("askTarget: here when the host is this machine's (the agents.js host rule)", () => {
  expect(askTarget(FLAG, { terminals: [{ address: "t3" }], hostname: "Mac" })).toMatchObject({ terminal: "t3", here: true, exists: true });
  expect(askTarget(FLAG, { terminals: [{ address: "t3", name: "lead-12" }], hostname: "Mac" }).name).toBe("lead-12");
  expect(askTarget(FLAG, { terminals: [{ address: "t3" }], hostname: "Mac" }).name).toBe("t3");
});

test("askTarget: elsewhere, missing, unknown", () => {
  expect(askTarget({ ...FLAG, host: "vps" }, { terminals: [{ address: "t3" }], hostname: "Mac" }).here).toBe(false);
  expect(askTarget(FLAG, { terminals: [], hostname: "Mac" }).exists).toBe(false);
  expect(askTarget({ ...FLAG, terminal: null }, { terminals: [{ address: "t3" }], hostname: "Mac" })).toMatchObject({ terminal: null, here: false, exists: false });
  expect(askTarget(null, { terminals: [], hostname: "Mac" })).toMatchObject({ terminal: null, here: false, exists: false });
});

test("askView: a question here can be answered and jumped to", () => {
  const i = flagged();
  const v = askView(i, { target: HERE, blocked: false, now: NOW });
  expect(v).toMatchObject({ kind: "question", canReply: true, canJump: true, canPeek: true, dismissFirst: false, button: "Send", terminal: "t3", session: "lead-12" });
  expect(v.questions).toEqual(openQuestions(i));
});

test("askView: a question whose terminal is blocked dismisses the prompt first", () => {
  expect(askView(flagged(), { target: HERE, blocked: true, now: NOW })).toMatchObject({ kind: "question", canReply: true, dismissFirst: true, button: "Dismiss prompt & send" });
});

test("askView: agent gone keeps the questions, and nothing else works", () => {
  const i = flagged();
  const v = askView(i, { target: { terminal: "t3", name: "t3", here: true, exists: false }, blocked: false, now: NOW });
  expect(v).toMatchObject({ kind: "gone", label: "agent gone", canReply: false, canJump: false, canPeek: false, dismissFirst: false });
  expect(v.questions).toHaveLength(1);
});

test("askView: asked from another machine is a question with no reply and no jump", () => {
  expect(askView(flagged(), { target: { ...HERE, here: false }, blocked: false, now: NOW })).toMatchObject({ kind: "question", canReply: false, canJump: false, canPeek: false });
});

test("askView: waiting for permission (no flag, blocked)", () => {
  const i = hubIssue(12, { claim: { worker: "lead-12", owner: "tiago", since: "2026-11-27T09:00:00Z", host: "mac", terminal: "t3" } });
  expect(askView(i, { target: HERE, blocked: true, now: NOW })).toMatchObject({ kind: "permission", label: "waiting for permission", canReply: true, canJump: true, dismissFirst: true, button: "Dismiss prompt & send", session: "lead-12", options: [] });
  expect(askView(i, { target: { ...HERE, here: false }, blocked: true, now: NOW })).toMatchObject({ canReply: false, canJump: false });
  expect(askView(i, { target: HERE, blocked: false, now: NOW })).toBeNull();
});

test("askView: the newest open question's options", () => {
  const two = flagged([q(1, "2026-11-27T10:00:00Z", { options: ["a"] }), q(2, "2026-11-27T10:02:00Z", { options: ["SQLite", "Postgres"] })]);
  expect(askView(two, { target: HERE, blocked: false, now: NOW }).options).toEqual(["SQLite", "Postgres"]);
  expect(askView(flagged(), { target: HERE, blocked: false, now: NOW }).options).toEqual([]);
});

test("Mark done after a failed save: no reply, no options, one button", () => {
  const i = flagged([q(1, "2026-11-27T10:00:00Z", { options: ["SQLite", "Postgres"] })]);
  expect(askView(i, { target: HERE, blocked: false, now: NOW, typed: true })).toMatchObject({ canReply: false, options: [], button: "Mark done" });
});

test("askView: the head, the hint and the earlier line", () => {
  const two = flagged([q(1, "2026-11-27T09:55:00Z"), q(2, "2026-11-27T10:00:00Z")], { needsYou: { ...FLAG, at: "2026-11-27T09:55:00Z" } });
  const v = askView(two, { target: HERE, blocked: false, now: NOW });
  expect(v).toMatchObject({ head: "lead-12 asks", age: "9m", hint: "Types into lead-12 on this Mac", earlier: "+1 earlier question · 9m", text: "Question 2", done: "Done" });
  expect(askView(flagged(), { target: HERE, blocked: true, now: NOW }).hint).toBe("Presses Esc in lead-12 to dismiss its permission prompt, then types your reply");
  expect(askView(flagged(), { target: { ...HERE, here: false }, blocked: false, now: NOW, machine: "vps" }).hint).toBe("lead-12 runs on vps, not on this Mac. Answer in that terminal, then mark it done.");
  const gone = askView(flagged(), { target: { ...HERE, exists: false }, blocked: false, now: NOW });
  expect(gone).toMatchObject({ head: "Agent gone", age: "asked 4m ago", done: "Dismiss" });
  const perm = askView(hubIssue(12, { claim: { worker: "lead-12", owner: "tiago", since: "x", host: "mac", terminal: "t3" } }), { target: HERE, blocked: true, now: NOW });
  expect(perm).toMatchObject({ head: "Waiting for permission", text: "lead-12 stopped at a permission prompt. Allow it in its terminal, or say here what to do instead.", done: null });
  expect(askView(i12typed(), { target: HERE, blocked: false, now: NOW, typed: true }).hint).toBe("Typed into lead-12, but the hub didn't save the answer. It won't be typed again.");
});
const i12typed = () => flagged();

test("askCard: a question's pill, first line and options hint", () => {
  const i = flagged([q(1, "2026-11-27T10:00:00Z", { body: "Which store?\nmore", options: ["SQLite", "Postgres"] })]);
  expect(askCard(i, { target: HERE, blocked: false, now: NOW })).toMatchObject({ pill: "Question · 4m", line: "Which store?", optionsHint: "2 options", live: true });
  const one = flagged([q(1, "2026-11-27T10:00:00Z", { body: "Which store?", options: ["SQLite"] })]);
  expect(askCard(one, { target: HERE, blocked: false, now: NOW }).optionsHint).toBe("1 option");
  expect(askCard(flagged(), { target: HERE, blocked: false, now: NOW }).optionsHint).toBeNull();
});

test("askCard: permission, gone, none", () => {
  const p = hubIssue(12, { claim: { worker: "lead-12", owner: "tiago", since: "x", host: "mac", terminal: "t3" } });
  expect(askCard(p, { target: HERE, blocked: true, now: NOW })).toMatchObject({ pill: "Permission · <1m", line: "waiting for permission", optionsHint: null, live: true });
  expect(askCard(p, { target: HERE, blocked: true, now: NOW, since: "2026-11-27T10:02:00Z" }).pill).toBe("Permission · 2m");
  expect(askCard(flagged(), { target: { ...HERE, exists: false }, blocked: false, now: NOW })).toMatchObject({ pill: "Agent gone", live: false });
  expect(askCard(hubIssue(12), { target: HERE, blocked: false, now: NOW })).toBeNull();
});

test("optionReply: the n-th option, 1-based, only while a reply can go", () => {
  const v = { options: ["SQLite", "Postgres"], canReply: true };
  expect(optionReply(v, 2)).toBe("Postgres");
  expect(optionReply(v, 3)).toBeNull();
  expect(optionReply(v, 0)).toBeNull();
  expect(optionReply({ ...v, canReply: false }, 1)).toBeNull();
  expect(optionReply(null, 1)).toBeNull();
});

// hc send pastes the text and presses Enter itself (`hc send --help`), so the text carries no "\n"; "--" keeps a
// reply that starts with "-" from reading as an option. Esc is a key press: `hc keys <t> esc` (see Deviations).
test("replyArgs keeps the text whole, one paragraph", () => {
  expect(replyArgs("t3", '  yes "now"\n\n$(rm) -x ')).toEqual(["send", "t3", "--", 'yes "now" $(rm) -x']);
  expect(replyArgs("t3", "-x")).toEqual(["send", "t3", "--", "-x"]);
});

test("replyArgs blank", () => {
  expect(replyArgs("t3", "  ")).toBeNull();
  expect(replyArgs("t3", "\n\t")).toBeNull();
});

test("escArgs presses Esc", () => {
  expect(escArgs("t3")).toEqual(["keys", "t3", "esc"]);
});

const ok = { code: 0, stdout: "", stderr: "" };
function deps({ blocked = [], throwOn = null, code = 0 } = {}) {
  const calls = [], sleeps = [];
  let t = 0, polls = 0;
  return {
    calls, sleeps, polls: () => polls,
    exec: async (a) => { calls.push(a); if (throwOn && a[0] === throwOn) throw new Error("no such terminal"); return { ...ok, code }; },
    isBlocked: () => { polls++; return typeof blocked === "function" ? blocked() : blocked.length ? blocked.shift() : false; },
    sleep: async (ms) => { sleeps.push(ms); t += ms; },
    now: () => t,
  };
}
const plainView = { kind: "question", terminal: "t3", session: "lead-12", canReply: true, dismissFirst: false, options: [] };
const dismissView = { ...plainView, dismissFirst: true };

test("sendReply plain: one send; isBlocked never asked", async () => {
  const d = deps();
  expect(await sendReply(plainView, "yes", d)).toEqual({ typed: true, hint: null });
  expect(d.calls).toEqual([["send", "t3", "--", "yes"]]);
  expect(d.polls()).toBe(0);
});

test("sendReply dismisses first, polling every 250 ms", async () => {
  const d = deps({ blocked: [true, true, true, false] }); // the first answer is the check before Esc
  expect(await sendReply(dismissView, "yes", d)).toMatchObject({ typed: true });
  expect(d.calls).toEqual([["keys", "t3", "esc"], ["send", "t3", "--", "yes"]]);
  expect(d.sleeps).toEqual([250, 250]);
});

test("sendReply times out: Esc only, nothing typed", async () => {
  const d = deps({ blocked: () => true });
  expect(await sendReply(dismissView, "yes", d)).toEqual({ typed: false, hint: "lead-12 still waits for permission; nothing was typed" });
  expect(d.calls).toEqual([["keys", "t3", "esc"]]);
  expect(d.polls()).toBeLessThanOrEqual(13); // the check before Esc, then at most 12 polls
  expect(d.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(DISMISS_WAIT_MS);
});

test("sendReply terminal gone", async () => {
  const d = deps({ throwOn: "keys", blocked: [true] });
  expect(await sendReply(dismissView, "yes", d)).toEqual({ typed: false, hint: "That terminal is gone" });
  expect(d.calls).toHaveLength(1);
});

test("sendReply: hc refusing is nothing typed, and the reply is kept", async () => {
  const d = deps({ code: 1 });
  expect(await sendReply(plainView, "yes", d)).toEqual({ typed: false, hint: "Couldn't type into lead-12. Your reply is kept." });
});

test("sendReply blank", async () => {
  const d = deps();
  expect(await sendReply(plainView, "  ", d)).toEqual({ typed: false, hint: null });
  expect(d.calls).toEqual([]);
});

test("sendReply sends nothing when the view can't reply", async () => {
  const d = deps();
  expect(await sendReply({ ...plainView, canReply: false }, "yes", d)).toEqual({ typed: false, hint: null });
  expect(d.calls).toEqual([]);
});

test("an option goes through sendReply like typed text", async () => {
  const view = { ...dismissView, options: ["SQLite", "Postgres"] };
  const d = deps({ blocked: [true, false] });
  const text = optionReply(view, 1);
  expect(text).toBe("SQLite");
  expect(await sendReply(view, text, d)).toMatchObject({ typed: true });
  expect(d.calls).toEqual([["keys", "t3", "esc"], ["send", "t3", "--", "SQLite"]]);
  expect(replyPost(view, "SQLite")).toEqual({ route: "answer", text: "SQLite" });
});

test("replyPost: an answer for a question, a note for a permission prompt", () => {
  expect(replyPost({ kind: "question", session: "lead-12" }, "yes")).toEqual({ route: "answer", text: "yes" });
  expect(replyPost({ kind: "permission", session: "lead-12" }, "use the sandbox token")).toEqual({ route: "note", text: "typed into lead-12: use the sandbox token" });
  expect(replyPost({ kind: "question", session: "lead-12" }, " a\nb ")).toEqual({ route: "answer", text: "a b" });
});

test("answerRetry: the same question retries with the new version; otherwise a toast", () => {
  const before = flagged();
  expect(answerRetry(before, { ...before, version: 9 })).toEqual({ action: "retry", version: 9 });
  expect(answerRetry(before, { ...before, version: 9, needsYou: null })).toEqual({ action: "toast", title: "#12 was answered elsewhere" });
  expect(answerRetry(before, askedAgain(before, { version: 9 }))).toEqual({ action: "toast", title: "#12 has a new question" });
});

test("askView: after Go to terminal, Done comes first; hub unreachable turns replies and Done off, not the terminal", () => {
  const j = askView(flagged(), { target: HERE, blocked: false, now: NOW, jumpedAt: NOW - 120_000 });
  expect(j).toMatchObject({ hint: "You went to lead-12 2m ago. Answered there?", doneFirst: true, canReply: true });
  expect(askView(flagged(), { target: HERE, blocked: false, now: NOW }).doneFirst).toBe(false);
  const off = askView(flagged(), { target: HERE, blocked: false, now: NOW, offline: true });
  expect(off).toMatchObject({ canReply: false, canJump: true, canPeek: true, doneOff: true, hint: "Can't reach the hub" });
  expect(optionReply({ ...off, options: ["a"] }, 1)).toBeNull();
});

// ------------------------------------------------------------------ fix round 1: every save and clear keeps its question


const stale = (current) => Object.assign(new Error("stale version"), { status: 409, current });
function fakeApi(answers = []) {
  const calls = [];
  const step = async (name, args) => { calls.push([name, ...args]); const r = answers.shift(); if (r instanceof Error) throw r; return r ?? {}; };
  return { calls, answer: (...a) => step("answer", a), note: (...a) => step("note", a), clear: (...a) => step("clear", a) };
}

test("a typed entry keeps the version and the newest open question of the moment the reply went", () => {
  const i = flagged(undefined, { version: 7 });
  const e = typedEntry(i, { kind: "question", session: "lead-12" }, "yes");
  expect(e).toMatchObject({ version: 7, key: 1, text: "yes", post: { route: "answer", text: "yes" }, unsure: false });
});

test("askKey: the newest open question's id; the flag's at when it has no question; null when unflagged", () => {
  expect(askKey(flagged())).toBe(1);
  expect(askKey(askedAgain(flagged()))).toBe(2);
  expect(askKey(flagged([]))).toBe(`at:${FLAG.at}`);
  expect(askKey(hubIssue(12))).toBeNull();
});

test("saveTyped posts the answer with the captured version, not the issue's newer one", async () => {
  const e = typedEntry(flagged([], { version: 7 }), { kind: "question", session: "lead-12" }, "yes");
  const api = fakeApi();
  expect(await saveTyped("12", e, api)).toEqual({ saved: true });
  expect(api.calls).toEqual([["answer", "12", "yes", 7]]);
});

test("saveTyped: a 409 with the same question retries once; a new question or a cleared flag toasts", async () => {
  const before = flagged(undefined, { version: 7 });
  const e = typedEntry(before, { kind: "question", session: "lead-12" }, "yes");
  const same = fakeApi([stale({ ...before, version: 8 })]);
  expect(await saveTyped("12", e, same)).toEqual({ saved: true });
  expect(same.calls).toEqual([["answer", "12", "yes", 7], ["answer", "12", "yes", 8]]);
  const fresh = fakeApi([stale(askedAgain(before, { version: 9 }))]); // a second question, same flag at
  expect(await saveTyped("12", e, fresh)).toEqual({ saved: true, toast: "#12 has a new question" });
  expect(fresh.calls).toHaveLength(1);
  const gone = fakeApi([stale({ ...before, version: 9, needsYou: null })]);
  expect(await saveTyped("12", e, gone)).toEqual({ saved: true, toast: "#12 was answered elsewhere" });
  const down = fakeApi([new Error("can't reach the hub")]);
  await expect(saveTyped("12", e, down)).rejects.toThrow("can't reach the hub");
});

test("saveTyped on a permission-only card writes the note", async () => {
  const p = hubIssue(12, { claim: { worker: "lead-12", owner: "tiago", since: "x", host: "mac", terminal: "t3" } });
  const api = fakeApi();
  expect(await saveTyped("12", typedEntry(p, { kind: "permission", session: "lead-12" }, "use the token"), api)).toEqual({ saved: true });
  expect(api.calls).toEqual([["note", "12", "typed into lead-12: use the token"]]);
});

test("a typed entry is dropped once its flag is gone or replaced", () => {
  const e = typedEntry(flagged(), { kind: "question", session: "lead-12" }, "yes");
  expect(typedValid(e, flagged())).toBe(true);
  expect(typedValid(e, { ...flagged(), needsYou: null })).toBe(false);
  expect(typedValid(e, askedAgain(flagged()))).toBe(false); // a second question while flagged: Mark done won't answer it
  expect(typedDropTitle(e, askedAgain(flagged()))).toBe("#12 has a new question");
  expect(typedDropTitle(e, { ...flagged(), needsYou: null })).toBeNull();
  expect(typedValid(e, null)).toBe(false);
});

test("clearRetry: retry only for the question the person acted on", () => {
  expect(clearRetry(1, { ...flagged(), version: 9 })).toEqual({ action: "retry", version: 9 });
  expect(clearRetry(1, { ...flagged(), needsYou: null })).toEqual({ action: "done" });
  expect(clearRetry(1, askedAgain(flagged(), { version: 9 }))).toEqual({ action: "toast", title: "#12 has a new question" });
});

test("clearFlag: Done or a drag on question A never clears question B", async () => {
  const same = fakeApi([stale({ ...flagged(), version: 9 })]);
  expect(await clearFlag("12", { version: 4, key: 1, how: "drag" }, same)).toEqual({ cleared: true });
  expect(same.calls).toEqual([["clear", "12", 4, "drag"], ["clear", "12", 9, "drag"]]);
  const other = fakeApi([stale(askedAgain(flagged(), { version: 9 }))]);
  expect(await clearFlag("12", { version: 4, key: 1, how: "done" }, other)).toEqual({ cleared: false, toast: "#12 has a new question" });
  expect(other.calls).toHaveLength(1);
  const done = fakeApi([stale({ ...flagged(), needsYou: null })]);
  expect(await clearFlag("12", { version: 4, key: 1, how: "done" }, done)).toEqual({ cleared: true });
});

test("the ask block's Esc comes from the asker terminal's own status, not the claim's", () => {
  // The claim's lead is blocked (the card sits in Needs you), but the asker's terminal isn't at a prompt.
  const v = askView(flagged(), { target: HERE, blocked: true, atPrompt: false, now: NOW });
  expect(v).toMatchObject({ dismissFirst: false, button: "Send" });
  expect(askView(flagged(), { target: HERE, blocked: true, atPrompt: true, now: NOW }).dismissFirst).toBe(true);
});

test("sendReply presses Esc only if the terminal is still blocked when it sends", async () => {
  const d = deps({ blocked: [false] });
  expect(await sendReply(dismissView, "yes", d)).toEqual({ typed: true, hint: null });
  expect(d.calls).toEqual([["send", "t3", "--", "yes"]]);
  const b = deps({ blocked: [true, true, false] }); // blocked at send time, still blocked once, then free
  expect(await sendReply(dismissView, "yes", b)).toMatchObject({ typed: true });
  expect(b.calls).toEqual([["keys", "t3", "esc"], ["send", "t3", "--", "yes"]]);
  expect(b.sleeps).toEqual([250]);
});

test("sendReply: a throw on the send step may have typed: never resendable", async () => {
  const d = deps({ throwOn: "send" });
  const r = await sendReply(plainView, "yes", d);
  expect(r).toEqual({ typed: false, unsure: true, hint: "Couldn't tell whether lead-12 got the reply. It won't be typed again." });
  const e = deps({ throwOn: "keys", blocked: [true] });
  expect(await sendReply(dismissView, "yes", e)).toEqual({ typed: false, hint: "That terminal is gone" });
});

test("an unsure entry leaves Mark done, which clears the flag instead of saving an answer that may not have been typed", () => {
  const i = flagged();
  const sure = typedEntry(i, { kind: "question", session: "lead-12" }, "yes");
  const unsure = typedEntry(i, { kind: "question", session: "lead-12" }, "yes", { unsure: true });
  expect(markDonePlan(sure)).toBe("save");
  expect(markDonePlan(unsure)).toBe("clear");
  expect(markDonePlan(typedEntry(hubIssue(12), { kind: "permission", session: "lead-12" }, "x", { unsure: true }))).toBe("drop");
  const v = askView(i, { target: HERE, blocked: false, now: NOW, typed: true, unsure: true });
  expect(v).toMatchObject({ canReply: false, button: "Mark done", hint: "Couldn't tell whether lead-12 got the reply. It won't be typed again." });
});
