import { expect, test } from "bun:test";
import { launch } from "../../src/cli/launch.ts";
import { COMMANDS, parseArgs, type Ctx } from "../../src/cli/commands.ts";

const M = "/r/sandbox"; // main checkout
const issue = { id: "24", number: 24, version: 3, fields: { title: "Add slugify(text)", Status: "Ready" }, claim: null, progress: null } as any;
const cfg = { program: "claude", argv: ["claude"] };
function fake(over: Record<string, { code?: number; stdout?: string; stderr?: string }> = {}) {
  const calls: string[][] = [];
  const answers: Record<string, { code?: number; stdout?: string; stderr?: string }> = {
    "git -C /r/sandbox/worktrees/7-x rev-parse --path-format=absolute --git-common-dir": { stdout: `${M}/.git\n` },
    "git -C /r/sandbox rev-parse --path-format=absolute --git-common-dir": { stdout: `${M}/.git\n` },
    "git -C /r/sandbox check-ignore -q worktrees/": { code: 0 },
    "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\nHEAD abc\nbranch refs/heads/main\n` },
    "git -C /r/sandbox fetch origin": { code: 0 },
    "git -C /r/sandbox rev-parse --verify --quiet refs/heads/24-add-slugify-text": { code: 1 },
    "hc get t11": { stdout: JSON.stringify({ labels: { "herdr.space": "s3", "herdr.tab": "b1" } }) },
    "herdr-app do": { stdout: '{"tab":"b9"}' }, ...over };
  const run = async (cmd: string, args: string[]) => { calls.push([cmd, ...args]); const k = Object.keys(answers).filter((p) => [cmd, ...args].join(" ").startsWith(p)).sort((a, b) => b.length - a.length)[0]; const a = (k && answers[k]) || {}; return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" }; };
  return { calls, run };
}

test("launch creates worktrees/24-add-slugify-text from origin/HEAD and opens a tab there", async () => {
  const f = fake();
  const r = await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: true, run: f.run });
  expect(f.calls).toContainEqual(["git", "-C", M, "worktree", "add", "worktrees/24-add-slugify-text", "-b", "24-add-slugify-text", "origin/HEAD"]);
  const tab = f.calls.find((c) => c[0] === "herdr-app")!;
  expect(tab.slice(0, 3)).toEqual(["herdr-app", "do", "tab.new"]);
  const p = JSON.parse(tab[3]!);
  expect(p).toMatchObject({ name: "#24 Add slugify(text)", folder: `${M}/worktrees/24-add-slugify-text`, argv: ["claude"], focus: true });
  expect(p.space).toBeUndefined();
  expect(p.task).toContain("hgs start 24 --agent lead-24");
  expect(p.task).toContain("https://github.com/o/sandbox/issues/24");
  expect(r).toMatchObject({ worktree: `${M}/worktrees/24-add-slugify-text`, branch: "24-add-slugify-text", reused: false });
});
test("launch from an agent's terminal opens the tab in that terminal's Space", async () => {
  const f = fake(); await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: "t11", focus: false, run: f.run });
  expect(JSON.parse(f.calls.find((c) => c[0] === "herdr-app")![3]!)).toMatchObject({ space: "s3", focus: false });
});
test("launch from inside a worktree uses the main checkout", async () => {
  const f = fake(); await launch({ issue, repo: "o/sandbox", cfg, cwd: `${M}/worktrees/7-x`, terminal: null, focus: false, run: f.run });
  expect(f.calls.some((c) => c.join(" ").startsWith(`git -C ${M} worktree add`))).toBe(true);
});
test("launch reuses an existing worktree and skips fetch and add", async () => {
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\n\nworktree ${M}/worktrees/24-add-slugify-text\nbranch refs/heads/24-add-slugify-text\n` } });
  const r = await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run });
  expect(r.reused).toBe(true); expect(f.calls.some((c) => c.includes("fetch") || c.includes("add"))).toBe(false);
});
test("launch checks out an existing branch without -b", async () => {
  const f = fake({ "git -C /r/sandbox rev-parse --verify --quiet refs/heads/24-add-slugify-text": { code: 0 } });
  await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run });
  expect(f.calls).toContainEqual(["git", "-C", M, "worktree", "add", "worktrees/24-add-slugify-text", "24-add-slugify-text"]);
});
test("launch refuses a non-Ready or claimed issue before running anything", async () => {
  const f = fake();
  await expect(launch({ issue: { ...issue, fields: { ...issue.fields, Status: "Backlog" } }, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run })).rejects.toThrow("is Backlog, not Ready");
  await expect(launch({ issue: { ...issue, claim: { worker: "x/y" } }, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run })).rejects.toThrow("already claimed by x/y");
  expect(f.calls).toEqual([]);
});
test("launch refuses when worktrees/ isn't ignored, or no agent is set", async () => {
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: fake({ "git -C /r/sandbox check-ignore -q worktrees/": { code: 1 } }).run })).rejects.toThrow("add worktrees/ to .gitignore");
  await expect(launch({ issue, repo: "o/sandbox", cfg: {}, cwd: M, terminal: null, focus: false, run: fake().run })).rejects.toThrow("pick an agent");
});
test("a failing git or herdr-app command stops launch with its stderr", async () => {
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: fake({ "git -C /r/sandbox fetch origin": { code: 128, stderr: "no remote" } }).run })).rejects.toThrow("no remote");
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: fake({ "herdr-app do": { code: 1, stderr: "no herdr" } }).run })).rejects.toThrow("no herdr");
});
test("the hgs launch command reads --cwd, the issue and meta.repo, and --json prints the result", async () => {
  const f = fake(); const out: string[] = [];
  const ctx = {
    json: true, out: (s: string) => out.push(s),
    config: { load: () => ({ launch: cfg }), save() {} },
    client: () => ({ show: async () => issue, meta: async () => ({ repo: "o/sandbox" }) }),
    run: f.run, env: { agent: null, host: null, terminal: null, cwd: "/elsewhere" },
  } as unknown as Ctx;
  expect(await COMMANDS.launch!(ctx, parseArgs(["launch", "24", "--cwd", M, "--json"]))).toBe(0);
  expect(JSON.parse(out[0]!)).toMatchObject({ worktree: `${M}/worktrees/24-add-slugify-text`, branch: "24-add-slugify-text" });
});
