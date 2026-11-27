import { test, expect } from "bun:test";
import { Store } from "../../src/store/store.ts";
import { initHub } from "../../src/sync/init.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { FakeClock } from "../fakes/clock.ts";

const setup = () => {
  const clock = new FakeClock("2026-11-19T12:00:00Z");
  return { clock, store: new Store(":memory:", { now: () => clock.now() }), gh: new FakeGitHub({ clock }) };
};

test("imports open + closed in 30 days", async () => {
  const { store, gh } = setup();
  const r = await initHub({ store, gh, repo: gh.repo });
  expect(r.issues).toBe(10);
  const all = store.listIssues();
  expect(all.filter((i) => i.fields.state === "OPEN")).toHaveLength(9);
  expect(all.filter((i) => i.fields.state === "CLOSED")).toHaveLength(1);
  expect(r.comments).toBe(all.reduce((n, i) => n + i.comments.length, 0));
});

test("init makes only reads", async () => {
  const { store, gh } = setup();
  await initHub({ store, gh, repo: gh.repo });
  const reads = ["viewerLogin", "projectFields", "assignableUsers", "repoMeta", "searchAssigned", "issueDetails", "moreComments", "rateLimit"];
  expect(gh.calls.length).toBeGreaterThan(0);
  for (const c of gh.calls) expect(reads).toContain(c.op);
});

test("Done issue enters Done at closedAt; an open Ready one at createdAt", async () => {
  const { store, gh } = setup();
  await initHub({ store, gh, repo: gh.repo });
  const done = store.listIssues().find((i) => i.fields.state === "CLOSED" && i.fields.Status === "Done")!;
  expect(done.closedAt).not.toBeNull();
  expect(done.statusChangedAt).toBe(done.closedAt);
  const ready = store.listIssues().find((i) => i.fields.state === "OPEN" && i.fields.Status === "Ready")!;
  expect(ready.statusChangedAt).toBe(ready.createdAt);
});

test("an issue with 130 comments imports all 130", async () => {
  const { store, gh } = setup();
  for (let i = 0; i < 128; i++) gh.commentOnGitHub(1, "someone", `c${i}`);
  await initHub({ store, gh, repo: gh.repo });
  expect(store.getIssue("1")!.comments).toHaveLength(130);
});

test("meta: hubLogin, repo and lastCycleAt are set, with the board metadata", async () => {
  const { store, gh, clock } = setup();
  await initHub({ store, gh, repo: gh.repo });
  expect(store.meta.get("hubLogin")).toBe("Tiago-0liveira");
  expect(store.meta.get("repo")).toBe("Tiago-0liveira/herdr-gh-sync-sandbox");
  expect(store.meta.get("lastCycleAt")).toBe(clock.now().toISOString());
  const o = new StoreOptions(store);
  expect(o.fieldDefs().find((f) => f.name === "Status")!.options.map((x) => x.name)).toEqual(["Backlog", "Ready", "In progress", "In review", "Done"]);
  expect(o.assignable()).toEqual(["Tiago-0liveira"]);
  expect(o.project().number).toBe(5);
});
