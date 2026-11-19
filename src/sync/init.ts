import type { Store } from "../store/store.ts";
import type { GitHubClient } from "./github.ts";
import type { GhIssue } from "../shared/types.ts";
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
  const meta = await gh.repoMeta();
  store.meta.set("labels", JSON.stringify(meta.labels));
  store.meta.set("milestones", JSON.stringify(meta.milestones));
  store.meta.set("project", JSON.stringify(meta.project));
  return created;
}

/** Reads every Project item page, then details (pages of 10) and comments past 100. Writes nothing to GitHub but the two text fields. */
export async function readAll(gh: GitHubClient): Promise<{ snaps: GhIssue[]; seen: Map<string, string> }> {
  const seen = new Map<string, string>();
  let after: string | null = null;
  do {
    const page = await gh.listItems({ after });
    for (const it of page.items) seen.set(it.issueNodeId, it.updatedAt);
    after = page.endCursor;
  } while (after);
  const snaps = seen.size ? await gh.issueDetails([...seen.keys()]) : [];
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
  const { snaps, seen } = await readAll(gh);
  const links = new Set<string>();
  let comments = 0;
  store.tx(() => {
    for (const s of snaps) {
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
  return { issues: snaps.length, comments, links: links.size, createdFields };
}
