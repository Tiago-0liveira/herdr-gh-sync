import type { CycleReport, HubEvent, HubIssue, SyncStatus } from "../shared/types.ts";
import type { ProjectChoice } from "../shared/registry.ts";
import { HttpError } from "../shared/errors.ts";

/** The hub API, as hgs sees it. Every request says `x-hgs-client: cli` (the hub counts it as activity). */
export class HubClient {
  constructor(private hubUrl: string, private token: string) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.hubUrl.replace(/\/+$/, "") + path, {
        method, headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json", "x-hgs-client": "cli" },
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
  start(id: string, agent: string, host: string | null, terminal: string | null, force = false) {
    return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/start`, { agent, host, terminal, ...(force ? { force: true } : {}) });
  }
  step(id: string, step: string, round?: number) {
    return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/step`, round === undefined ? { step } : { step, round });
  }
  ask(id: string, text: string, options: string[] | null, host: string | null, terminal: string | null) {
    return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/ask`, { text, ...(options?.length ? { options } : {}), host, terminal });
  }
  answer(id: string, text: string, version: number) { return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/answer`, { text, version }); }
  clear(id: string, version: number, how: "done" | "resume" | "drag") { return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/clear`, { version, how }); }
  note(id: string, text: string) { return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/notes`, { text }); }
  stop(id: string) { return this.req<HubIssue>("POST", `/issues/${encodeURIComponent(id)}/stop`, {}); }
  syncStatus() { return this.req<SyncStatus>("GET", "/sync"); }
  syncRun() { return this.req<CycleReport>("POST", "/sync/run"); }
  /** Admin: switch the hub's Project now (hgs saved the registry first). */
  setProject(project: ProjectChoice) { return this.req<unknown>("POST", "/project", { project }); }
  addUser(name: string, role: string, owner?: string) { return this.req<{ name: string; role: string; owner: string; token: string }>("POST", "/users", { name, role, owner }); }

  /** Streams events until the socket closes. The token goes in the first message. */
  events(onEvent: (e: HubEvent | Record<string, unknown>) => void, since?: number): Promise<number> {
    const ws = new WebSocket(this.hubUrl.replace(/^http/, "ws").replace(/\/+$/, "") + "/events");
    return new Promise((resolve) => {
      ws.onopen = () => ws.send(JSON.stringify(since === undefined ? { token: this.token, client: "cli" } : { token: this.token, since, client: "cli" }));
      ws.onmessage = (m) => onEvent(JSON.parse(String(m.data)));
      ws.onclose = (e) => resolve(e.code);
    });
  }
}
