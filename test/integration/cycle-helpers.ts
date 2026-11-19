import { Store } from "../../src/store/store.ts";
import { EventHub } from "../../src/hub/events.ts";
import { runCycle } from "../../src/sync/cycle.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { FakeClock } from "../fakes/clock.ts";
import type { HubEvent } from "../../src/shared/types.ts";

export const HUB_LOGIN = "Tiago-0liveira";

/**
 * A store holding everything the seeded fake has, as init would leave it (base = GitHub, items seen,
 * Worker / Created by fields present), and a runner. fake.mutations is empty when this returns.
 */
export async function setupCycle(opts: { start?: string } = {}) {
  const clock = new FakeClock(opts.start ?? "2026-11-19T12:00:00Z");
  const fake = new FakeGitHub({ clock });
  await fake.createTextField("Worker");
  await fake.createTextField("Created by");
  fake.mutations = [];
  fake.calls = [];
  const store = new Store(":memory:", { now: () => clock.now() });
  store.meta.set("hubLogin", HUB_LOGIN);
  store.meta.set("repo", fake.repo);
  store.meta.set("labels", JSON.stringify((await fake.repoMeta()).labels));
  fake.calls = [];
  for (const i of fake.allIssues()) {
    store.upsertFromGitHub(i, { asBase: true });
    store.setSeen(String(i.number), i.updatedAt);
  }
  store.meta.set("lastItemsPull", clock.now().toISOString());
  store.meta.set("lastSearchPull", clock.now().toISOString());
  const events = new EventHub();
  const got: HubEvent[] = [];
  events.subscribe((e) => got.push(e));
  const logs: Record<string, unknown>[] = [];
  const pointsBefore = fake.pointsUsed();
  const run = async (o: { force?: boolean; dryRun?: boolean } = {}) => {
    clock.advance(300_000);
    return runCycle({ store, gh: fake, events, clock, hubLogin: HUB_LOGIN, log: (l) => logs.push(l) }, o);
  };
  const v = (id: string) => store.getIssue(id)!.version;
  const edit = (id: string, patch: Parameters<Store["editIssue"]>[1], user = "tiago") => store.editIssue(id, patch, user, v(id));
  return { clock, fake, store, events, got, logs, run, edit, pointsBefore };
}
