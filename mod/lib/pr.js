// A linked PR's state, review and checks (spec 2026-11-23 §2): the view the Table cell, the detail pane's
// Development section and the tooltip draw. Pure. A PR the hub saved before 23 Nov has no review or check
// fields: it shows its state only.
import { ago } from "./format.js";

const STATE = {
  draft: { icon: "git-pull-request-draft", tone: "muted", word: "Draft" },
  open: { icon: "git-pull-request", tone: "ansi2", word: "Open" },
  merged: { icon: "git-merge", tone: "ansi5", word: "Merged" },
  closed: { icon: "git-pull-request-closed", tone: "ansi1", word: "Closed" },
};
const REVIEW = {
  approved: { icon: "user-check", tone: "ansi2", word: "Approved" },
  changes: { icon: "user-x", tone: "blocked", word: "Changes requested" },
  none: { icon: "user", tone: "dim", word: "No review yet" },
};
const CHECKS = {
  failed: { icon: "circle-x", tone: "blocked" },
  running: { icon: "clock", tone: "working" },
  passed: { icon: "circle-check", tone: "muted" },
};

function stateOf(pr) {
  const s = String(pr.state ?? "").toUpperCase();
  if (s === "MERGED") return "merged";
  if (s === "CLOSED") return "closed";
  return pr.draft ? "draft" : "open";
}

/** GhPr → { number, url, title, state, review, checks }; review and checks only for an open PR with the new fields. */
export function prView(pr) {
  if (!pr) return null;
  const state = stateOf(pr);
  const live = (state === "open" || state === "draft") && pr.reviewsOnHead !== undefined;
  let review = null, checks = null;
  if (live) {
    const count = Number(pr.reviewsOnHead) || 0;
    const kind = pr.review === "APPROVED" ? "approved" : pr.review === "CHANGES_REQUESTED" ? "changes" : "none";
    review = { kind, count, stale: count === 0 };
    const c = pr.checks;
    if (c && c.total > 0) {
      if (c.failed > 0) checks = { kind: "failed", n: c.failed, total: c.total };
      else if (c.running > 0) checks = { kind: "running", n: (c.passed ?? 0) + (c.failed ?? 0), total: c.total };
      else checks = { kind: "passed", n: c.total, total: c.total };
    }
  }
  return { number: pr.number, url: pr.url ?? "", title: pr.title ?? "", state, review, checks };
}

/** What the Linked PRs cell draws, mode "words" (360 px and up), "full" or "compact" (under 200 px). */
export function prCell(view, mode) {
  if (!view) return null;
  const st = STATE[view.state] ?? STATE.open;
  const words = mode === "words", compact = mode === "compact";
  let review = null;
  if (view.review) {
    const r = REVIEW[view.review.kind] ?? REVIEW.none;
    review = { icon: r.icon, tone: view.review.stale ? "dim" : r.tone, count: String(view.review.count), word: words ? r.word : null };
  }
  let checks = null;
  if (view.checks) {
    const c = view.checks, k = CHECKS[c.kind];
    const text = !words ? String(c.n) : c.kind === "failed" ? `${c.n} of ${c.total} failed` : c.kind === "running" ? `${c.n} of ${c.total} done` : `${c.n} passed`;
    checks = { icon: k.icon, tone: k.tone, text, of: !words && !compact && c.kind !== "passed" ? `/${c.total}` : null };
  }
  return { icon: st.icon, tone: st.tone, number: `#${view.number}`, word: compact ? null : st.word, review, checks };
}

const by = (pr) => ((pr.reviewers ?? []).length ? ` by ${(pr.reviewers ?? []).map((l) => `@${l}`).join(", ")}` : "");
const reviewsSince = (n) => `${n} review${n === 1 ? "" : "s"} since the last commit`;

function reviewLine(pr, v) {
  if (!v.review) return null;
  const { kind, count } = v.review;
  const decision = kind === "approved" ? "Approved" : kind === "changes" ? "Changes requested" : null;
  if (count === 0) return decision ? `${decision} · no review since the last commit` : "No review since the last commit";
  return decision ? `${decision}${by(pr)} · ${reviewsSince(count)}` : `${reviewsSince(count)}${by(pr)}`.replace(/^./, (c) => c.toUpperCase());
}

function checksLine(pr, v, sep) {
  const c = v.checks;
  if (!c) return null;
  if (c.kind === "failed") {
    const names = (pr.failedChecks ?? []).filter(Boolean);
    return `${c.n} of ${c.total} checks failed${names.length ? `${sep}${names.join(", ")}` : ""}`;
  }
  if (c.kind === "running") return `${c.n} of ${c.total} checks done`;
  return `All ${c.total} checks passed`;
}

/** The two Development lines under a PR row; null for a part without data. */
export function prLines(pr) {
  const v = prView(pr);
  if (!v) return { review: null, checks: null };
  return { review: reviewLine(pr, v), checks: checksLine(pr, v, " · ") };
}

/** "#33 CLI: parse arguments (#10) · Open · Changes requested by @jma · 1 review since the last commit (879ea7d, 14 min ago) · 2 of 5 checks failed: lint, test". */
export function prTooltip(pr, now) {
  const v = prView(pr);
  if (!v) return "";
  const parts = [`#${v.number} ${v.title}`.trim(), (STATE[v.state] ?? STATE.open).word];
  const r = reviewLine(pr, v);
  if (r) parts.push(pr.headOid ? `${r} (${String(pr.headOid).slice(0, 7)}${pr.headAt ? `, ${ago(pr.headAt, now)}` : ""})` : r);
  const c = checksLine(pr, v, ": ");
  if (c) parts.push(c);
  return parts.join(" · ");
}
