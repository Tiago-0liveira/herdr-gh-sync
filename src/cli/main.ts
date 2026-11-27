// hgs: argument parsing, --json, exit codes. The only CLI code that reads the environment and files.
// Exit codes: 0 ok, 1 error, 2 usage, 3 stale version (resume: the issue changed between show and clear; prints the current version).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname } from "node:path";
import { configPaths, loadClientConfig, saveClientConfig } from "../shared/config.ts";
import { HttpError, UsageError } from "../shared/errors.ts";
import { HubClient } from "./client.ts";
import { COMMANDS, USAGE, parseArgs, type Ctx } from "./commands.ts";

async function main(argv: string[]): Promise<number> {
  const path = configPaths(process.env, homedir()).client;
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
      client: () => {
        const c = loadClientConfig(path);
        if (!c.hubUrl || !c.token) throw new Error(`not logged in: run hgs login <url> <token> (config: ${path})`);
        return new HubClient(c.hubUrl, c.token);
      },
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
    if (json) console.log(JSON.stringify({ error: (e as Error).message }));
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => process.exit(code));
