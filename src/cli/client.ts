import type { CycleReport, FieldMap, HubEvent, HubIssue, SyncStatus } from "../shared/types.ts";
import { HttpError } from "../shared/errors.ts";

export type LinkKindArg = "blocked_by" | "relates_to" | "parent" | "sub";

/** The hub API, as any client sees it. */
export class HubClient {
  constructor(private hubUrl: string, private token: string) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.hubUrl.replace(/\/+$/, "") + path, {
        method, headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new HttpError(0, { error: `cannot reach the hub at ${this.hubUrl}: ${(e as Error).message}` });
    }
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new HttpError(res.status, data ?? { error: `HTTP ${res.status}` });
    return data as T;
  }

  meta() { return this.req<Record<string, unknown>>("GET", "/meta"); }
  list(f: Record<string, string>) { return this.req<HubIssue[]>("GET", `/issues${Object.keys(f).length ? "?" + new URLSearchParams(f) : ""}`); }
  show(id: string) { return this.req<HubIssue>("GET", `/issues/${encodeURIComponent(id)}`); }
  create(fields: FieldMap) { return this.req<HubIssue>("POST", "/issues", { fields }); }
  edit(id: string, version: number, fields: FieldMap) { return this.req<HubIssue>("PATCH", `/issues/${encodeURIComponent(id)}`, { version, fields }); }
  comment(id: string, body: string) { return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/comments`, { body }); }
  link(id: string, kind: LinkKindArg, target: string, remove: boolean) {
    return this.req<HubIssue>(remove ? "DELETE" : "POST", `/issues/${encodeURIComponent(id)}/links`, { kind, target });
  }
  start(id: string, agent: string, host: string | null, terminal: string | null, force = false) {
    return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/start`, { agent, host, terminal, ...(force ? { force: true } : {}) });
  }
  step(id: string, step: string, round?: number) {
    return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/step`, round === undefined ? { step } : { step, round });
  }
  stop(id: string) { return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/stop`, {}); }
  syncStatus() { return this.req<SyncStatus>("GET", "/sync"); }
  syncRun(force: boolean, dryRun: boolean) { return this.req<CycleReport>("POST", "/sync/run", { force, dryRun }); }
  addUser(name: string, role: string, owner?: string) { return this.req<{ name: string; role: string; owner: string; token: string }>("POST", "/users", { name, role, owner }); }

  /** Streams events until the socket closes. The token goes in the first message. */
  events(onEvent: (e: HubEvent | Record<string, unknown>) => void, since?: number): Promise<number> {
    const ws = new WebSocket(this.hubUrl.replace(/^http/, "ws").replace(/\/+$/, "") + "/events");
    return new Promise((resolve) => {
      ws.onopen = () => ws.send(JSON.stringify(since === undefined ? { token: this.token } : { token: this.token, since }));
      ws.onmessage = (m) => onEvent(JSON.parse(String(m.data)));
      ws.onclose = (e) => resolve(e.code);
    });
  }
}
