import { test, expect, describe, afterEach } from "bun:test";
import { setupCycle, HUB_LOGIN } from "./cycle-helpers.ts";
import { SyncLoop, startServer, type LoopSettings } from "../../src/hub/server.ts";
import { Auth } from "../../src/hub/auth.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import { utcLocal } from "../../src/hub/state.ts";
import type { HubEvent, SyncStatus } from "../../src/shared/types.ts";

const MIN = 60_000;
const stops: (() => Promise<void>)[] = [];
afterEach(async () => { while (stops.length) await stops.pop()!(); });

/** A loop on the seeded fake, checking every minute, fetching every 5. settings is mutable through `cfg`. */
async function hub(opts: { cfg?: Partial<LoopSettings>; recorded?: boolean } = {}) {
  const t = await setupCycle({ start: "2026-11-30T10:00:00Z" });
  if (opts.recorded !== false) t.store.meta.set("projectId", JSON.stringify(t.fake.projectId));
  const cfg: LoopSettings = { sleepAfterMin: 30, project: null, ...opts.cfg };
  const loop = new SyncLoop({ store: t.store, gh: t.fake, events: t.events, clock: t.clock, hubLogin: HUB_LOGIN, repo: t.fake.repo,
    intervalMs: 5 * MIN, checkMs: MIN, log: (l) => t.logs.push(l), settings: () => cfg, local: utcLocal });
  t.store.meta.set("lastBackup", t.clock.now().toISOString());
  const states = () => t.got.filter((e: HubEvent) => e.type === "hub.state").map((e) => (e.data as unknown as SyncStatus).state);
  /** Advance one check (1 minute) and tick, n times. */
  const minutes = async (n: number) => { for (let i = 0; i < n; i++) { t.clock.advance(MIN); await loop.tick(); } };
  return { ...t, loop, cfg, states, minutes };
}

describe("state", () => {
  test("starting until the first fetch finishes, then live; each change is a hub.state event with the /sync payload", async () => {
    const h = await hub();
    expect(h.loop.status().state).toBe("starting");
    expect(await h.loop.tick()).toBe("ran");
    const st = h.loop.status();
    expect(st.state).toBe("live");
    expect(h.states()).toEqual(["live"]);
    const ev = h.got.find((e) => e.type === "hub.state")!.data as any;
    for (const k of ["state", "stateSince", "error", "lastActionAt", "sleepsAt", "herdrOpen", "pausedUntil", "account", "points", "project", "projects"]) expect(ev).toHaveProperty(k);
    expect(st.stateSince).toBe(h.clock.now().toISOString());
  });

  test("budget below the floor → paused until the reset, no GitHub call until then, then live again", async () => {
    const h = await hub({ cfg: { sleepAfterMin: 0 } });
    h.loop.panes(1);
    h.fake.setRemaining(400);
    await h.loop.tick();
    const st = h.loop.status();
    expect(st.state).toBe("paused");
    expect(st.pausedUntil).toBe("2026-11-30T11:00:00.000Z");
    h.fake.calls = [];
    h.loop.activity("pane");
    await h.minutes(30);
    expect(h.fake.calls).toEqual([]);
    h.fake.setRemaining(5000);
    await h.minutes(31);
    expect(h.loop.status().state).toBe("live");
  });

  test("an error carries its cause and message; the loop retries every interval", async () => {
    const h = await hub();
    h.fake.failNext("searchAssigned", "no_access");
    await h.loop.tick();
    expect(h.loop.status().state).toBe("error");
    expect(h.loop.status().error).toEqual({ cause: "no_access", message: "no_access failure in searchAssigned" });
    h.loop.activity("pane");
    await h.minutes(4);
    expect(h.loop.status().state).toBe("error");
    await h.minutes(1);
    expect(h.loop.status()).toMatchObject({ state: "live", error: null });
  });

  test("GitHub unreachable → error with cause unreachable (and the old paused banner)", async () => {
    const h = await hub();
    h.fake.unreachable = true;
    await h.loop.tick();
    expect(h.loop.status().state).toBe("error");
    expect(h.loop.status().error!.cause).toBe("unreachable");
    expect(h.loop.status().paused!.reason).toBe("unreachable");
  });

  test("a token without the project scope → error no_project_scope (linked read fails, a Project is wanted)", async () => {
    const h = await hub();
    h.fake.failNext("repoInfo", "no_project_scope");
    await h.loop.tick();
    expect(h.loop.status().error!.cause).toBe("no_project_scope");
  });
});

describe("sleep and wake", () => {
  test("Herdr closed: asleep 10 minutes after start without an hgs command; asleep makes zero GitHub calls", async () => {
    const h = await hub();
    await h.loop.tick();
    expect(h.loop.status().sleepsAt).toBe("2026-11-30T10:10:00.000Z");
    await h.minutes(9);
    expect(h.loop.status().state).toBe("live");
    await h.minutes(1);
    expect(h.loop.status()).toMatchObject({ state: "asleep", sleepsAt: null, nextCycleAt: null });
    h.fake.calls = [];
    await h.minutes(120);
    expect(h.fake.calls).toEqual([]);
    expect(h.states()).toEqual(["live", "asleep"]);
  });

  test("an hgs command keeps it awake 10 more minutes while Herdr is closed", async () => {
    const h = await hub();
    await h.loop.tick();
    await h.minutes(8);
    h.loop.activity("cli");
    await h.minutes(9);
    expect(h.loop.status().state).toBe("live");
    await h.minutes(1);
    expect(h.loop.status().state).toBe("asleep");
  });

  test("Herdr open: sleeps sleepAfterMin after the last action; 0 never sleeps", async () => {
    const h = await hub();
    h.loop.panes(1);
    await h.loop.tick();
    h.loop.activity("pane");
    expect(h.loop.status()).toMatchObject({ herdrOpen: true, lastActionAt: "2026-11-30T10:00:00.000Z", sleepsAt: "2026-11-30T10:30:00.000Z" });
    await h.minutes(29);
    expect(h.loop.status().state).toBe("live");
    await h.minutes(1);
    expect(h.loop.status().state).toBe("asleep");
    const h2 = await hub({ cfg: { sleepAfterMin: 0 } });
    h2.loop.panes(1);
    await h2.minutes(600);
    expect(h2.loop.status()).toMatchObject({ state: "live", sleepsAt: null });
  });

  test("the registry's sleepAfterMin is re-read on every check", async () => {
    const h = await hub();
    h.loop.panes(1);
    await h.loop.tick();
    h.loop.activity("pane");
    h.cfg.sleepAfterMin = 10;
    await h.minutes(10);
    expect(h.loop.status().state).toBe("asleep");
  });

  test("activity while asleep → waking, one fetch at once, live, then the normal interval", async () => {
    const h = await hub();
    await h.loop.tick();
    await h.minutes(10);
    expect(h.loop.status().state).toBe("asleep");
    h.fake.calls = [];
    h.loop.activity("pane");
    expect(h.loop.status().state).toBe("waking");
    await h.loop.idle();
    expect(h.loop.status().state).toBe("live");
    expect(h.states().slice(-3)).toEqual(["asleep", "waking", "live"]);
    expect(h.fake.calls.filter((c) => c.op === "rateLimit")).toHaveLength(1);
    expect(h.loop.status().nextCycleAt).toBe(new Date(h.clock.now().getTime() + 5 * MIN).toISOString());
    h.fake.calls = [];
    await h.minutes(4);
    expect(h.fake.calls).toEqual([]);
    await h.minutes(1);
    expect(h.fake.calls.filter((c) => c.op === "rateLimit")).toHaveLength(1);
  });

  test("activity while a fetch runs doesn't start another", async () => {
    const h = await hub();
    await h.loop.tick();
    await h.minutes(10);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = h.fake.rateLimit.bind(h.fake);
    h.fake.rateLimit = async () => { await gate; return real(); };
    h.fake.calls = [];
    h.loop.activity("pane");
    h.loop.activity("cli");
    h.loop.activity("pane");
    release();
    await h.loop.idle();
    expect(h.fake.calls.filter((c) => c.op === "searchAssigned").length).toBe(2); // one fetch: open + closed searches
  });
});

describe("turned off (M5)", () => {
  test("a hub whose registry entry is no longer on stops its loop and calls onTurnedOff once, without fetching", async () => {
    const t = await (await import("./cycle-helpers.ts")).setupCycle({ start: "2026-11-30T10:00:00Z" });
    let answer: "on" | "off" | null = "on", offs = 0;
    const loop = new SyncLoop({ store: t.store, gh: t.fake, events: t.events, clock: t.clock, hubLogin: HUB_LOGIN, repo: t.fake.repo,
      intervalMs: 5 * MIN, checkMs: MIN, log: () => {}, settings: () => ({ sleepAfterMin: 30, project: null, answer }), onTurnedOff: () => { offs++; } });
    await loop.tick();
    answer = "off";
    t.fake.calls = [];
    t.clock.advance(5 * MIN);
    expect(await loop.tick()).toBe("idle");
    expect(await loop.tick()).toBe("idle");
    expect(offs).toBe(1);
    expect(t.fake.calls).toEqual([]);
  });
});

describe("Herdr open (M7)", () => {
  test("Herdr counts as open for 90 s after its last pane socket closes (a Space switch or a Herdr restart)", async () => {
    const h = await hub();
    h.loop.panes(1);
    h.loop.panes(-1);
    expect(h.loop.status().herdrOpen).toBe(true);
    h.clock.advance(89_000);
    expect(h.loop.status().herdrOpen).toBe(true);
    h.clock.advance(2_000);
    expect(h.loop.status().herdrOpen).toBe(false);
  });

  test("with Sleep after = never, a pane connecting to an asleep hub wakes it", async () => {
    const h = await hub({ cfg: { sleepAfterMin: 0 } });
    await h.loop.tick();
    await h.minutes(12); // Herdr closed: asleep after 10 minutes
    expect(h.loop.status().state).toBe("asleep");
    h.loop.panes(1);
    await h.loop.idle();
    expect(h.states().slice(-3)).toEqual(["asleep", "waking", "live"]);
  });

  test("with a sleep time set, a pane connecting doesn't wake it by itself", async () => {
    const h = await hub({ cfg: { sleepAfterMin: 30 } });
    await h.loop.tick();
    await h.minutes(12);
    expect(h.loop.status().state).toBe("asleep");
    h.loop.panes(1);
    expect(h.loop.status().state).toBe("asleep");
  });
});

describe("points", () => {
  test("every fetch's points are logged; thisHour, today, byHour and avgPerFetch come from them; account is the newest reading", async () => {
    const h = await hub({ cfg: { sleepAfterMin: 0 } });
    h.loop.panes(1);
    await h.loop.tick();
    await h.minutes(15);
    const st = h.loop.status();
    const log = JSON.parse(h.store.meta.get("fetchLog")!) as { at: string; points: number }[];
    expect(log).toHaveLength(4);
    expect(log[0]!.points).toBe(3); // repoInfo + the two searches
    expect(log.slice(1).map((e) => e.points)).toEqual([2, 2, 2]);
    expect(st.points).toEqual({ thisHour: 9, today: 9, byHour: Array.from({ length: 24 }, (_, i) => (i === 10 ? 9 : 0)), avgPerFetch: 9 / 4 });
    expect(st.account).toEqual({ limit: 5000, used: 15, remaining: 4985, resetAt: "2026-11-30T11:00:00.000Z", at: "2026-11-30T10:15:00.000Z" });
  });
  test("asleep: no reading is taken and nothing is logged", async () => {
    const h = await hub();
    await h.loop.tick();
    await h.minutes(10);
    const before = h.store.meta.get("fetchLog");
    await h.minutes(60);
    expect(h.store.meta.get("fetchLog")).toBe(before);
  });
});

describe("Projects", () => {
  test("not chosen and exactly one linked → the hub uses it; projects[] lists it with its held issues", async () => {
    const h = await hub();
    await h.loop.tick();
    const st = h.loop.status();
    expect(st.project).toEqual({ id: h.fake.projectId!, number: 5, title: "herdr-gh-sync sandbox" });
    expect(st.projects).toHaveLength(1);
    expect(st.projects[0]!.statusOptions.map((o) => o.name)).toContain("Ready");
    expect(st.projects[0]!.held).toBeGreaterThan(0);
    expect(h.store.listIssues({}).some((i) => i.fields.Status != null)).toBe(true);
  });

  test("several linked, none chosen → project null, no Status read; re-read at most once an hour", async () => {
    const h = await hub({ cfg: { sleepAfterMin: 0 } });
    h.loop.panes(1);
    h.fake.linked.push({ id: "PVT_other", number: 9, title: "Other", statusOptions: [] });
    await h.loop.tick();
    expect(h.loop.status().project).toBeNull();
    expect(h.store.listIssues({}).every((i) => i.fields.Status == null)).toBe(true);
    expect(JSON.parse(h.store.meta.get("fieldDefs")!)).toEqual([]);
    await h.minutes(59);
    expect(h.fake.calls.filter((c) => c.op === "repoInfo")).toHaveLength(1);
    await h.minutes(1);
    expect(h.fake.calls.filter((c) => c.op === "repoInfo")).toHaveLength(2);
  });

  test("a chosen Project: linked read at start only", async () => {
    const h = await hub({ cfg: { sleepAfterMin: 0, project: { id: "PVT_kwHOAMdnz84BsVcV", number: 5, title: "herdr-gh-sync sandbox" } } });
    h.loop.panes(1);
    await h.loop.tick();
    await h.minutes(180);
    expect(h.fake.calls.filter((c) => c.op === "repoInfo")).toHaveLength(1);
  });

  test("chooseProject(\"none\"): switch now, saved in store meta, one fetch; Status cleared, no fields", async () => {
    const h = await hub();
    await h.loop.tick();
    h.fake.calls = [];
    h.loop.chooseProject("none");
    await h.loop.idle();
    expect(h.store.meta.get("projectChoice")).toBe('"none"');
    expect(h.loop.status().project).toBe("none");
    expect(h.fake.calls.filter((c) => c.op === "searchAssigned")).toHaveLength(2);
    expect(h.fake.calls.filter((c) => c.op === "projectFields")).toEqual([]);
    expect(h.store.listIssues({}).every((i) => i.fields.Status == null)).toBe(true);
    expect(h.store.meta.get("project")).toBeNull();
  });

  test("C1/I8: the fetch after a Project switch ends with snapshot.required (reason project), once; a plain cycle sends none", async () => {
    const h = await hub();
    await h.loop.tick();
    h.clock.advance(5 * MIN); await h.loop.tick();
    expect(h.got.filter((e) => (e.type as string) === "snapshot.required")).toHaveLength(0);
    h.loop.chooseProject("none");
    await h.loop.idle();
    const snaps = h.got.filter((e) => (e.type as string) === "snapshot.required");
    expect(snaps).toHaveLength(1);
    expect(snaps[0]!.data).toMatchObject({ reason: "project" });
    h.clock.advance(5 * MIN); await h.loop.tick();
    expect(h.got.filter((e) => (e.type as string) === "snapshot.required")).toHaveLength(1);
  });

  test("chooseProject while a fetch runs → one more fetch right after it, with the new Project", async () => {
    const h = await hub();
    await h.loop.tick();
    h.loop.chooseProject("none");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = h.fake.rateLimit.bind(h.fake);
    h.fake.rateLimit = async () => { await gate; return real(); };
    h.clock.advance(5 * MIN);
    const tick = h.loop.tick();
    h.loop.chooseProject({ id: "PVT_kwHOAMdnz84BsVcV", number: 5, title: "herdr-gh-sync sandbox" });
    release();
    await tick;
    await h.loop.idle();
    expect(h.loop.status().project).toEqual({ id: "PVT_kwHOAMdnz84BsVcV", number: 5, title: "herdr-gh-sync sandbox" });
    expect(h.store.listIssues({}).some((i) => i.fields.Status != null)).toBe(true);
    expect(JSON.parse(h.store.meta.get("fieldDefs")!).length).toBeGreaterThan(0);
  });

  test("a store from before per-repo hubs (no projectId recorded) re-reads its fields once", async () => {
    const h = await hub({ recorded: false });
    await h.loop.tick();
    expect(h.fake.calls.filter((c) => c.op === "projectFields")).toHaveLength(1);
    expect(h.store.meta.get("projectId")).toBe(JSON.stringify(h.fake.projectId));
    await h.minutes(5);
    expect(h.fake.calls.filter((c) => c.op === "projectFields")).toHaveLength(1);
  });
});

describe("HTTP and the event stream", () => {
  async function served() {
    const h = await hub();
    const auth = new Auth(h.store);
    const admin = auth.issue("tiago", "admin"), read = auth.issue("viewer", "read");
    const s = startServer({ store: h.store, auth, events: h.events, sync: h.loop, options: new StoreOptions(h.store), port: 0 });
    stops.push(() => s.stop());
    const call = async (method: string, path: string, token: string, body?: unknown, headers: Record<string, string> = {}) => {
      const r = await fetch(`${s.url}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json() as any };
    };
    return { ...h, s, admin, read, call };
  }

  test("POST /activity (read role) counts and answers the state; reading /sync never counts, even from hgs", async () => {
    const h = await served();
    await h.loop.tick();
    await h.minutes(10);
    expect(h.loop.status().state).toBe("asleep");
    const st = await h.call("GET", "/sync", h.read, undefined, { "x-hgs-client": "cli" });
    expect(st.body.state).toBe("asleep");
    expect(st.body.lastActionAt).toBeNull();
    const r = await h.call("POST", "/activity", h.read);
    expect(r).toEqual({ status: 200, body: { state: "waking" } });
    await h.loop.idle();
    expect(h.loop.status().state).toBe("live");
  });

  test("any other request with x-hgs-client: cli counts as an hgs command", async () => {
    const h = await served();
    await h.loop.tick();
    await h.minutes(10);
    await h.call("GET", "/issues", h.read);
    expect(h.loop.status().state).toBe("asleep");
    await h.call("GET", "/issues", h.read, undefined, { "x-hgs-client": "cli" });
    await h.loop.idle();
    expect(h.states().slice(-3)).toEqual(["asleep", "waking", "live"]);
  });

  test("POST /project (admin) switches; bad bodies are 422; read role is 403", async () => {
    const h = await served();
    await h.loop.tick();
    expect((await h.call("POST", "/project", h.read, { project: "none" })).status).toBe(403);
    expect((await h.call("POST", "/project", h.admin, { project: { number: 3 } })).status).toBe(422);
    expect((await h.call("POST", "/project", h.admin, { project: "nope" })).status).toBe(422);
    const r = await h.call("POST", "/project", h.admin, { project: "none" });
    expect(r.status).toBe(200);
    expect(r.body.project).toBe("none");
    await h.loop.idle();
    expect((await h.call("GET", "/sync", h.read)).body.project).toBe("none");
  });

  test("a WebSocket whose hello says client: pane makes Herdr open until it closes (plus the 90 s grace)", async () => {
    const h = await served();
    const ws = new WebSocket(h.s.url.replace("http", "ws") + "/events");
    await new Promise((r) => ws.addEventListener("open", r));
    const hello = new Promise((r) => ws.addEventListener("message", r, { once: true }));
    ws.send(JSON.stringify({ token: h.read, since: 0, client: "pane" }));
    await hello;
    expect(h.loop.status().herdrOpen).toBe(true);
    ws.close();
    for (let i = 0; i < 50 && (h.loop as any).paneCount > 0; i++) await Bun.sleep(5);
    expect(h.loop.status().herdrOpen).toBe(true); // the grace
    h.clock.advance(91_000);
    expect(h.loop.status().herdrOpen).toBe(false);
    const cli = new WebSocket(h.s.url.replace("http", "ws") + "/events");
    await new Promise((r) => cli.addEventListener("open", r));
    const hello2 = new Promise((r) => cli.addEventListener("message", r, { once: true }));
    cli.send(JSON.stringify({ token: h.read, since: 0, client: "cli" }));
    await hello2;
    expect(h.loop.status().herdrOpen).toBe(false);
    cli.close();
  });

  test("hgs sync run on an asleep hub runs one fetch and answers its report (no 409)", async () => {
    const h = await served();
    await h.loop.tick();
    await h.minutes(10);
    expect(h.loop.status().state).toBe("asleep");
    h.fake.calls = [];
    const r = await h.call("POST", "/sync/run", h.admin, undefined, { "x-hgs-client": "cli" });
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty("pulled");
    await h.loop.idle();
    expect(h.loop.status().state).toBe("live");
    expect(h.fake.calls.length).toBeGreaterThan(0);
  });

  test("POST /project from hgs on an asleep hub runs one fetch, with the new Project", async () => {
    const h = await served();
    await h.loop.tick();
    await h.minutes(10);
    let fetches = 0;
    h.events.subscribe((e) => { if (e.type === "cycle" && (e.data as any).running) fetches++; });
    expect((await h.call("POST", "/project", h.admin, { project: "none" }, { "x-hgs-client": "cli" })).status).toBe(200);
    await h.loop.idle();
    expect(fetches).toBe(1);
    expect(h.loop.status()).toMatchObject({ state: "live", project: "none" });
  });

  test("hgs events (hello client: cli, no header) counts as activity and wakes the hub", async () => {
    const h = await served();
    await h.loop.tick();
    await h.minutes(10);
    expect(h.loop.status().state).toBe("asleep");
    const ws = new WebSocket(h.s.url.replace("http", "ws") + "/events");
    await new Promise((r) => ws.addEventListener("open", r));
    const hello = new Promise((r) => ws.addEventListener("message", r, { once: true }));
    ws.send(JSON.stringify({ token: h.read, client: "cli" }));
    await hello;
    await h.loop.idle();
    expect(h.states().slice(-3)).toEqual(["asleep", "waking", "live"]);
    ws.close();
  });

  test("a pane socket that closes before its hello leaves Herdr closed", async () => {
    const h = await served();
    const ws = new WebSocket(h.s.url.replace("http", "ws") + "/events");
    await new Promise((r) => ws.addEventListener("open", r));
    ws.close();
    await Bun.sleep(20);
    expect(h.loop.status().herdrOpen).toBe(false);
  });
});
