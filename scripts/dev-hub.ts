// The real hub on FakeGitHub, for pane work: 127.0.0.1:7418, a temp store, a cycle every 20 s.
// It never reads GH_TOKEN or any GitHub token and makes no network calls beyond its own server.
//   bun scripts/dev-hub.ts [--port 7418] [--edit-every 30] [--store <dir>]
// With --store, the store and the printed tokens survive a restart (FakeGitHub starts from the seed again).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store/store.ts";
import { initHub } from "../src/sync/init.ts";
import { Auth } from "../src/hub/auth.ts";
import { EventHub } from "../src/hub/events.ts";
import { StoreOptions } from "../src/hub/options.ts";
import { SyncLoop, startServer } from "../src/hub/server.ts";
import { FakeGitHub } from "../test/fakes/fake-github.ts";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const port = Number(arg("--port") ?? 7418);
const editEvery = Number(arg("--edit-every") ?? 0);
const INTERVAL_MS = 20_000;
const realClock = { now: () => new Date(), sleep: (ms: number) => Bun.sleep(ms) };
const log = (l: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...l }));

const storeArg = arg("--store");
const dir = storeArg ?? mkdtempSync(join(tmpdir(), "hgs-dev-hub-"));
mkdirSync(dir, { recursive: true });
const store = new Store(join(dir, "hub.sqlite"));
const gh = new FakeGitHub({ clock: realClock });
store.meta.set("repo", gh.repo);
if (!store.meta.get("hubLogin")) await initHub({ store, gh, repo: gh.repo });

const events = new EventHub();
const auth = new Auth(store);
const loop = new SyncLoop({ store, gh, events, clock: realClock, hubLogin: store.meta.get("hubLogin")!, repo: gh.repo, intervalMs: INTERVAL_MS, log });
const server = startServer({ store, auth, events, sync: loop, options: new StoreOptions(store), port });
const tokensFile = join(dir, "tokens.json");
const { admin, alex } = existsSync(tokensFile)
  ? (JSON.parse(readFileSync(tokensFile, "utf8")) as { admin: string; alex: string })
  : { admin: auth.issue("tiago", "admin"), alex: auth.issue("alex", "write") };
writeFileSync(tokensFile, JSON.stringify({ admin, alex }), { mode: 0o600 });
loop.start();

console.log(`dev hub (FakeGitHub, no network): ${server.url}
store: ${dir}
admin token (tiago): ${admin}
write token (alex):   ${alex}
sign the pane in:    bun bin/hgs login ${server.url} ${admin}`);

if (editEvery > 0) {
  const statuses = ["Backlog", "Ready", "In progress", "In review", "Done"];
  const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!;
  const tick = async () => {
    for (;;) {
      await Bun.sleep(editEvery * 1000);
      const open = gh.allIssues().filter((i) => i.state === "OPEN" && gh.statusOf(i.number) !== null);
      if (!open.length) continue;
      const i = pick(open);
      const Status = pick(statuses.filter((s) => s !== gh.statusOf(i.number)));
      gh.setStatusOnGitHub(i.number, Status);
      log({ msg: "edited on fake GitHub", issue: i.number, Status });
    }
  };
  void tick();
}

const stop = async () => { loop.stop(); await server.stop(); store.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
