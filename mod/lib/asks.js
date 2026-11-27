// The Needs you ask (spec 2026-11-27 "Clearing the flag"; pane-design v3 "The ask block"): the open questions, the
// terminal a reply goes to, the issue view's ask block and the compact card's pill, the hc args, the reply sequence
// (dismissing a permission prompt first), what is saved after it, and the 409 retry. Pure: imports format.js only.
import { short, issueId } from "./format.js";

export const ESC = "\u001b", DISMISS_WAIT_MS = 3000, DISMISS_POLL_MS = 250;

const ms = (iso) => { const t = iso == null ? NaN : Date.parse(iso); return Number.isFinite(t) ? t : 0; };
/** agents.js's host rule: "Mac.local", "mac" and "mac.lan" are one machine. */
const norm = (h) => (h ? String(h).toLowerCase().replace(/\.local$/, "").split(".")[0] : null);
const firstLine = (c) => String(c?.body ?? "").split("\n")[0].trim();
/** One paragraph: runs of whitespace (line breaks too) become one space. The text is typed into a terminal. */
const paragraph = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** The local questions asked since the flag was set, oldest first; [] when unflagged. */
export function openQuestions(issue) {
  const flag = issue?.needsYou;
  if (!flag) return [];
  const t0 = ms(flag.at);
  return (issue.comments ?? []).filter((c) => c.local && c.kind === "question" && !c.deleted && ms(c.createdAt) >= t0)
    .sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
}

/**
 * Where a reply goes. at: the flag, or the claim for a permission-only card ({ host, terminal }).
 * live: { terminals: Herdr's terminals() here, hostname: this machine's }. here: the host is this machine; exists: the
 * terminal is in Herdr's live state here. One on another machine can't be seen from here, so it counts as existing.
 */
export function askTarget(at, { terminals = [], hostname = null } = {}) {
  const terminal = at?.terminal ?? null;
  if (!terminal) return { terminal: null, name: null, here: false, exists: false };
  const here = !!at.host && !!hostname && norm(at.host) === norm(hostname);
  const t = here ? terminals.find((x) => x?.address === terminal) : null;
  return { terminal, name: t?.name || terminal, here, exists: here ? !!t : true, host: at.host ?? null };
}

function kindOf(issue, target, blocked) {
  if (issue.needsYou) return target?.exists ? "question" : "gone";
  return blocked ? "permission" : null;
}

/**
 * The issue view's ask block, or null when the issue isn't in Needs you.
 * ctx: { target (askTarget), blocked (Herdr reports that terminal blocked), now, typed (a reply was typed but its save
 * failed: only Mark done is left), machine? (the asker's machine, for the hint), jumpedAt? (ms of the last Go to
 * terminal: Done comes first), offline? (the hub is unreachable: no reply and no Done; the terminal still works) }.
 */
export function askView(issue, { target, blocked = false, now = Date.now(), typed = false, machine = null, jumpedAt = null, offline = false }) {
  const kind = kindOf(issue, target, blocked);
  if (!kind) return null;
  const questions = openQuestions(issue), newest = questions.at(-1) ?? null;
  const session = target?.name ?? issue.claim?.worker ?? "the agent";
  const reachable = !!target?.here && !!target?.exists;
  const canReply = kind !== "gone" && reachable && !typed && !offline;
  const dismissFirst = canReply && !!blocked;
  const flag = issue.needsYou;
  const label = kind === "gone" ? "agent gone" : kind === "permission" ? "waiting for permission" : `${session} asks`;
  const head = kind === "gone" ? "Agent gone" : kind === "permission" ? "Waiting for permission" : `${session} asks`;
  const age = flag ? (kind === "gone" ? `asked ${short(flag.at, now)} ago` : short(flag.at, now)) : null;
  const earlier = questions.length > 1 ? `+${questions.length - 1} earlier question${questions.length > 2 ? "s" : ""} · ${short(questions[0].createdAt, now)}` : null;
  const text = kind === "permission" ? `${session} stopped at a permission prompt. Allow it in its terminal, or say here what to do instead.` : String(newest?.body ?? "");
  let hint = null;
  if (offline) hint = "Can't reach the hub";
  else if (typed) hint = `Typed into ${session}, but the hub didn't save the answer. It won't be typed again.`;
  else if (kind === "gone") hint = null;
  else if (!reachable) hint = `${session} runs on ${machine ?? target?.host ?? "another machine"}, not on this Mac. Answer in that terminal, then mark it done.`;
  else if (jumpedAt != null && flag) hint = `You went to ${session} ${short(jumpedAt, now)} ago. Answered there?`;
  else if (dismissFirst) hint = `Presses Esc in ${session} to dismiss its permission prompt, then types your reply`;
  else hint = `Types into ${session} on this Mac`;
  return {
    kind, label, head, age, earlier, text, questions, options: typed ? [] : newest?.options ?? [],
    canReply, canJump: kind !== "gone" && reachable, canPeek: kind !== "gone" && reachable, dismissFirst,
    button: typed ? "Mark done" : dismissFirst ? "Dismiss prompt & send" : "Send",
    done: !flag ? null : kind === "gone" ? "Dismiss" : typed ? "Mark done" : "Done",
    doneFirst: jumpedAt != null && !!flag && !typed, doneOff: offline,
    hint, hintError: typed, placeholder: kind === "permission" ? `Tell ${session} what to do instead` : newest?.options?.length ? `Or type a reply to ${session}` : `Reply to ${session}`,
    typed, terminal: target?.terminal ?? null, session, live: kind !== "gone",
  };
}

/** The compact card or row (no controls): the kind pill, the first line, "N options". ctx: { target, blocked, now, since? (blocked since) } */
export function askCard(issue, { target, blocked = false, now = Date.now(), since = null }) {
  const kind = kindOf(issue, target, blocked);
  if (!kind) return null;
  const newest = openQuestions(issue).at(-1) ?? null;
  const n = newest?.options?.length ?? 0;
  const optionsHint = kind === "permission" || !n ? null : `${n} option${n === 1 ? "" : "s"}`;
  const pill = kind === "gone" ? "Agent gone" : kind === "permission" ? `Permission · ${short(since ?? now, now)}` : `Question · ${short(issue.needsYou.at, now)}`;
  return { kind, pill, live: kind !== "gone", line: kind === "permission" ? "waiting for permission" : firstLine(newest), optionsHint };
}

/** 1-based → the n-th option's text, or null (no such option, or the block can't reply). */
export function optionReply(view, n) {
  if (!view?.canReply || !Number.isInteger(n) || n < 1) return null;
  return view.options?.[n - 1] ?? null;
}

/** `hc send <t> -- <text>`: hc pastes the text and presses Enter. One paragraph; null for blank text. */
export function replyArgs(terminal, text) {
  const t = paragraph(text);
  return t ? ["send", terminal, "--", t] : null;
}

/** `hc keys <t> esc`: a key press (hc send would paste it and press Enter, which answers the prompt). */
export function escArgs(terminal) {
  return ["keys", terminal, "esc"];
}

/**
 * Types a reply. deps: { exec(args) → { code } (hc), isBlocked() → bool, sleep(ms), now() → ms }.
 * At a permission prompt (view.dismissFirst) it presses Esc and waits until Herdr stops reporting the agent blocked,
 * polling every DISMISS_POLL_MS for at most DISMISS_WAIT_MS; on the deadline nothing is typed. → { typed, hint }.
 */
export async function sendReply(view, text, { exec, isBlocked, sleep, now }) {
  const args = replyArgs(view?.terminal, text);
  if (!args || !view?.canReply || !view.terminal) return { typed: false, hint: null };
  const session = view.session ?? view.terminal;
  const run = async (a) => {
    try { const r = await exec(a); return r && typeof r.code === "number" && r.code !== 0 ? "failed" : "ok"; } catch { return "gone"; }
  };
  const fail = (r) => ({ typed: false, hint: r === "gone" ? "That terminal is gone" : `Couldn't type into ${session}. Your reply is kept.` });
  if (view.dismissFirst) {
    const r = await run(escArgs(view.terminal));
    if (r !== "ok") return fail(r);
    const t0 = now();
    for (;;) {
      if (!isBlocked()) break;
      if (now() - t0 + DISMISS_POLL_MS >= DISMISS_WAIT_MS) return { typed: false, hint: `${session} still waits for permission; nothing was typed` };
      await sleep(DISMISS_POLL_MS);
    }
  }
  const r = await run(args);
  return r === "ok" ? { typed: true, hint: null } : fail(r);
}

/** What is saved once the reply was typed: the answer to a question, or a local note on a permission-only card. */
export function replyPost(view, text) {
  const t = paragraph(text);
  return view.kind === "permission" ? { route: "note", text: `typed into ${view.session}: ${t}` } : { route: "answer", text: t };
}

/** A 409 on the answer: the same question still open retries once with the issue's new version; else a toast. */
export function answerRetry(before, current) {
  const id = issueId(current ?? before);
  if (!current?.needsYou) return { action: "toast", title: `${id} was answered elsewhere` };
  if (before?.needsYou?.at !== current.needsYou.at) return { action: "toast", title: `${id} has a new question` };
  return { action: "retry", version: current.version };
}
