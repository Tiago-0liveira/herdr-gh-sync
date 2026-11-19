import { test, expect } from "bun:test";
import { setupCycle, HUB_LOGIN } from "./cycle-helpers.ts";
import { reconcile } from "../../src/sync/reconcile.ts";

const rec = (t: Awaited<ReturnType<typeof setupCycle>>, force = false) =>
  reconcile({ store: t.store, gh: t.fake, events: t.events, hubLogin: HUB_LOGIN, log: (l) => t.logs.push(l) }, { force });

test("deleted issue leaves the board and its pending change fails with reason 'deleted on GitHub'", async () => {
  const t = await setupCycle();
  t.edit("8", { Priority: "P0" });
  t.fake.deleteIssue(8);
  const r = await rec(t);
  expect(r).toEqual({ gone: ["8"], held: false });
  expect(t.store.listIssues().map((i) => i.id)).not.toContain("8");
  expect(t.store.getIssue("8")!.gone).toBe("deleted on GitHub");
  const s = t.store.getIssue("8")!.sync;
  expect(s.errors[0]).toMatchObject({ field: "Priority", message: "deleted on GitHub", permanent: true });
  expect(t.store.history("8").some((h) => h.field === "gone")).toBe(true);
  expect(t.store.queueLength()).toBe(0);
});

test("removed-from-Project then re-added comes back with its history", async () => {
  const t = await setupCycle();
  t.edit("8", { title: "renamed in hub" });
  await t.run();
  t.fake.removeFromProject(8);
  expect((await rec(t)).gone).toEqual(["8"]);
  expect(t.store.getIssue("8")!.gone).toBe("removed from the Project");
  t.fake.readdToProject(8);
  expect((await rec(t)).gone).toEqual([]);
  const i = t.store.getIssue("8")!;
  expect(i.gone).toBeUndefined();
  expect(t.store.listIssues().map((x) => x.id)).toContain("8");
  expect(i.itemId).toBe(t.fake.issue(8).itemId);
  expect(t.store.history("8").some((h) => h.field === "title" && h.user === "tiago")).toBe(true);
});

test("21 gone → held until force", async () => {
  const t = await setupCycle();
  for (let n = 1; n <= 21; n++) t.fake.removeFromProject(n);
  const r = await rec(t);
  expect(r.held).toBe(true);
  expect(r.gone).toHaveLength(21);
  expect(t.store.listIssues()).toHaveLength(32);
  const f = await rec(t, true);
  expect(f.held).toBe(false);
  expect(t.store.listIssues()).toHaveLength(11);
});

test("reconcile catches a comment deleted on GitHub and a change the incremental pull missed", async () => {
  const t = await setupCycle();
  const c = t.fake.issue(1).comments[0]!;
  t.fake.deleteCommentOnGitHub(1, c.id);
  (t.fake as any).issues.get(t.fake.issue(2).nodeId).title = "edited without a timestamp bump";
  await rec(t);
  expect(t.store.getIssue("1")!.comments.find((x) => x.ghId === c.id)!.deleted).toBe(true);
  expect(t.store.getIssue("2")!.fields.title).toBe("edited without a timestamp bump");
  expect(t.fake.mutations).toEqual([]);
});
