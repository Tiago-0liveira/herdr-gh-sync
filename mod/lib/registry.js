// The hub registry as the pane reads it (spec 2026-11-30 §1): ~/.config/herdr-gh-sync/hubs.json, written only by `hgs`.
// Pure: it mirrors src/shared/registry.ts's shape; the pane reads the file with readTextFile every 10 s.

export const DEFAULT_SLEEP_MIN = 30;
export const ANSWERS = ["on", "off", "never"];
const REPO_RE = /^[^/\s]+\/[^/\s]+$/;

export const registryPath = (home) => `${home}/.config/herdr-gh-sync/hubs.json`;

const empty = () => ({ exists: false, sleepAfterMin: DEFAULT_SLEEP_MIN, repos: {} });

function project(p) {
  if (p === "none") return "none";
  if (p && typeof p === "object" && typeof p.id === "string") return { id: p.id, number: typeof p.number === "number" ? p.number : null, title: typeof p.title === "string" ? p.title : null };
  return null;
}

/** text → { exists, sleepAfterMin, repos: { [owner/name]: { answer, port, token, project, repoId } } }. A file that
 *  doesn't parse exists (so the first-run dialog doesn't open over it) and holds no repos (broken: true). */
export function parseRegistry(text) {
  if (!text) return empty();
  let raw;
  try { raw = JSON.parse(text); } catch { return { ...empty(), exists: true, broken: true }; }
  if (!raw || typeof raw !== "object") return { ...empty(), exists: true, broken: true };
  const sleep = Number.isInteger(raw.sleepAfterMin) && raw.sleepAfterMin >= 0 ? raw.sleepAfterMin : DEFAULT_SLEEP_MIN;
  const repos = {};
  for (const [repo, e] of Object.entries(raw.repos && typeof raw.repos === "object" ? raw.repos : {})) {
    if (!REPO_RE.test(repo) || !e || typeof e !== "object") continue;
    repos[repo] = {
      answer: ANSWERS.includes(e.answer) ? e.answer : null,
      port: Number.isInteger(e.port) && e.port > 0 ? e.port : null,
      token: typeof e.token === "string" && e.token ? e.token : null,
      project: project(e.project),
      repoId: typeof e.repoId === "string" ? e.repoId : null,
    };
  }
  // chooseReposShown: the first-run dialog was answered (hgs config set chooseReposShown true); a migration doesn't set it.
  return { exists: true, sleepAfterMin: sleep, repos, ...(raw.chooseReposShown === true ? { chooseReposShown: true } : {}) };
}

/** The registry entry of a repo, matched without case (GitHub names aren't case-sensitive), as [name, entry]. */
export function entryOf(reg, repo) {
  if (!repo || !reg?.repos) return null;
  if (reg.repos[repo]) return [repo, reg.repos[repo]];
  const low = String(repo).toLowerCase();
  const k = Object.keys(reg.repos).find((r) => r.toLowerCase() === low);
  return k ? [k, reg.repos[k]] : null;
}

/** { repo, hubUrl, token } of an on repo's hub, or null (off, never, unknown, or no port/token yet). */
export function hubOf(reg, repo) {
  const found = entryOf(reg, repo);
  if (!found) return null;
  const [name, e] = found;
  if (e.answer !== "on" || !e.port || !e.token) return null;
  return { repo: name, hubUrl: `http://127.0.0.1:${e.port}`, token: e.token };
}

/** The hubs of the given repos (those with a Space open) that are on. */
export function hubsToShow(reg, repos) {
  return repos.map((r) => hubOf(reg, r)).filter(Boolean);
}

/** Before any registry exists, config.json's hub keeps working as one hub (its repo comes from GET /meta). */
export function legacyHub(reg, cfg) {
  if (reg?.exists || !cfg) return null;
  return { repo: null, hubUrl: cfg.hubUrl, token: cfg.token, legacy: true };
}

/** A per-person shared key, keyed by the repo (a hub's port can change): herdr-gh-sync.<name>/<owner/name>/<me>. */
export function personalKey(name, repo, me) {
  return `herdr-gh-sync.${name}/${repo ?? ""}/${me ?? ""}`;
}

export function sameHub(a, b) {
  if (!a || !b) return !a && !b;
  return a.hubUrl === b.hubUrl && a.token === b.token;
}

// ---- the Choose repos dialog's answers (review I3): never overwrite an answer the user didn't change

/** rows: the scan's repos ({ repo, readable, answer }); toggled: { repo: bool } flipped by hand → { repo: true } switched on. */
export function dialogSwitches(rows, toggled = {}) {
  const out = {};
  for (const r of rows ?? []) {
    if (r.readable === false) continue;
    const on = r.repo in toggled ? !!toggled[r.repo] : r.answer === "on";
    if (on) out[r.repo] = true;
  }
  return out;
}

/** What to save. Skip / Not now / Esc (turnOn false): off, only for repos with no answer. Turn on: a repo with no answer
 *  gets on or off; one that has an answer is written only when its switch changed it (or a Project was picked while on).
 *  → [{ repo, answer, project }]. */
export function dialogAnswers({ rows, switches = {}, picks = {}, turnOn = false }) {
  const out = [];
  for (const r of rows ?? []) {
    const prior = r.answer ?? null;
    if (!turnOn) { if (prior == null) out.push({ repo: r.repo, answer: "off", project: null }); continue; }
    const on = !!switches[r.repo];
    const pick = on ? picks[r.repo] ?? null : null;
    if (prior == null) out.push({ repo: r.repo, answer: on ? "on" : "off", project: pick, ...(on && r.repoId ? { repoId: r.repoId } : {}) });
    else if (on && (prior !== "on" || pick)) out.push({ repo: r.repo, answer: "on", project: pick, ...(r.repoId ? { repoId: r.repoId } : {}) });
    else if (!on && prior === "on") out.push({ repo: r.repo, answer: "off", project: null });
  }
  return out;
}

/** The per-person keys that moved from hub URL to repo (v4). */
export const PERSONAL_KEYS = ["filters", "sort", "archiveFold", "boardView", "tableFolds", "tableLayout", "doneSeen"];

/** Keys to carry from the old `<name>/<hub URL>/<me>` to `<name>/<owner/name>/<me>`: only where the old one holds a value
 *  and the new one is empty. read(key) → the shared value. → [{ key, value }]. */
export function legacyKeyMoves({ names = PERSONAL_KEYS, legacyUrl, repo, me, read }) {
  if (!legacyUrl || !repo || !me) return [];
  const out = [];
  for (const n of names) {
    const old = read(`herdr-gh-sync.${n}/${legacyUrl}/${me}`), to = personalKey(n, repo, me);
    if (old != null && read(to) == null) out.push({ key: to, value: old });
  }
  return out;
}
