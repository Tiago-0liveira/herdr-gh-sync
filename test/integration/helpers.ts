import { Store } from "../../src/store/store.ts";
import { Auth } from "../../src/hub/auth.ts";
import { EventHub } from "../../src/hub/events.ts";
import { createApi, type SyncControl } from "../../src/hub/api.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import type { CycleReport, ProjectFieldDef, SyncStatus } from "../../src/shared/types.ts";
import { ghIssue, REPO } from "../fakes/factory.ts";

export const FIELD_DEFS: ProjectFieldDef[] = [
  { id: "F_status", name: "Status", dataType: "SINGLE_SELECT", options: [
    { id: "o1", name: "Backlog", color: "GREEN" }, { id: "o2", name: "Ready", color: "BLUE" }, { id: "o3", name: "In progress", color: "YELLOW" },
    { id: "o4", name: "In review", color: "PURPLE" }, { id: "o5", name: "Done", color: "ORANGE" }] },
  { id: "F_prio", name: "Priority", dataType: "SINGLE_SELECT", options: [{ id: "p0", name: "P0", color: "RED" }, { id: "p1", name: "P1", color: "ORANGE" }, { id: "p2", name: "P2", color: "GRAY" }] },
  { id: "F_size", name: "Size", dataType: "SINGLE_SELECT", options: ["XS", "S", "M", "L", "XL"].map((n) => ({ id: n, name: n, color: "GRAY" })) },
  { id: "F_est", name: "Estimate", dataType: "NUMBER", options: [] },
  { id: "F_worker", name: "Worker", dataType: "TEXT", options: [] },
];

export function idleStatus(): SyncStatus {
  return { repo: REPO, project: "herdr-gh-sync sandbox", lastCycle: null, nextCycleAt: null, running: false, queueLength: 0, errors: [], budget: null, paused: null, recent: [], cycleIntervalS: 300 };
}

export function makeHub(opts: { sync?: Partial<SyncControl> } = {}) {
  const store = new Store(":memory:", { now: () => new Date("2026-11-19T10:00:00Z") });
  store.meta.set("repo", REPO);
  store.meta.set("project", JSON.stringify({ title: "herdr-gh-sync sandbox", number: 5, url: "https://github.com/users/Tiago-0liveira/projects/5" }));
  store.meta.set("fieldDefs", JSON.stringify(FIELD_DEFS));
  store.meta.set("assignable", JSON.stringify(["Tiago-0liveira"]));
  store.meta.set("labels", JSON.stringify([
    { name: "chore", color: "ededed", description: null },
    { name: "bug", color: "d73a4a", description: "Something isn't working" },
    { name: "enhancement", color: "a2eeef", description: "New feature or request" },
  ]));
  store.meta.set("milestones", JSON.stringify(["v0.1", "v0.2"]));
  store.upsertFromGitHub(ghIssue(7, { projectFields: { Status: "Backlog" } }), { asBase: true });
  store.upsertFromGitHub(ghIssue(12, { labels: ["bug"], projectFields: { Status: "Ready" } }), { asBase: true });
  store.upsertFromGitHub(ghIssue(13, { labels: ["chore"], projectFields: { Status: "Ready" } }), { asBase: true });
  const auth = new Auth(store);
  const events = new EventHub();
  const ran: { force: boolean; dryRun: boolean }[] = [];
  const sync: SyncControl = {
    status: () => ({ ...idleStatus(), queueLength: store.queueLength() }),
    runNow: async (o) => { ran.push(o); return { startedAt: "", finishedAt: "", pulled: 0, pushed: 0, held: 0, failed: 0, conflicts: 0, points: 0 } as CycleReport; },
    ...opts.sync,
  };
  const handle = createApi({ store, auth, events, sync, options: new StoreOptions(store) });
  const tokens = { admin: auth.issue("tiago", "admin"), write: auth.issue("alex", "write"), read: auth.issue("viewer", "read"), mbp: auth.issue("mbp", "write", "tiago") };
  const call = async (method: string, path: string, token: string | null, body?: unknown) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await handle(new Request(`http://hub${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return { store, auth, events, sync, handle, tokens, call, ran };
}
