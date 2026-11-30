import { expect, test } from "bun:test";
import { cleanWorktree, launch, review } from "../../src/cli/launch.ts";
import { DEFAULT_REVIEWERS, DEFAULT_REVIEW_PROMPT } from "../../src/shared/agent-runs.ts";
import { COMMANDS, parseArgs, type Ctx } from "../../src/cli/commands.ts";

const M = "/r/sandbox"; // main checkout
const issue = { id: "24", number: 24, version: 3, fields: { title: "Add slugify(text)", Status: "Ready" }, claim: null, progress: null } as any;
const cfg = { program: "claude", argv: ["claude"] };
function fake(over: Record<string, { code?: number; stdout?: string; stderr?: string }> = {}) {
  const calls: string[][] = [];
  const answers: Record<string, { code?: number; stdout?: string; stderr?: string }> = {
    "git -C /r/sandbox/worktrees/7-x rev-parse --path-format=absolute --git-common-dir": { stdout: `${M}/.git\n` },
    "git -C /r/sandbox/worktrees/24-add-slugify-text rev-parse --path-format=absolute --git-common-dir": { stdout: `${M}/.git\n` },
    "git -C /r/sandbox rev-parse --path-format=absolute --git-common-dir": { stdout: `${M}/.git\n` },
    "git -C /r/sandbox check-ignore -q worktrees/": { code: 0 },
    "git -C /r/sandbox remote get-url origin": { stdout: "https://github.com/o/sandbox.git\n" },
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
  // worktrees/ not ignored: launch adds it to the repo's local exclude file (never committed) and carries on
  const f2 = fake({ "git -C /r/sandbox check-ignore -q worktrees/": { code: 1 } }); const added: string[][] = [];
  const r2 = await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f2.run, excludeLocally: async (file, line) => { added.push([file, line]); } });
  expect(added).toEqual([[`${M}/.git/info/exclude`, "worktrees/"]]);
  expect(r2.excluded).toBe(true);
  expect(f2.calls.some((c) => c.join(" ").startsWith(`git -C ${M} worktree add`))).toBe(true);
  const f = fake(); await launch({ issue, repo: "o/sandbox", cfg: {}, cwd: M, terminal: null, focus: false, run: f.run }); // no agent configured: Claude
  expect(JSON.parse(f.calls.find((c) => c[0] === "herdr-app")![3]!).argv).toEqual(["claude"]);
});
test("a failing git or herdr-app command stops launch with its stderr", async () => {
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: fake({ "git -C /r/sandbox fetch origin": { code: 128, stderr: "no remote" } }).run })).rejects.toThrow("no remote");
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: fake({ "herdr-app do": { code: 1, stderr: "no herdr" } }).run })).rejects.toThrow("no herdr");
});
test("the hgs launch command reads --cwd, the issue and meta.repo, and --json prints the result", async () => {
  const f = fake(); const out: string[] = [];
  const ctx = {
    json: true, out: (s: string) => out.push(s),
    config: { load: () => ({ launch: cfg, hubUrl: "http://h", token: "t" }), save() {} }, registry: { load: () => null },
    makeClient: () => ({ show: async () => issue, meta: async () => ({ repo: "o/sandbox" }) }),
    run: f.run, env: { agent: null, host: null, terminal: null, cwd: "/elsewhere" },
  } as unknown as Ctx;
  expect(await COMMANDS.launch!(ctx, parseArgs(["launch", "24", "--cwd", M, "--json"]))).toBe(0);
  expect(JSON.parse(out[0]!)).toMatchObject({ worktree: `${M}/worktrees/24-add-slugify-text`, branch: "24-add-slugify-text" });
});

const wt = `${M}/worktrees/24-add-slugify-text`;
/** No registry on this machine: hgs uses config.json's hub. */
const legacyHub = { registry: { load: () => null }, config: { load: () => ({ hubUrl: "http://h", token: "t" }), save() {} } };
const rv = (i: any) => review({ issue: i, repo: "o/sandbox", pr: 61, reviewers: DEFAULT_REVIEWERS, prompt: DEFAULT_REVIEW_PROMPT, terminal: "t11", run: fake().run });
test("review starts one claude -p terminal under the lead that outlives it", async () => {
  const f = fake();
  const r = await review({ issue: { ...issue, id: "31", number: 31, fields: { title: "wordCount counts CRLF twice" } }, repo: "o/sandbox", pr: 61, reviewers: DEFAULT_REVIEWERS, prompt: DEFAULT_REVIEW_PROMPT, terminal: "t11", run: f.run });
  const c = f.calls.find((x) => x[1] === "run")!;
  expect(c.slice(0, 16)).toEqual(["hc", "run", "--bg", "--parent", "t11", "--outlive-parent", "--no-notify", "--label", "hgs.issue=31", "--label", "hgs.review=Claude", "--name", "review-claude-31", "--", "claude", "-p"]);
  expect(c[16]).toContain("Review PR #61 for issue #31");
  expect(r.terminals).toEqual(["review-claude-31"]);
});
const ls = (...names: string[]) => ({ "hc ls --all --json": { stdout: JSON.stringify(names.map((name, i) => ({ address: `t${i + 20}`, name, state: i % 2 ? "finished" : "live" }))) } });
const rv2 = (i: any, ...names: string[]) => review({ issue: i, repo: "o/sandbox", pr: 61, reviewers: DEFAULT_REVIEWERS, prompt: DEFAULT_REVIEW_PROMPT, terminal: "t11", run: fake(ls(...names)).run });
const i31 = { ...issue, id: "31", number: 31 };
test("review round comes from the existing review terminals, whatever the step says", async () => {
  expect((await rv2(i31)).terminals).toEqual(["review-claude-31"]);
  expect((await rv2(i31, "review-claude-31")).terminals).toEqual(["review-claude-31-r2"]);
  expect((await rv2(i31, "review-claude-31", "review-claude-31-r2")).terminals).toEqual(["review-claude-31-r3"]);
  expect((await rv2({ ...i31, progress: { step: "pr", round: 1 } }, "review-claude-31")).terminals).toEqual(["review-claude-31-r2"]);
});
test("a finished earlier reviewer counts, and other issues or reviewers do not", async () => {
  expect((await rv2(i31, "review-claude-30", "review-codex-31", "review-claude-310", "review-claude-31-r4")).terminals).toEqual(["review-claude-31-r5"]);
  expect((await rv2(i31, "review-claude-30", "review-codex-31")).terminals).toEqual(["review-claude-31"]);
});
test("review lists terminals once and starts the reviewer after that", async () => {
  const f = fake(ls("review-claude-31"));
  await review({ issue: i31, repo: "o/sandbox", pr: 61, reviewers: DEFAULT_REVIEWERS, prompt: DEFAULT_REVIEW_PROMPT, terminal: "t11", run: f.run });
  const kinds = f.calls.map((c) => c.slice(0, 2).join(" "));
  expect(kinds.filter((k) => k === "hc ls").length).toBe(1);
  expect(kinds.indexOf("hc ls")).toBeLessThan(kinds.indexOf("hc run"));
});
test("review names a hub-born issue's terminal review-claude-l-3", async () => {
  expect((await rv({ ...issue, id: "L-3", number: null })).terminals).toEqual(["review-claude-l-3"]);
});
test("cleanWorktree removes the issue's worktree and deletes its merged branch", async () => {
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\n\nworktree ${wt}\nbranch refs/heads/24-add-slugify-text\n` } });
  const r = await cleanWorktree({ issue, cwd: wt, run: f.run });
  expect(f.calls).toContainEqual(["git", "-C", M, "worktree", "remove", wt]);
  expect(f.calls).toContainEqual(["git", "-C", M, "branch", "-d", "24-add-slugify-text"]);
  expect(r).toEqual({ removed: wt, branchDeleted: true });
});
test("cleanWorktree refuses a worktree with uncommitted changes and keeps the branch", async () => {
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${wt}\nbranch refs/heads/24-add-slugify-text\n` }, [`git -C ${M} worktree remove`]: { code: 128, stderr: "contains modified or untracked files" } });
  await expect(cleanWorktree({ issue, cwd: M, run: f.run })).rejects.toThrow("contains modified or untracked files");
  expect(f.calls.some((c) => c.includes("-d"))).toBe(false);
});
test("cleanWorktree finds the worktree by number even after a title change", async () => {
  const old = `${M}/worktrees/24-old-title`;
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\n\nworktree ${old}\nbranch refs/heads/24-old-title\n` } });
  expect((await cleanWorktree({ issue, cwd: M, run: f.run })).removed).toBe(old);
});
test("cleanWorktree skips a worker worktree nested in the lead's and takes the direct child", async () => {
  const nested = `${M}/worktrees/24-add-slugify-text/worktrees/24-worker`;
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\n\nworktree ${nested}\nbranch refs/heads/24-worker\n\nworktree ${wt}\nbranch refs/heads/24-add-slugify-text\n` } });
  expect((await cleanWorktree({ issue, cwd: M, run: f.run })).removed).toBe(wt);
});
test("cleanWorktree finds a worktree launched as L-3 after the issue got number 45", async () => {
  const l3 = `${M}/worktrees/l-3-local-idea`;
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${M}\n\nworktree ${l3}\nbranch refs/heads/l-3-local-idea\n` } });
  expect((await cleanWorktree({ issue: { ...issue, id: "L-3", number: 45 }, cwd: M, run: f.run })).removed).toBe(l3);
});
test("hgs stop --clean leaves the claim when cleanup fails", async () => {
  const f = fake({ "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${wt}\nbranch refs/heads/24-add-slugify-text\n` }, [`git -C ${M} worktree remove`]: { code: 128, stderr: "contains modified" } });
  let stopped = false; const out: string[] = [];
  const ctx = { json: false, out: (s: string) => out.push(s), ...legacyHub, makeClient: () => ({ show: async () => issue, stop: async () => { stopped = true; return issue; } }), run: f.run, env: { agent: null, host: null, terminal: null, cwd: M } } as unknown as Ctx;
  expect(await COMMANDS.stop!(ctx, parseArgs(["stop", "24", "--clean"]))).toBe(1);
  expect(stopped).toBe(false);
});
const keptList = { "git -C /r/sandbox worktree list --porcelain": { stdout: `worktree ${wt}\nbranch refs/heads/24-add-slugify-text\n` }, [`git -C ${M} branch -d`]: { code: 1, stderr: "not fully merged" } };
const stopCtx = (json: boolean, out: string[]) => ({ json, out: (s: string) => out.push(s), ...legacyHub, makeClient: () => ({ show: async () => issue, stop: async () => issue }), run: fake(keptList).run, env: { agent: null, host: null, terminal: null, cwd: M } }) as unknown as Ctx;
test("an unmerged branch is kept: branchDeleted false, and hgs stop --clean names it", async () => {
  expect(await cleanWorktree({ issue, cwd: M, run: fake(keptList).run })).toMatchObject({ removed: wt, branchDeleted: false });
  const out: string[] = [];
  expect(await COMMANDS.stop!(stopCtx(false, out), parseArgs(["stop", "24", "--clean"]))).toBe(0);
  expect(out).toContain("kept branch 24-add-slugify-text: not merged yet");
});
test("hgs stop --clean --json prints one JSON document with clean.removed", async () => {
  const out: string[] = [];
  expect(await COMMANDS.stop!(stopCtx(true, out), parseArgs(["stop", "24", "--clean", "--json"]))).toBe(0);
  expect(out.length).toBe(1);
  expect(JSON.parse(out[0]!).clean).toMatchObject({ removed: wt, branchDeleted: false });
});
test("hgs review needs the lead's terminal", async () => {
  const ctx = { env: { terminal: null } } as unknown as Ctx;
  await expect(COMMANDS.review!(ctx, parseArgs(["review", "24", "--pr", "5"]))).rejects.toThrow("from the lead's terminal");
});

// 20 Nov bug: Start ran in the focused Space's repo (herdr-gh-sync), not a checkout of the issue's repo.
test("launch refuses a folder that isn't a checkout of the hub's repo, before changing anything", async () => {
  const f = fake({ "git -C /r/sandbox remote get-url origin": { stdout: "https://github.com/o/other.git\n" }, "git -C /r/sandbox check-ignore -q worktrees/": { code: 1 } });
  const added: string[][] = [];
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run, excludeLocally: async (a, b) => { added.push([a, b]); } })).rejects.toThrow("/r/sandbox is a checkout of o/other, not o/sandbox");
  expect(added).toEqual([]);
  expect(f.calls.some((c) => c.includes("fetch") || c.includes("add") || c[0] === "herdr-app")).toBe(false);
});
test("launch refuses a repo with no origin remote", async () => {
  const f = fake({ "git -C /r/sandbox remote get-url origin": { code: 2, stderr: "error: No such remote 'origin'" } });
  await expect(launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run })).rejects.toThrow("/r/sandbox has no origin remote, so it isn't a checkout of o/sandbox");
});
test("launch accepts the ssh remote form and ignores case", async () => {
  const f = fake({ "git -C /r/sandbox remote get-url origin": { stdout: "git@github.com:O/Sandbox.git\n" } });
  const r = await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: null, focus: false, run: f.run });
  expect(r.branch).toBe("24-add-slugify-text");
});
test("launch opens the tab in the Space it is given, without asking hc", async () => {
  const f = fake(); await launch({ issue, repo: "o/sandbox", cfg, cwd: M, terminal: "t11", space: "s9", focus: true, run: f.run });
  expect(JSON.parse(f.calls.find((c) => c[0] === "herdr-app")![3]!).space).toBe("s9");
  expect(f.calls.some((c) => c[0] === "hc")).toBe(false);
});
