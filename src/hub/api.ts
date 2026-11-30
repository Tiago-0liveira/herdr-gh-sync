import type { Store } from "../store/store.ts";
import type { Auth, Identity } from "./auth.ts";
import { ROLE_RANK, checkIdentity } from "./auth.ts";
import type { EventHub } from "./events.ts";
import type { CycleReport, EventType, FieldName, HubIssue, Json, ProjectFieldDef, ProjectRef, RepoLabel, Role, SyncStatus } from "../shared/types.ts";
import { nextProgress } from "../shared/agent-runs.ts";
import { checkOptions } from "../sync/needs.ts";
import { BusyError, ForbiddenError, NotFoundError, ScopeError, StaleVersionError, StateError, ValidationError } from "../shared/errors.ts";

export interface SyncControl {
  status(): SyncStatus;
  runNow(): Promise<CycleReport>;
  /** Activity: POST /activity ("pane") or any request with `x-hgs-client: cli` ("cli"). Wakes an asleep hub. */
  /** fetch: false when the request runs its own fetch right after (POST /sync/run, POST /project): no second one. */
  activity?(source: "pane" | "cli", opts?: { fetch?: boolean }): void;
  /** A pane's /events socket opened (+1) or closed (−1). */
  panes?(delta: 1 | -1): void;
  /** POST /project: switch now, save in store meta, fetch once. */
  chooseProject?(p: ProjectRef | "none"): void;
}
export interface FieldOptions {
  assignable(): string[];
  fieldDefs(): ProjectFieldDef[];
  labels(): string[];
  labelInfo(): RepoLabel[];
  repo(): string;
  project(): { title: string; number: number; url: string };
}
export interface ApiDeps { store: Store; auth: Auth; events: EventHub; sync: SyncControl; options: FieldOptions }

const AGENT_RE = /^[a-z0-9._-]{1,40}$/;
export const MAX_TEXT = 65_536;
const CLEAR_HOW = ["done", "resume", "drag"] as const;

interface Ctx { req: Request; url: URL; params: Record<string, string>; me: Identity; body: any }
type Handler = (d: ApiDeps, c: Ctx) => Promise<Response> | Response;
interface Route { method: string; path: string; role: Role; handler: Handler }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (body: unknown) => json(200, body);

function publishIssue(d: ApiDeps, type: EventType, issue: HubIssue, by: string) {
  d.events.publish(type, { issue: issue as unknown as Json, by });
}

/** A note's text: a string of 1–65 536 characters after trim, trimmed. */
function textBody(body: any, field: string): string {
  const t = typeof body?.[field] === "string" ? (body[field] as string).trim() : "";
  if (t === "") throw new ValidationError(`${field} must be a non-empty string`, { field });
  if (t.length > MAX_TEXT) throw new ValidationError(`${field} is over ${MAX_TEXT} characters`, { field, max: MAX_TEXT });
  return t;
}
function versionOf(body: any): number {
  if (typeof body?.version !== "number") throw new ValidationError("version is required", { field: "version" });
  return body.version;
}

function mustIssue(d: ApiDeps, id: string): HubIssue {
  const i = d.store.getIssue(id);
  if (!i) throw new NotFoundError(`issue ${id} not found`);
  return i;
}

const TABLE: Route[] = [
  { method: "GET", path: "/meta", role: "read", handler: (d, c) => ok({
    me: { ...c.me, needsYou: d.store.flaggedIds() }, repo: d.options.repo(), project: d.options.project(),
    fields: d.options.fieldDefs().map((f) => ({ name: f.name, dataType: f.dataType, options: f.options.map((o) => ({ name: o.name, color: o.color })) })),
    assignable: d.options.assignable(), labels: d.options.labels(),
    labelColors: Object.fromEntries(d.options.labelInfo().map((l) => [l.name, l.color])),
    steps: d.store.steps(),
  }) },
  { method: "GET", path: "/issues", role: "read", handler: (d, c) => {
    const q = c.url.searchParams, f: Record<string, string | string[]> = {};
    for (const k of ["status", "assignee", "worker", "q"]) { const v = q.get(k); if (v) f[k] = v; }
    const labels = q.getAll("label").filter(Boolean);
    if (labels.length) f.label = labels;
    return ok(d.store.listIssues(f));
  } },
  { method: "GET", path: "/issues/:id", role: "read", handler: (d, c) => {
    const i = mustIssue(d, c.params.id!);
    return ok({ ...i, timeline: d.store.timeline(i.id) });
  } },
  { method: "POST", path: "/issues/:id/start", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    const agent = c.body?.agent;
    if (typeof agent !== "string" || !AGENT_RE.test(agent)) throw new ValidationError("agent must match ^[a-z0-9._-]{1,40}$", { field: "agent" });
    const worker = `${c.me.name}/${agent}`;
    const host = str(c.body?.host), terminal = str(c.body?.terminal);
    const rerun = !!cur.claim && cur.claim.worker === worker && cur.claim.host === host && cur.claim.terminal === terminal;
    const status = cur.fields.Status;
    const force = c.body?.force === true && c.me.role === "admin";
    if (cur.claim && !rerun && !force)
      throw new StateError(`issue is already claimed by ${cur.claim.worker}`, { worker: cur.claim.worker });
    if (status !== "Ready" && !rerun && !force)
      throw new StateError(`issue is not Ready (status: ${status ?? "none"})`, { status });
    // Claims only: Status and Worker stay GitHub's (the agent moves the issue on GitHub itself).
    const i = d.store.tx(() => {
      d.store.claim(cur.id, { worker, owner: c.me.owner, since: d.store.now().toISOString(), host, terminal });
      if (!rerun) d.store.setProgress(cur.id, nextProgress(d.store.steps(), null, d.store.steps()[0]!.id, { at: d.store.now().toISOString(), by: worker }), c.me.name);
      return mustIssue(d, cur.id);
    });
    publishIssue(d, "issue.updated", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/step", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    if (!cur.claim) throw new StateError("issue has no claim: start it first");
    const step = c.body?.step;
    if (typeof step !== "string") throw new ValidationError("step is required", { field: "step", allowed: d.store.steps().map((s) => s.id) });
    const p = nextProgress(d.store.steps(), cur.progress, step, { round: c.body?.round, at: d.store.now().toISOString(), by: cur.claim.worker });
    const i = d.store.setProgress(cur.id, p, c.me.name);
    publishIssue(d, "issue.updated", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/stop", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    d.store.claim(cur.id, null);
    const i = mustIssue(d, cur.id);
    publishIssue(d, "issue.updated", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/ask", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    const text = textBody(c.body, "text");
    const options = checkOptions(c.body?.options);
    // No terminal given: the claim's terminal and host. A terminal given: the body's host with it.
    const terminal = str(c.body?.terminal);
    const where = terminal ? { host: str(c.body?.host), terminal } : { host: cur.claim?.host ?? null, terminal: cur.claim?.terminal ?? null };
    const i = d.store.ask(cur.id, { text, options, by: c.me.name, ...where });
    publishIssue(d, "needs_you", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/answer", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    const text = textBody(c.body, "text");
    const i = d.store.answer(cur.id, text, c.me.name, versionOf(c.body));
    publishIssue(d, "needs_you", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/clear", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    const version = versionOf(c.body);
    const how = c.body?.how;
    if (!(CLEAR_HOW as readonly unknown[]).includes(how)) throw new ValidationError("how must be done, resume or drag", { field: "how", allowed: [...CLEAR_HOW] });
    const i = d.store.clearFlag(cur.id, c.me.name, how, version);
    if (i.version !== version) publishIssue(d, "needs_you", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/notes", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    const i = d.store.addNote(cur.id, textBody(c.body, "text"), c.me.name);
    publishIssue(d, "note", i, c.me.name);
    return json(201, i);
  } },
  { method: "GET", path: "/labels", role: "read", handler: (d) => ok(d.options.labelInfo()) },
  { method: "GET", path: "/users", role: "read", handler: (d) => {
    const people = new Set(d.store.people());
    return ok(d.options.assignable().map((login) => ({ login, hubUser: people.has(login) ? login : null })));
  } },
  { method: "GET", path: "/workers", role: "read", handler: (d) => ok(d.store.claims()) },
  { method: "GET", path: "/events", role: "read", handler: () => json(426, { error: "upgrade to a WebSocket and send {token, since} first" }) },
  { method: "GET", path: "/sync", role: "read", handler: (d) => ok(d.sync.status()) },
  { method: "POST", path: "/activity", role: "read", handler: (d) => {
    d.sync.activity?.("pane");
    return ok({ state: d.sync.status().state });
  } },
  { method: "POST", path: "/project", role: "admin", handler: (d, c) => {
    const p = projectBody(c.body?.project);
    d.sync.chooseProject?.(p);
    return ok({ project: p, state: d.sync.status().state });
  } },
  { method: "POST", path: "/sync/run", role: "admin", handler: async (d) => ok(await d.sync.runNow()) },
  { method: "POST", path: "/users", role: "admin", handler: (d, c) => {
    const { name, role, owner } = c.body ?? {};
    if (typeof name !== "string" || !/^[a-z0-9._-]{1,40}$/i.test(name)) throw new ValidationError("name must match ^[a-z0-9._-]{1,40}$", { field: "name" });
    if (!["read", "write", "admin"].includes(role)) throw new ValidationError("role must be read, write or admin", { field: "role", allowed: ["read", "write", "admin"] });
    const o = typeof owner === "string" ? owner : undefined;
    checkIdentity(name, o, d.options.assignable());
    return json(201, { name, role, owner: o ?? name, token: d.auth.issue(name, role, o) });
  } },
  { method: "DELETE", path: "/users/:name", role: "admin", handler: (d, c) => {
    if (!d.auth.revoke(c.params.name!)) throw new NotFoundError(`user ${c.params.name} not found`);
    return ok({ revoked: c.params.name });
  } },
];

const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);

/** POST /project's `project`: "none" or { id, number, title } (number and title may be null). */
function projectBody(v: any): ProjectRef | "none" {
  if (v === "none") return "none";
  const bad = () => new ValidationError('project must be "none" or { id, number, title }', { field: "project" });
  if (!v || typeof v !== "object" || typeof v.id !== "string" || v.id === "") throw bad();
  if (v.number != null && (typeof v.number !== "number" || !Number.isInteger(v.number))) throw bad();
  if (v.title != null && typeof v.title !== "string") throw bad();
  return { id: v.id, number: v.number ?? null, title: v.title ?? null };
}

/** Every hgs command sends this header: it counts as activity (reading /sync never does). */
export const CLI_HEADER = "x-hgs-client";
export const isCli = (req: Request) => req.headers.get(CLI_HEADER)?.toLowerCase() === "cli";

export const ROUTES: readonly string[] = TABLE.map((r) => `${r.method} ${r.path}`);

function match(path: string, pattern: string): Record<string, string> | null {
  const a = path.split("/"), b = pattern.split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < b.length; i++) {
    if (b[i]!.startsWith(":")) params[b[i]!.slice(1)] = decodeURIComponent(a[i]!);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

export function createApi(deps: ApiDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    let route: Route | undefined, params: Record<string, string> = {};
    const pathMatches = TABLE.filter((r) => match(path, r.path));
    for (const r of pathMatches) if (r.method === req.method) { route = r; params = match(path, r.path)!; break; }
    const me = deps.auth.verify(bearer(req));
    if (!me) return json(401, { error: "a valid hub token is required" });
    if (!route) return pathMatches.length ? json(405, { error: "method not allowed" }) : json(404, { error: "not found" });
    if (ROLE_RANK[me.role] < ROLE_RANK[route.role]) return json(403, { error: `needs the ${route.role} role` });
    if (isCli(req) && !(route.method === "GET" && route.path === "/sync")) {
      const fetches = route.method === "POST" && (route.path === "/sync/run" || route.path === "/project");
      deps.sync.activity?.("cli", fetches ? { fetch: false } : undefined);
    }
    try {
      let body: any = null;
      if (req.method !== "GET") {
        const text = await req.text();
        if (text) { try { body = JSON.parse(text); } catch { throw new ValidationError("body is not JSON"); } }
      }
      return await route.handler(deps, { req, url, params, me, body });
    } catch (e) {
      return toResponse(e);
    }
  };
}

export function toResponse(e: unknown): Response {
  if (e instanceof StaleVersionError) return json(409, { error: "stale version", current: e.current });
  if (e instanceof BusyError) return json(409, { error: e.message });
  if (e instanceof StateError) return json(409, { error: e.message, ...e.details });
  if (e instanceof ValidationError) return json(422, { error: e.message, ...e.details });
  if (e instanceof ForbiddenError) return json(403, { error: e.message });
  if (e instanceof ScopeError) return json(403, { error: e.message });
  if (e instanceof NotFoundError) return json(404, { error: e.message });
  console.error(JSON.stringify({ level: "error", msg: "api error", error: String((e as Error)?.stack ?? e) }));
  return json(500, { error: "internal error" });
}
