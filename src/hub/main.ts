// herdr-gh-sync: serve | init | user add <name> --role <role> [--owner <o>] | sync run, each with --repo owner/name.
// The hub reads its repo's entry in the registry (hubs.json): port, store, repoId, Project, admin token.
// The only place in the hub that reads the environment, config files and the real clock.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { configPaths, DEFAULT_INTERVAL_MS } from "../shared/config.ts";
import { findRepo, loadRegistry, registryReader, type Answer, type ProjectChoice } from "../shared/registry.ts";
import type { Role, Step } from "../shared/types.ts";
import { Store } from "../store/store.ts";
import { GraphQLGitHub } from "../sync/graphql.ts";
import { ScopedGitHub } from "../sync/scope.ts";
import { initHub } from "../sync/init.ts";
import { Auth, checkIdentity } from "./auth.ts";
import { EventHub } from "./events.ts";
import { StoreOptions } from "./options.ts";
import { SyncLoop, startServer } from "./server.ts";

const USAGE = `usage: herdr-gh-sync <command> --repo owner/name
  serve | init | user add <name> --role read|write|admin [--owner <name>] | sync run [--json]`;
const realClock = { now: () => new Date(), sleep: (ms: number) => Bun.sleep(ms) };
const log = (l: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...l }));

interface HubConfig {
  repo: string; answer: Answer; repoId: string | null; project: ProjectChoice; port: number; dbPath: string; token: string;
  intervalMs: number; steps: Step[] | null;
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** --repo owner/name, taken out of argv. */
function takeRepo(argv: string[]): { repo: string | undefined; rest: string[] } {
  const i = argv.indexOf("--repo");
  if (i < 0) return { repo: undefined, rest: argv };
  return { repo: argv[i + 1], rest: [...argv.slice(0, i), ...argv.slice(i + 2)] };
}

const paths = () => configPaths(process.env, homedir());

function config(repo: string): HubConfig {
  const file = paths().registry;
  const hit = findRepo(loadRegistry(file), repo);
  if (!hit) throw new Error(`${repo} isn't in ${file}: turn it on in the pane or run hgs repo on ${repo}`);
  const [key, e] = hit;
  return {
    repo: key, answer: e.answer, repoId: e.repoId, project: e.project, port: e.port, dbPath: e.dbPath, token: e.token,
    intervalMs: e.intervalMs ?? DEFAULT_INTERVAL_MS, steps: e.steps ?? null,
  };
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

/** serve passes required=false: no token is the "not_logged_in" error state, shown in the pane, not an exit. */
function ghToken(required = true): string {
  const file = paths().ghToken;
  const token = process.env.GH_TOKEN || (existsSync(file) ? readFileSync(file, "utf8").trim() : "");
  if (!token && required) throw new Error(`no GitHub token: set GH_TOKEN or write ${file} (mode 600)`);
  if (!token) log({ level: "warn", msg: `no GitHub token: log gh in (gh auth login), or write ${file} (mode 600)` });
  return token;
}

const projectId = (p: ProjectChoice): string | null => (p && p !== "none" ? p.id : null);

function github(cfg: HubConfig, token: string) {
  const inner = new GraphQLGitHub({ token, repo: cfg.repo, repoId: cfg.repoId ?? "", projectId: projectId(cfg.project) });
  return new ScopedGitHub(inner, { repo: cfg.repo }, { log });
}

/** Until the first import learns the GitHub login, the registry token's admin user carries this name. */
const PROVISIONAL_ADMIN = "admin";

async function main(argv: string[]): Promise<number> {
  const { repo, rest: args } = takeRepo(argv);
  const [cmd, sub, ...rest] = args;
  if (!cmd || !repo) { console.error(USAGE); return 2; }
  if (cmd === "user" && sub === "add") {
    const name = rest[0], role = flag(rest, "--role") as Role | undefined;
    if (!name || !role || !["read", "write", "admin"].includes(role)) { console.error(USAGE); return 2; }
    const store = openStore(config(repo));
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
    const cfg = config(repo);
    const store = openStore(cfg);
    const gh = github(cfg, ghToken());
    const before = await gh.rateLimit();
    log({ msg: "rateLimit before", remaining: before.remaining });
    const r = await initHub({ store, gh, repo: cfg.repo });
    store.meta.set("imported", new Date().toISOString()); // so serve doesn't import again
    log({ msg: "init", ...r, login: store.meta.get("hubLogin"), points: gh.pointsUsed() });
    return 0;
  }
  if (cmd === "sync" && sub === "run") {
    if (rest.some((a) => a !== "--json")) { console.error(USAGE); return 2; }
    const cfg = config(repo);
    const store = openStore(cfg);
    const gh = github(cfg, ghToken());
    const hubLogin = store.meta.get("hubLogin") ?? PROVISIONAL_ADMIN; // an empty store imports first and learns it
    // The registry's Project (and sleep), as serve reads them, so one manual cycle doesn't flip the store's Project.
    const loop = new SyncLoop({ store, gh, events: new EventHub(), clock: realClock, hubLogin, repo: cfg.repo, intervalMs: cfg.intervalMs, log, importWhenEmpty: true,
      settings: registryReader(paths().registry, cfg.repo, () => Date.now()) });
    const r = await loop.runNow();
    console.log(JSON.stringify(r, null, rest.includes("--json") ? undefined : 2));
    return 0;
  }
  if (cmd === "serve") {
    const cfg = config(repo);
    if (cfg.answer !== "on") throw new Error(`hgs sync is off for ${cfg.repo}: turn it on in the pane or run hgs repo on ${cfg.repo}`);
    const store = openStore(cfg);
    const gh = github(cfg, ghToken(false));
    // No GitHub call before the server listens: the login, the repoId and the first import come in the loop's first
    // fetch, whose failure is the "error" state (cause and retry) rather than an exit.
    const auth = new Auth(store);
    const known = store.meta.get("hubLogin");
    if (auth.ensure(known ?? PROVISIONAL_ADMIN, cfg.token, "admin")) log({ msg: "admin user set from the registry", name: known ?? PROVISIONAL_ADMIN });
    const events = new EventHub(1000, Number(store.meta.get("lastSeq") ?? 0));
    events.subscribe((e) => store.meta.set("lastSeq", String(e.seq)));
    const backupDir = cfg.dbPath === ":memory:" ? undefined : join(dirname(cfg.dbPath), "backups");
    const loop = new SyncLoop({
      store, gh, events, clock: realClock, hubLogin: known ?? PROVISIONAL_ADMIN, repo: cfg.repo, intervalMs: cfg.intervalMs, log, backupDir,
      settings: registryReader(paths().registry, cfg.repo, () => Date.now()),
      importWhenEmpty: true,
      onTurnedOff: () => { void stop(); },
      onLogin: (login) => { if (auth.ensure(login, cfg.token, "admin")) log({ msg: "admin user set from the registry", name: login }); },
    });
    const server = startServer({ store, auth, events, sync: loop, options: new StoreOptions(store), port: cfg.port });
    async function stop() { loop.stop(); await server.stop(); store.close(); process.exit(0); }
    log({ msg: "serving", url: server.url, repo: cfg.repo, login: known, intervalMs: cfg.intervalMs });
    loop.start();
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
