import { Store } from "../../src/store/store.ts";
import { EventHub } from "../../src/hub/events.ts";
import { runCycle } from "../../src/sync/cycle.ts";
import { initHub } from "../../src/sync/init.ts";
import { FakeGitHub } from "../fakes/fake-github.ts";
import { FakeClock } from "../fakes/clock.ts";
import type { HubEvent } from "../../src/shared/types.ts";

export const HUB_LOGIN = "Tiago-0liveira";

/** A store as `initHub` leaves it on the seeded fake (calls cleared), and a runner that advances 5 minutes first. */
export async function setupCycle(opts: { start?: string } = {}) {
  const clock = new FakeClock(opts.start ?? "2026-11-19T12:00:00Z");
  const fake = new FakeGitHub({ clock });
  const store = new Store(":memory:", { now: () => clock.now() });
  await initHub({ store, gh: fake, repo: fake.repo });
  fake.calls = [];
  const events = new EventHub();
  const got: HubEvent[] = [];
  events.subscribe((e) => got.push(e));
  const logs: Record<string, unknown>[] = [];
  const run = async () => {
    clock.advance(300_000);
    return runCycle({ store, gh: fake, events, clock, hubLogin: HUB_LOGIN, repo: fake.repo, log: (l) => logs.push(l) });
  };
  /** Numbers of the hub login's open assigned issues on the fake, lowest first. */
  const mine = () => fake.allIssues().filter((i) => i.state === "OPEN" && i.assignees.includes(HUB_LOGIN)).map((i) => i.number).sort((a, b) => a - b);
  return { clock, fake, store, events, got, logs, run, mine };
}
