import type { Store } from "../store/store.ts";
import type { GitHubClient } from "./github.ts";
import type { GhIssue, RepoLabel } from "../shared/types.ts";
import type { RepoMeta } from "./github.ts";
import { linkKey } from "./links.ts";

export const HUB_TEXT_FIELDS = ["Worker", "Created by"] as const;

/** Saves the board's fields, users, labels, milestones and Project name; creates the hub's two text fields if missing. */
export async function refreshBoardMeta(store: Store, gh: GitHubClient, opts: { createMissing: boolean }): Promise<string[]> {
  let fields = await gh.projectFields();
  const created: string[] = [];
  if (opts.createMissing) {
    for (const name of HUB_TEXT_FIELDS) {
      if (fields.some((f) => f.name === name)) continue;
      fields = [...fields, await gh.createTextField(name)];
      created.push(name);
    }
  }
  store.meta.set("fieldDefs", JSON.stringify(fields));
  store.meta.set("assignable", JSON.stringify(await gh.assignableUsers()));
  saveRepoMeta(store, await gh.repoMeta());
  return created;
}

export function saveRepoMeta(store: Store, meta: RepoMeta) {
  store.meta.set("labels", JSON.stringify(meta.labels));
  store.meta.set("milestones", JSON.stringify(meta.milestones));
  store.meta.set("project", JSON.stringify(meta.project));
}

/** The saved labels that carry a color. Labels saved before v2 were bare names: those count as unknown. */
export function savedLabels(raw: string | null): RepoLabel[] {
  const list = raw ? (JSON.parse(raw) as unknown[]) : [];
  return list.filter((l): l is RepoLabel => !!l && typeof l === "object" && typeof (l as RepoLabel).color === "string");
}

/**
 * True when a pulled issue carries a label the hub has no color for, or the saved list predates colors
 * (then even a cycle that pulled nothing re-reads them, once): the cases that pay 1 point to re-read the labels.
 */
export function labelsStale(store: Store, snaps: GhIssue[]): boolean {
  const raw = store.meta.get("labels");
  const known = new Set([...savedLabels(raw).map((l) => l.name), ...unlistedLabels(store)]);
  const legacy = raw ? (JSON.parse(raw) as unknown[]).some((l) => typeof l === "string") : false;
  return legacy || snaps.some((s) => s.labels.some((l) => !known.has(l)));
}

/** Labels a fresh repo read still lacked (it reads the first 100): known, so they don't trigger another read every cycle. */
export function noteUnlistedLabels(store: Store, snaps: GhIssue[]) {
  const known = new Set([...savedLabels(store.meta.get("labels")).map((l) => l.name), ...unlistedLabels(store)]);
  const missing = [...new Set(snaps.flatMap((s) => s.labels).filter((l) => !known.has(l)))];
  if (missing.length) store.meta.set("labelsUnlisted", JSON.stringify([...unlistedLabels(store), ...missing]));
}
const unlistedLabels = (store: Store): string[] => JSON.parse(store.meta.get("labelsUnlisted") ?? "[]");

/**
 * Reads every Project item page, then details (pages of 10) and comments past 100 of the items `want` accepts
 * (default: all). `seen` holds every item on the board, read or not. Writes nothing to GitHub.
 */
export async function readAll(gh: GitHubClient, want: (nodeId: string, assignees: string[] | null) => boolean = () => true): Promise<{ snaps: GhIssue[]; seen: Map<string, string> }> {
  const seen = new Map<string, string>();
  const read: string[] = [];
  let after: string | null = null;
  do {
    const page = await gh.listItems({ after });
    for (const it of page.items) {
      seen.set(it.issueNodeId, it.updatedAt);
      if (want(it.issueNodeId, it.assignees)) read.push(it.issueNodeId);
    }
    after = page.endCursor;
  } while (after);
  const snaps = read.length ? await gh.issueDetails(read) : [];
  for (const s of snaps) {
    while (s.commentsEndCursor) {
      const more = await gh.moreComments(s.nodeId, s.commentsEndCursor);
      s.comments.push(...more.comments);
      s.commentsEndCursor = more.endCursor;
    }
  }
  return { snaps, seen };
}

export async function initHub(deps: { store: Store; gh: GitHubClient; repo?: string }) {
  const { store, gh } = deps;
  const startedAt = store.now().toISOString();
  store.meta.set("hubLogin", await gh.viewerLogin());
  const createdFields = await refreshBoardMeta(store, gh, { createMissing: true });
  const { snaps, seen } = await readAll(gh, (n, a) => store.worthReading(n, a));
  const links = new Set<string>();
  let comments = 0, imported = 0;
  store.tx(() => {
    for (const s of snaps) {
      if (!store.inScope(s.assignees)) continue;
      imported++;
      if (!store.meta.get("repo")) store.meta.set("repo", deps.repo ?? s.repo);
      const i = store.upsertFromGitHub(s, { asBase: true });
      store.setSeen(i.id, seen.get(s.nodeId)!);
      comments += s.comments.length;
      for (const l of s.links) links.add(linkKey(l));
    }
    if (deps.repo) store.meta.set("repo", deps.repo);
    store.meta.set("lastItemsPull", startedAt);
    store.meta.set("lastSearchPull", startedAt);
  });
  return { issues: imported, comments, links: links.size, createdFields };
}
