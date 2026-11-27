import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../src/store/store.ts";
import { EventHub } from "../../src/hub/events.ts";
import { runCycle } from "../../src/sync/cycle.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { FakeClock } from "../fakes/clock.ts";
import { HUB_LOGIN } from "./cycle-helpers.ts";

const V2 = readFileSync(join(import.meta.dir, "../fixtures/store/v2.sql"), "utf8");
const DAY = 86_400_000;

/**
 * GitHub: #1 open (a comment posted through the hub, a parent link to #5), #2 open (born in the hub, pushed, claimed),
 * #3 closed 60 days ago, #4 closed 5 days ago, #5 not assigned (outside the scope). The v2 store holds #1–#4 as the
 * old hub left them: no closed_at column, #2 still under its L- id, the link without numbers, the comment's author the hub.
 */
function world() {
  const clock = new FakeClock("2026-09-28T12:00:00Z");
  const fake = new FakeGitHub({ clock, empty: true });
  const one = fake.createOnGitHub(HUB_LOGIN, "One", "");
  const two = fake.createOnGitHub(HUB_LOGIN, "Two", "");
  const three = fake.createOnGitHub(HUB_LOGIN, "Three", "");
  const four = fake.createOnGitHub(HUB_LOGIN, "Four", "");
  for (const n of [1, 2, 3, 4]) fake.assignOnGitHub(n, [HUB_LOGIN]);
  const comment = fake.commentOnGitHub(1, HUB_LOGIN, "**@tiago via hub:** sent");
  fake.closeOnGitHub(3);
  const closed3 = fake.issue(3).closedAt!;
  const five = fake.createOnGitHub("someone", "Five", "");
  fake.linkOnGitHub({ kind: "parent", from: one.nodeId, to: five.nodeId });
  clock.advance(55 * DAY);
  fake.closeOnGitHub(4);
  const closed4 = fake.issue(4).updatedAt;
  clock.advance(5 * DAY);

  const path = join(mkdtempSync(join(tmpdir(), "hgs-migrated-")), "hub.sqlite");
  const db = new Database(path, { create: true });
  db.exec(V2);
  const T = one.createdAt;
  const issue = db.query(`INSERT INTO issues (id, node_id, number, repo, author, created_at, updated_at, gh_updated_at, claim)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  issue.run("1", one.nodeId, 1, fake.repo, HUB_LOGIN, T, T, fake.issue(1).updatedAt, null);
  issue.run("L-9", two.nodeId, 2, fake.repo, HUB_LOGIN, T, T, two.updatedAt,
    JSON.stringify({ worker: "w1", owner: "tiago", since: T, host: null, terminal: null }));
  issue.run("3", three.nodeId, 3, fake.repo, HUB_LOGIN, T, closed3, closed3, null);
  issue.run("4", four.nodeId, 4, fake.repo, HUB_LOGIN, four.createdAt, closed4, closed4, null);
  const field = db.query("INSERT INTO fields (issue, field, value) VALUES (?, ?, ?)");
  for (const [id, title, state] of [["1", "One", "OPEN"], ["L-9", "Two", "OPEN"], ["3", "Three", "CLOSED"], ["4", "Four", "CLOSED"]] as const) {
    field.run(id, "title", JSON.stringify(title));
    field.run(id, "state", JSON.stringify(state));
  }
  db.query("INSERT INTO history (issue, field, old, new, user, source, at) VALUES ('3', 'state', ?, ?, null, 'github', ?)")
    .run(JSON.stringify("OPEN"), JSON.stringify("CLOSED"), closed3);
  db.query(`INSERT INTO comments (issue, gh_id, node_id, author, hub_user, via_hub, state, body, created_at, updated_at)
    VALUES ('1', ?, ?, 'tiago-hub', 'tiago', 1, 'posted', ?, ?, ?)`).run(comment.id, comment.nodeId, comment.body, comment.createdAt, comment.updatedAt);
  const link = fake.allLinks()[0]!;
  db.query("INSERT INTO links (kind, src, dst) VALUES (?, ?, ?)").run(link.kind, link.from, link.to);
  const meta = db.query("INSERT INTO meta (key, value) VALUES (?, ?)");
  meta.run("hubLogin", HUB_LOGIN);
  meta.run("lastCycleAt", new Date(clock.now().getTime() - 300_000).toISOString());
  db.close();
  return { clock, fake, path, comment, closed4, five };
}

test("the first cycle on a migrated v2 store: old closed purged, pushed L- kept by number, link numbers, comment author", async () => {
  const { clock, fake, path, comment, closed4, five } = world();
  const store = new Store(path, { now: () => clock.now() });
  expect(store.migration).not.toBeNull();
  const r = await runCycle({ store, gh: fake, events: new EventHub(), clock, hubLogin: HUB_LOGIN, repo: fake.repo, log: () => {} });

  expect(r.paused).toBeUndefined();
  expect(r.expired).toBe(1);
  expect(store.getIssue("3")).toBeNull(); // closed 60 days ago: past Archive's window
  expect(store.getIssue("4")!.closedAt).toBe(closed4); // closed 5 days ago: stays
  const two = store.getIssue("2")!;
  expect(two.id).toBe("2");
  expect(two.claim).toMatchObject({ worker: "w1" });
  expect(store.getIssue("L-9")).toBeNull();
  const one = store.getIssue("1")!;
  expect(one.links).toEqual([expect.objectContaining({ kind: "parent", to: five.nodeId, toNumber: 5, fromNumber: 1 })]);
  expect(one.comments.find((c) => c.ghId === comment.id)!.author).toBe(HUB_LOGIN);
  expect(r.gone).toBe(0);
});
