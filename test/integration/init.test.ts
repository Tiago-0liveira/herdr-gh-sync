import { test, expect } from "bun:test";
import { Store } from "../../src/store/store.ts";
import { initHub } from "../../src/sync/init.ts";
import { StoreOptions } from "../../src/hub/options.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";

const setup = () => ({ store: new Store(":memory:"), gh: new FakeGitHub() });

test("init imports every item and the issue, comment and link counts match GitHub", async () => {
  const { store, gh } = setup();
  const r = await initHub({ store, gh });
  expect(r).toEqual({ issues: 32, comments: 14, links: 27, createdFields: ["Worker", "Created by"] });
  expect(store.listIssues()).toHaveLength(32);
  expect(store.listIssues().reduce((n, i) => n + i.comments.length, 0)).toBe(14);
  const links = new Set(store.listIssues().flatMap((i) => i.links).map((l) => `${l.kind}:${l.from}>${l.to}`));
  expect(links.size).toBe(27);
  const nine = store.getIssue("9")!;
  expect(nine.fields.body).not.toContain("\r");
  expect(nine.fields.state).toBe("CLOSED");
  expect(nine.sync.state).toBe("synced");
  expect(store.base("1", "Status")).toBe("In progress");
  expect(store.pendingChanges()).toEqual([]);
});

test("init sends no write except creating the two missing text fields", async () => {
  const { store, gh } = setup();
  await initHub({ store, gh });
  expect(gh.mutations.map((m) => m.op)).toEqual(["createTextField", "createTextField"]);
});

test("a second init creates no fields", async () => {
  const { store, gh } = setup();
  await initHub({ store, gh });
  gh.mutations = [];
  const r = await initHub({ store, gh });
  expect(r.createdFields).toEqual([]);
  expect(gh.mutations).toEqual([]);
  expect(store.listIssues()).toHaveLength(32);
});

test("an issue with 130 comments imports all 130", async () => {
  const { store, gh } = setup();
  for (let i = 0; i < 128; i++) gh.commentOnGitHub(1, "someone", `c${i}`);
  await initHub({ store, gh });
  expect(store.getIssue("1")!.comments).toHaveLength(130);
});

test("init saves board metadata, the hub login and the pull marks", async () => {
  const { store, gh } = setup();
  await initHub({ store, gh });
  const o = new StoreOptions(store);
  expect(o.options("Status")).toEqual(["Backlog", "Ready", "In progress", "In review", "Done"]);
  expect(o.fieldDefs().map((f) => f.name)).toContain("Worker");
  expect(o.assignable()).toEqual(["Tiago-0liveira"]);
  expect(o.milestones()).toEqual(["v0.1", "v0.2"]);
  expect(o.repo()).toBe("Tiago-0liveira/herdr-gh-sync-sandbox");
  expect(o.project().number).toBe(5);
  expect(store.meta.get("hubLogin")).toBe("Tiago-0liveira");
  expect(store.meta.get("lastItemsPull")).not.toBeNull();
  expect(store.seenAt("1")).toBe(gh.issue(1).updatedAt);
});

test("with a scope, init reads details only of the scope's issues", async () => {
  const { store, gh } = setup();
  store.meta.set("assignees", "me"); // hubLogin comes from viewerLogin inside initHub
  const me = await gh.viewerLogin();
  const others = gh.allIssues().filter((i) => !i.assignees.includes(me)).slice(0, 2).map((i) => i.number);
  for (const n of others) gh.editOnGitHub(n, { assignees: [me] });
  const mine = gh.allIssues().filter((i) => i.assignees.includes(me)).map((i) => i.nodeId).sort();
  expect(mine.length).toBeLessThan(gh.allIssues().length); // the seed has issues of others to skip
  gh.calls = [];
  const r = await initHub({ store, gh });
  expect(gh.calls.filter((x) => x.op === "issueDetails").flatMap((x) => x.args as string[]).sort()).toEqual(mine);
  expect(r.issues).toBe(mine.length);
});
