// herdr-gh-sync: init | serve | user add <name> --role <role> [--owner <o>] | sync run
// The only place in the hub that reads the environment, config files and the real clock.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { configPaths, loadHubConfig, type HubConfig } from "../shared/config.ts";
import type { Role } from "../shared/types.ts";
import { Store } from "../store/store.ts";
import { GraphQLGitHub } from "../sync/graphql.ts";
import { ScopedGitHub, checkScope } from "../sync/scope.ts";
import { initHub } from "../sync/init.ts";
import { Auth, checkIdentity } from "./auth.ts";
import { EventHub } from "./events.ts";
import { StoreOptions } from "./options.ts";
import { SyncLoop, startServer } from "./server.ts";

const USAGE = `usage: herdr-gh-sync init | serve | user add <name> --role read|write|admin [--owner <name>] | sync run`;
const realClock = { now: () => new Date(), sleep: (ms: number) => Bun.sleep(ms) };
const log = (l: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...l }));

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function config(): { cfg: HubConfig; ghTokenPath: string } {
  const paths = configPaths(process.env, homedir());
  const cfg = loadHubConfig(paths.hub, homedir());
  checkScope(cfg); // refuses anything but the sandbox before any file or network is touched
  if (cfg.ignoredKeys.includes("assignees")) log({ level: "warn", msg: "hub.json: assignees is ignored; the hub reads the issues assigned to its own login" });
  return { cfg, ghTokenPath: paths.ghToken };
}

function openStore(cfg: HubConfig): Store {
  if (cfg.dbPath !== ":memory:") {
    mkdirSync(dirname(cfg.dbPath), { recursive: true });
    const backups = join(dirname(cfg.dbPath), "backups");
    mkdirSync(backups, { recursive: true });
    const file = join(backups, "hub-pre-v3.sqlite");
    if (Store.backupBefore(cfg.dbPath, file)) log({ msg: "backup", file });
  }
  const store = new Store(cfg.dbPath);
  const summary = store.migration;
  if (summary) {
    log({ msg: "schema v3", ...summary.counts, ids: summary.ids });
    console.error(summary.text);
  }
  store.meta.set("repo", cfg.repo);
  if (cfg.steps) store.meta.set("steps", JSON.stringify(cfg.steps)); else store.meta.set("steps", null);
  return store;
}

function github(cfg: HubConfig, ghTokenPath: string) {
  const token = process.env.GH_TOKEN || (existsSync(ghTokenPath) ? readFileSync(ghTokenPath, "utf8").trim() : "");
  if (!token) throw new Error(`no GitHub token: set GH_TOKEN or write ${ghTokenPath} (mode 600)`);
  const inner = new GraphQLGitHub({ token, repo: cfg.repo, repoId: cfg.repoId, projectId: cfg.projectId });
  return new ScopedGitHub(inner, cfg, { log });
}

async function main(argv: string[]): Promise<number> {
  const [cmd, sub, ...rest] = argv;
  if (cmd === "user" && sub === "add") {
    const name = rest[0], role = flag(rest, "--role") as Role | undefined;
    if (!name || !role || !["read", "write", "admin"].includes(role)) { console.error(USAGE); return 2; }
    const { cfg } = config();
    const store = openStore(cfg);
    const owner = flag(rest, "--owner");
    try { checkIdentity(name, owner, new StoreOptions(store).assignable()); }
    catch (e) { console.error(`refusing: ${(e as Error).message}`); store.close(); return 1; }
    const token = new Auth(store).issue(name, role, owner);
    if (rest.includes("--json")) console.log(JSON.stringify({ name, role, owner: owner ?? name, token }));
    else console.log(`token for ${name} (${role}), shown once:\n${token}`);
    store.close();
    return 0;
  }
  if (cmd === "init") {
    const { cfg, ghTokenPath } = config();
    const store = openStore(cfg);
    const gh = github(cfg, ghTokenPath);
    const before = await gh.rateLimit();
    log({ msg: "rateLimit before", remaining: before.remaining });
    const r = await initHub({ store, gh, repo: cfg.repo });
    log({ msg: "init", ...r, login: store.meta.get("hubLogin"), points: gh.pointsUsed() });
    return 0;
  }
  if (cmd === "sync" && sub === "run") {
    if (rest.some((a) => a !== "--json")) { console.error(USAGE); return 2; }
    const { cfg, ghTokenPath } = config();
    const store = openStore(cfg);
    const gh = github(cfg, ghTokenPath);
    const hubLogin = store.meta.get("hubLogin") ?? (await gh.viewerLogin());
    const loop = new SyncLoop({ store, gh, events: new EventHub(), clock: realClock, hubLogin, repo: cfg.repo, intervalMs: cfg.intervalMs, log });
    const r = await loop.runNow();
    console.log(JSON.stringify(r, null, rest.includes("--json") ? undefined : 2));
    return 0;
  }
  if (cmd === "serve") {
    const { cfg, ghTokenPath } = config();
    const store = openStore(cfg);
    const gh = github(cfg, ghTokenPath);
    if (!store.meta.get("hubLogin")) throw new Error("run `herdr-gh-sync init` first");
    const events = new EventHub(1000, Number(store.meta.get("lastSeq") ?? 0));
    events.subscribe((e) => store.meta.set("lastSeq", String(e.seq)));
    const backupDir = cfg.dbPath === ":memory:" ? undefined : join(dirname(cfg.dbPath), "backups");
    const loop = new SyncLoop({ store, gh, events, clock: realClock, hubLogin: store.meta.get("hubLogin")!, repo: cfg.repo, intervalMs: cfg.intervalMs, log, backupDir });
    const server = startServer({ store, auth: new Auth(store), events, sync: loop, options: new StoreOptions(store), port: cfg.port });
    log({ msg: "serving", url: server.url, repo: cfg.repo, login: store.meta.get("hubLogin"), intervalMs: cfg.intervalMs });
    loop.start();
    const stop = async () => { loop.stop(); await server.stop(); store.close(); process.exit(0); };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return -1; // keep running
  }
  console.error(USAGE);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => { if (code >= 0) process.exit(code); },
  (e) => { console.error(`herdr-gh-sync: ${(e as Error).message}`); process.exit(1); },
);
