// The first start of a hub on an empty store: the import is the loop's first fetch, so a refused or failed import
// leaves the hub up in state "error" with its cause, retrying every interval (spec §2).
import { test, expect, afterEach } from "bun:test";
import { Store } from "../../src/store/store.ts";
import { EventHub } from "../../src/hub/events.ts";
import { Auth } from "../../src/hub/auth.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import { SyncLoop, startServer } from "../../src/hub/server.ts";
import { utcLocal } from "../../src/hub/state.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { FakeClock } from "../fakes/clock.ts";

const MIN = 60_000;
const stops: (() => Promise<void>)[] = [];
afterEach(async () => { while (stops.length) await stops.pop()!(); });

function emptyHub() {
  const clock = new FakeClock("2026-11-30T10:00:00Z");
  const fake = new FakeGitHub({ clock });
  for (const i of fake.allIssues()) fake.assignOnGitHub(i.number, [...new Set([...i.assignees, "Tiago-0liveira"])]);
  const store = new Store(":memory:", { now: () => clock.now() });
  store.meta.set("lastBackup", clock.now().toISOString());
  const logins: string[] = [];
  const loop = new SyncLoop({
    store, gh: fake, events: new EventHub(), clock, hubLogin: "admin", repo: fake.repo, intervalMs: 5 * MIN, checkMs: MIN,
    log: () => {}, settings: () => ({ sleepAfterMin: 0, project: null }), local: utcLocal,
    importWhenEmpty: true, onLogin: (l) => logins.push(l),
  });
  return { clock, fake, store, loop, logins };
}

test("an empty store imports on the first fetch, reports the login, and doesn't list again right after", async () => {
  const h = emptyHub();
  expect(await h.loop.tick()).toBe("ran");
  expect(h.loop.status().state).toBe("live");
  expect(h.store.listIssues().length).toBe(32);
  expect(h.logins).toEqual(["Tiago-0liveira"]);
  expect(h.store.meta.get("projectId")).toBe(JSON.stringify(h.fake.projectId)); // the Project applied before the import
  h.fake.calls = [];
  h.clock.advance(MIN);
  expect(await h.loop.tick()).toBe("idle");
  expect(h.fake.calls).toEqual([]);
});

test("a refused import (no_access) keeps the hub up in error with its cause, and retries each interval", async () => {
  const h = emptyHub();
  h.fake.failNext("assignableUsers", "no_access");
  await h.loop.tick();
  const st = h.loop.status();
  expect(st.state).toBe("error");
  expect(st.error!.cause).toBe("no_access");
  expect(h.logins).toEqual([]);
  h.clock.advance(MIN);
  expect(await h.loop.tick()).toBe("idle"); // waits the interval
  h.clock.advance(4 * MIN);
  expect(await h.loop.tick()).toBe("ran");
  expect(h.loop.status().state).toBe("live");
  expect(h.store.listIssues().length).toBe(32); // imported on the retry, not a half-empty cycle
});

test("not logged in on the first start: error not_logged_in, and GET /sync answers with it", async () => {
  const h = emptyHub();
  h.fake.failNext("viewerLogin", "not_logged_in");
  const auth = new Auth(h.store);
  auth.ensure("admin", "hgs_reg", "admin"); // the provisional admin main.ts sets before the login is known
  const server = startServer({ store: h.store, auth, events: new EventHub(), sync: h.loop, options: new StoreOptions(h.store), port: 0 });
  stops.push(() => server.stop());
  await h.loop.tick();
  const s = (await (await fetch(`${server.url}/sync`, { headers: { authorization: "Bearer hgs_reg" } })).json()) as { state: string; error: { cause: string } };
  expect(s.state).toBe("error");
  expect(s.error.cause).toBe("not_logged_in");
});

test("onLogin re-points the registry token from the provisional admin to the GitHub login", async () => {
  const h = emptyHub();
  const auth = new Auth(h.store);
  auth.ensure("admin", "hgs_reg", "admin");
  const loop = new SyncLoop({
    store: h.store, gh: h.fake, events: new EventHub(), clock: h.clock, hubLogin: "admin", repo: h.fake.repo, intervalMs: 5 * MIN,
    log: () => {}, importWhenEmpty: true, onLogin: (l) => auth.ensure(l, "hgs_reg", "admin"),
  });
  await loop.tick();
  expect(auth.verify("hgs_reg")).toEqual({ name: "Tiago-0liveira", role: "admin", owner: "Tiago-0liveira" });
});
