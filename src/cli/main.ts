// hgs: argument parsing, --json, exit codes. The only CLI code that reads the environment and files.
// Exit codes: 0 ok, 1 error, 2 usage, 3 stale version (resume: the issue changed between show and clear; prints the current version).
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { configPaths, loadClientConfig, saveClientConfig } from "../shared/config.ts";
import { createRegistryIfMissing, loadRegistry, migrateFromHubJson, updateRegistry, withFileLock, type Registry } from "../shared/registry.ts";
import { HttpError, UsageError } from "../shared/errors.ts";
import { HubClient } from "./client.ts";
import { COMMANDS, USAGE, parseArgs, type Ctx } from "./commands.ts";

/** The registry; when there is none and the sandbox-era hub.json exists, migrates it (hub.json and config.json stay). */
function loadOrMigrate(paths: ReturnType<typeof configPaths>): Registry | null {
  const reg = loadRegistry(paths.registry);
  if (reg) return reg;
  let m: Registry | null;
  try { m = migrateFromHubJson({ hubJsonPath: paths.hub, clientConfigPath: paths.client, home: homedir(), now: new Date() }); }
  catch (e) {
    // A broken leftover hub.json mustn't stop hgs: carry on without a registry (config.json's hub).
    console.error(`hgs: not migrating ${paths.hub}: ${(e as Error).message}`);
    return null;
  }
  return m ? createRegistryIfMissing(paths.registry, m) : null;
}

/** Something answers HTTP on the port (any status counts). No x-hgs-client header: a probe isn't activity. */
async function answers(port: number): Promise<boolean> {
  try { await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

/** The checkout bin/hgs runs from: bin/hgs's real path's parent's parent. */
const installDir = () => dirname(dirname(realpathSync(process.argv[1] ?? join(import.meta.dir, "../../bin/hgs"))));

async function main(argv: string[]): Promise<number> {
  const paths = configPaths(process.env, homedir());
  const path = paths.client;
  const stateDir = join(homedir(), ".local", "state", "herdr-gh-sync");
  let json = argv.includes("--json");
  try {
    const args = parseArgs(argv);
    json = args.bools.has("--json");
    const cmd = COMMANDS[args.pos[0] ?? ""];
    if (!cmd) throw new UsageError(args.pos[0] ? `unknown command ${args.pos[0]}` : "no command");
    const ctx: Ctx = {
      json,
      out: (s) => console.log(s),
      config: { load: () => loadClientConfig(path), save: (p) => { saveClientConfig(path, p); } },
      makeClient: (url, token) => new HubClient(url, token),
      registry: {
        load: () => loadOrMigrate(paths),
        update: (fn) => { loadOrMigrate(paths); return updateRegistry(paths.registry, fn); },
      },
      lookupRepos: async (o) => (await import("../sync/lookup.ts")).lookupRepos(o),
      answers,
      sleep: (ms) => Bun.sleep(ms),
      now: () => new Date(),
      readText: (f) => (existsSync(f) ? readFileSync(f, "utf8") : null),
      writeText: (f, t) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); },
      removeFile: (f) => rmSync(f, { force: true }),
      // A start holds its lock up to the 30 s wait; another waits a little longer, then sees the port answer.
      withLock: (name, fn) => withFileLock(join(stateDir, `${name}.lock`), fn, { waitMs: 45_000, staleMs: 90_000 }),
      paths: { home: homedir(), installDir: installDir(), stateDir },
      env: { agent: process.env.HGS_AGENT || null, host: hostname() || null, terminal: process.env.HC_TERMINAL_ID || null, cwd: process.cwd() },
      appendLine: async (file, line) => {
        mkdirSync(dirname(file), { recursive: true });
        const cur = existsSync(file) ? readFileSync(file, "utf8") : "";
        if (cur.split("\n").includes(line)) return;
        appendFileSync(file, `${cur && !cur.endsWith("\n") ? "\n" : ""}${line}\n`);
      },
      run: async (cmd, args, opts) => {
        const p = Bun.spawn([cmd, ...args], { cwd: opts?.cwd, stdout: "pipe", stderr: "pipe" });
        const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
        return { code, stdout, stderr };
      },
    };
    return await cmd(ctx, args);
  } catch (e) {
    if (e instanceof UsageError) { console.error(`hgs: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof HttpError && e.status === 409 && e.body.current) {
      if (json) console.log(JSON.stringify(e.body, null, 2));
      else console.log(`stale version: the issue changed (now v${(e.body.current as { version: number }).version}); fetch it and retry`);
      return 3;
    }
    if (e instanceof HttpError) {
      const extra = Array.isArray(e.body.allowed) ? ` (allowed: ${(e.body.allowed as string[]).join(", ")})` : "";
      console.error(`hgs: ${e.message}${extra}`);
      if (json) console.log(JSON.stringify(e.body));
      return 1;
    }
    console.error(`hgs: ${(e as Error).message}`);
    const cause = (e as Error).cause; // a GitHub failure's cause (no_access, not_logged_in, …) for the pane
    if (json) console.log(JSON.stringify({ error: (e as Error).message, ...(typeof cause === "string" ? { cause } : {}) }));
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => process.exit(code));
