import type { Store } from "../store/store.ts";
import type { Auth, Identity } from "./auth.ts";
import { ROLE_RANK, checkIdentity } from "./auth.ts";
import type { EventHub } from "./events.ts";
import type { CycleReport, EventType, FieldMap, FieldName, HubIssue, Json, Link, ProjectFieldDef, RepoLabel, Role, SyncStatus } from "../shared/types.ts";
import { isFieldName } from "../shared/types.ts";
import { nextProgress } from "../shared/agent-runs.ts";
import { BusyError, ForbiddenError, NotFoundError, ScopeError, StaleVersionError, StateError, ValidationError } from "../shared/errors.ts";

export interface SyncControl {
  status(): SyncStatus;
  runNow(opts: { force: boolean; dryRun: boolean }): Promise<CycleReport>;
}
export interface FieldOptions {
  options(field: FieldName): string[] | null;
  assignable(): string[];
  fieldDefs(): ProjectFieldDef[];
  labels(): string[];
  labelInfo(): RepoLabel[];
  milestones(): string[];
  repo(): string;
  project(): { title: string; number: number; url: string };
}
export interface ApiDeps { store: Store; auth: Auth; events: EventHub; sync: SyncControl; options: FieldOptions }

export const MAX_TITLE = 256;
export const MAX_BODY = 65_536;
const AGENT_RE = /^[a-z0-9._-]{1,40}$/;
const STATE_REASONS = ["COMPLETED", "NOT_PLANNED", "DUPLICATE", "REOPENED"];
const DATE_FIELDS: FieldName[] = ["Start date", "Target date"];
/** Fields only the hub itself writes. */
const READ_ONLY: FieldName[] = ["Created by"];

interface Ctx { req: Request; url: URL; params: Record<string, string>; me: Identity; body: any }
type Handler = (d: ApiDeps, c: Ctx) => Promise<Response> | Response;
interface Route { method: string; path: string; role: Role; handler: Handler }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (body: unknown) => json(200, body);

function publishIssue(d: ApiDeps, type: EventType, issue: HubIssue, by: string) {
  d.events.publish(type, { issue: d.store.view(issue) as unknown as Json, by });
}

function mustIssue(d: ApiDeps, id: string): HubIssue {
  const i = d.store.getIssue(id);
  if (!i) throw new NotFoundError(`issue ${id} not found`);
  return i;
}

/** Checks a patch before anything is queued: field names, lengths, options, assignees. */
export function validateFields(d: ApiDeps, fields: unknown): FieldMap {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new ValidationError("fields must be an object");
  const out: FieldMap = {};
  for (const [k, v] of Object.entries(fields as Record<string, Json>)) {
    if (!isFieldName(k)) throw new ValidationError(`unknown field ${k}`, { field: k });
    if (READ_ONLY.includes(k)) throw new ValidationError(`${k} is set by the hub`, { field: k });
    if (k === "title") {
      if (typeof v !== "string" || v.trim() === "") throw new ValidationError("title must be a non-empty string", { field: k });
      if (v.length > MAX_TITLE) throw new ValidationError(`title is over ${MAX_TITLE} characters`, { field: k, max: MAX_TITLE });
    }
    if (k === "body") {
      if (v !== null && typeof v !== "string") throw new ValidationError("body must be a string", { field: k });
      if (typeof v === "string" && v.length > MAX_BODY) throw new ValidationError(`body is over ${MAX_BODY} characters`, { field: k, max: MAX_BODY });
    }
    if (k === "state" && v !== "OPEN" && v !== "CLOSED") throw new ValidationError("state must be OPEN or CLOSED", { field: k, allowed: ["OPEN", "CLOSED"] });
    if (k === "stateReason" && v !== null && !STATE_REASONS.includes(v as string)) throw new ValidationError("unknown stateReason", { field: k, allowed: STATE_REASONS });
    if (k === "Estimate" && v !== null && (typeof v !== "number" || !Number.isFinite(v))) throw new ValidationError("Estimate must be a number", { field: k });
    if (DATE_FIELDS.includes(k) && v !== null && !(typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v))) throw new ValidationError(`${k} must be YYYY-MM-DD`, { field: k });
    if ((k === "labels" || k === "assignees") && !(Array.isArray(v) && v.every((x) => typeof x === "string"))) throw new ValidationError(`${k} must be a list of names`, { field: k });
    const allowed = d.options.options(k);
    if (allowed && v !== null) {
      const vals = Array.isArray(v) ? (v as string[]) : [v as string];
      const bad = vals.filter((x) => !allowed.includes(x));
      if (bad.length) throw new ValidationError(`${k}: ${bad.join(", ")} not allowed`, { field: k, allowed });
    }
    out[k] = v;
  }
  return out;
}

function linkFor(d: ApiDeps, issue: HubIssue, body: any): Link {
  const kind = body?.kind as string;
  const target = d.store.getIssue(String(body?.target ?? ""));
  if (!target) throw new ValidationError("target issue not found", { field: "target" });
  if (!issue.nodeId || !target.nodeId) throw new ValidationError("both issues must be on GitHub before they can be linked");
  if (target.id === issue.id) throw new ValidationError("an issue cannot link to itself");
  switch (kind) {
    case "blocked_by": return { kind: "blocked_by", from: issue.nodeId, to: target.nodeId };
    case "relates_to": return { kind: "relates_to", from: issue.nodeId, to: target.nodeId };
    case "parent": return { kind: "parent", from: target.nodeId, to: issue.nodeId };
    case "sub": return { kind: "parent", from: issue.nodeId, to: target.nodeId };
    default: throw new ValidationError("kind must be blocked_by, relates_to, parent or sub", { field: "kind", allowed: ["blocked_by", "relates_to", "parent", "sub"] });
  }
}
const sameLink = (a: Link, b: Link) => a.kind === b.kind && ((a.from === b.from && a.to === b.to) || (a.kind === "relates_to" && a.from === b.to && a.to === b.from));

function commentBody(body: any): string {
  const b = body?.body;
  if (typeof b !== "string" || b.trim() === "") throw new ValidationError("body must be a non-empty string", { field: "body" });
  if (b.length > MAX_BODY) throw new ValidationError(`body is over ${MAX_BODY} characters`, { field: "body", max: MAX_BODY });
  return b;
}

const TABLE: Route[] = [
  { method: "GET", path: "/meta", role: "read", handler: (d, c) => ok({
    me: { ...c.me, needsYou: d.store.needsYou(c.me.name) }, repo: d.options.repo(), project: d.options.project(),
    fields: d.options.fieldDefs().map((f) => ({ name: f.name, dataType: f.dataType, options: f.options.map((o) => ({ name: o.name, color: o.color })) })),
    assignable: d.options.assignable(), labels: d.options.labels(), milestones: d.options.milestones(),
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
  { method: "POST", path: "/issues", role: "write", handler: (d, c) => {
    const fields = validateFields(d, c.body?.fields ?? {});
    if (typeof fields.title !== "string") throw new ValidationError("title is required", { field: "title" });
    if (d.store.scope() && fields.assignees === undefined && d.options.assignable().includes(c.me.owner)) fields.assignees = [c.me.owner];
    const scope = d.store.scope();
    if (scope && !d.store.inScope((fields.assignees as string[] | null) ?? []))
      throw new ValidationError(`the issue would be outside the hub's assignee scope: assign one of ${scope.join(", ")}`, { field: "assignees", scope });
    const i = d.store.createIssue(fields, c.me.name);
    publishIssue(d, "issue.created", i, c.me.name);
    return json(201, i);
  } },
  { method: "GET", path: "/issues/:id", role: "read", handler: (d, c) => {
    const i = mustIssue(d, c.params.id!);
    return ok({ ...d.store.view(i), timeline: d.store.timeline(i.id) });
  } },
  { method: "PATCH", path: "/issues/:id", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    if (typeof c.body?.version !== "number") throw new ValidationError("version is required", { field: "version" });
    const fields = validateFields(d, c.body?.fields);
    const i = d.store.editIssue(cur.id, fields, c.me.name, c.body.version);
    if (i.version !== cur.version) publishIssue(d, "issue.updated", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/comments", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    d.store.addComment(cur.id, commentBody(c.body), c.me.name);
    const i = mustIssue(d, cur.id);
    publishIssue(d, "comment.created", i, c.me.name);
    return json(201, i);
  } },
  { method: "PATCH", path: "/comments/:id", role: "write", handler: (d, c) => {
    const id = Number(c.params.id);
    const body = commentBody(c.body);
    d.store.editComment(id, body, c.me.name);
    const i = mustIssue(d, d.store.commentIssue(id));
    publishIssue(d, "comment.updated", i, c.me.name);
    return ok(i);
  } },
  { method: "DELETE", path: "/comments/:id", role: "write", handler: (d, c) => {
    const id = Number(c.params.id);
    d.store.deleteComment(id, c.me.name);
    const i = mustIssue(d, d.store.commentIssue(id));
    publishIssue(d, "comment.deleted", i, c.me.name);
    return ok(i);
  } },
  { method: "POST", path: "/issues/:id/links", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    const l = linkFor(d, cur, c.body);
    if (!cur.links.some((x) => sameLink(x, l))) d.store.setLinks(cur.id, [...cur.links, l], c.me.name);
    const i = mustIssue(d, cur.id);
    publishIssue(d, "issue.updated", i, c.me.name);
    return ok(i);
  } },
  { method: "DELETE", path: "/issues/:id/links", role: "write", handler: (d, c) => {
    const cur = mustIssue(d, c.params.id!);
    const l = linkFor(d, cur, c.body);
    d.store.setLinks(cur.id, cur.links.filter((x) => !sameLink(x, l)), c.me.name);
    const i = mustIssue(d, cur.id);
    publishIssue(d, "issue.updated", i, c.me.name);
    return ok(i);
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
    if (status !== "Ready" && !rerun && !(c.body?.force === true && c.me.role === "admin"))
      throw new StateError(`issue is not Ready (status: ${status ?? "none"})`, { status });
    const want: Record<string, unknown> = {};
    if (cur.fields.Worker !== worker) want.Worker = worker;
    if (!rerun || status === "Ready") want.Status = "In progress";
    const patch = validateFields(d, want);
    const i = d.store.tx(() => {
      d.store.editIssue(cur.id, patch, c.me.name, cur.version);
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
    const i = d.store.tx(() => {
      d.store.editIssue(cur.id, { Worker: null }, c.me.name, cur.version);
      d.store.claim(cur.id, null);
      return mustIssue(d, cur.id);
    });
    publishIssue(d, "issue.updated", i, c.me.name);
    return ok(i);
  } },
  { method: "GET", path: "/labels", role: "read", handler: (d) => ok(d.options.labelInfo()) },
  { method: "GET", path: "/users", role: "read", handler: (d) => {
    const people = new Set(d.store.people());
    return ok(d.options.assignable().map((login) => ({ login, hubUser: people.has(login) ? login : null })));
  } },
  { method: "GET", path: "/workers", role: "read", handler: (d) => ok(d.store.claims()) },
  { method: "GET", path: "/events", role: "read", handler: () => json(426, { error: "upgrade to a WebSocket and send {token, since} first" }) },
  { method: "GET", path: "/sync", role: "read", handler: (d) => ok(d.sync.status()) },
  { method: "POST", path: "/sync/run", role: "admin", handler: async (d, c) =>
    ok(await d.sync.runNow({ force: c.body?.force === true, dryRun: c.body?.dryRun === true })) },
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
