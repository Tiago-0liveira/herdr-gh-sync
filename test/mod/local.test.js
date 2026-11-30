import { test, expect } from "bun:test";
import * as L from "../../mod/lib/local.js";
import { ARGV, readLocal, fetchBase } from "../../mod/lib/local-read.js";

test("branch to issue", () => {
  expect(L.branchIssue("10-cli")).toBe(10);
  expect(L.branchIssue("10_fix")).toBe(10);
  expect(L.branchIssue("10")).toBe(10);
  expect(L.branchIssue("100-x")).toBe(100);
  expect(L.branchIssue("feature/10-x")).toBeNull();
  expect(L.branchIssue("x-10")).toBeNull();
  expect(L.branchIssue("")).toBeNull();
  expect(L.branchIssue(null)).toBeNull();
});

const WORKTREES = `worktree /r
HEAD 1111111111111111111111111111111111111111
branch refs/heads/main

worktree /r/worktrees/10-cli
HEAD 2222222222222222222222222222222222222222
branch refs/heads/10-cli-parse-arguments

worktree /r/worktrees/detached
HEAD 3333333333333333333333333333333333333333
detached
`;

test("parses git output", () => {
  expect(L.parseWorktrees(WORKTREES)).toEqual([
    { path: "/r", branch: "main" },
    { path: "/r/worktrees/10-cli", branch: "10-cli-parse-arguments" },
    { path: "/r/worktrees/detached", branch: null },
  ]);
  expect(L.parseStatus(" M src/a.ts\nA  src/b.ts\n?? test/c.ts\n")).toEqual({ files: 3, untracked: 1, modified: 2 });
  expect(L.parseNumstat("30\t5\tsrc/a.ts\n12\t2\tsrc/b.ts\n")).toEqual({ added: 42, removed: 7 });
  expect(L.parseAheadBehind("0\t1\n")).toEqual({ behind: 0, ahead: 1 });
  expect(L.parseRefs("main\t1700000000\n10-cli-parse-arguments\t1700000600\n")).toEqual([
    { name: "main", committedAt: 1700000000000 }, { name: "10-cli-parse-arguments", committedAt: 1700000600000 },
  ]);
});

test("parses odd output", () => {
  expect(L.parseWorktrees("worktree /Users/me/My Repo/wt 10\nHEAD abc\nbranch refs/heads/feat/10/x\n\nworktree /bare\nbare\n")).toEqual([
    { path: "/Users/me/My Repo/wt 10", branch: "feat/10/x" }, { path: "/bare", branch: null },
  ]);
  expect(L.parseNumstat("-\t-\timg.png\n3\t1\ta b.txt\n")).toEqual({ added: 3, removed: 1 });
  expect(L.parseStatus("R  old -> new\n")).toEqual({ files: 1, untracked: 0, modified: 1 });
  expect(L.parseStatus("!! ignored\n")).toEqual({ files: 0, untracked: 0, modified: 0 });
  expect(L.parseStatus("")).toEqual({ files: 0, untracked: 0, modified: 0 });
  expect(L.parseNumstat("")).toEqual({ added: 0, removed: 0 });
  expect(L.parseWorktrees("")).toEqual([]);
  expect(L.parseRefs("")).toEqual([]);
  expect(L.parseRefs("garbage\n")).toEqual([]);
  expect(L.parseAheadBehind("garbage")).toBeNull();
  expect(L.parseAheadBehind("")).toBeNull();
  expect(() => L.parseStatus(null)).not.toThrow();
});

const tree = (files, untracked, added = 0, removed = 0) => ({ files, untracked, modified: files - untracked, added, removed });
const br = (o) => ({ name: "10-x", path: "/r/wt/10-x", committedAt: 1000, ahead: 1, behind: 0, tree: tree(0, 0), ...o });

test("picks the branch", () => {
  const dirty = br({ name: "10-old", committedAt: 1000, tree: tree(2, 0, 4, 1) });
  const cleanNew = br({ name: "10-new", committedAt: 5000 });
  expect(L.pickBranch([cleanNew, dirty])).toEqual({ branch: dirty, more: 1 });
  const cleanOld = br({ name: "10-older", committedAt: 10 });
  expect(L.pickBranch([cleanOld, cleanNew])).toEqual({ branch: cleanNew, more: 1 });
  expect(L.pickBranch([])).toBeNull();
  expect(L.pickBranch([br({ path: null, tree: null })]).more).toBe(0);
});

const snap = (branches) => ({ at: 0, base: "origin/main", fetchedAt: null, fetchFailed: false, byIssue: { 10: branches } });
const local = (b) => L.localFor({ number: 10 }, snap([br(b)]));

test("cell states", () => {
  const dirty = local({ ahead: 1, behind: 0, tree: tree(3, 1, 42, 7) });
  expect(dirty).toMatchObject({ kind: "dirty", files: 3, untracked: 1, modified: 2, added: 42, removed: 7, ahead: 1, behind: 0, more: 0, branch: "10-x", path: "/r/wt/10-x", branches: ["10-x"] });
  expect(L.localCell(dirty, "full")).toEqual({ kind: "dirty", dot: true, files: "3 files", added: "+42", removed: "−7", word: null, ahead: { text: "1", zero: false }, behind: { text: "0", zero: true }, more: null });
  const untracked = local({ tree: tree(2, 2) });
  expect(L.localCell(untracked, "full")).toMatchObject({ kind: "dirty", dot: true, files: "2 files", added: null, removed: null });
  expect(L.localCell(local({ tree: tree(1, 0, 1, 0) }), "full").files).toBe("1 file");
  const clean = local({ ahead: 2 });
  expect(L.localCell(clean, "full")).toMatchObject({ kind: "clean", dot: false, files: null, word: "clean", ahead: { text: "2", zero: false } });
  const noWt = local({ path: null, tree: null });
  expect(noWt.kind).toBe("branch");
  expect(L.localCell(noWt, "full")).toMatchObject({ kind: "branch", dot: false, word: "not checked out" });
  expect(L.localCell(dirty, "compact")).toMatchObject({ dot: true, files: "3", added: null, removed: null, word: null });
  expect(L.localCell(clean, "compact")).toMatchObject({ word: null });
  expect(L.localCell(null, "full")).toBeNull();
  expect(L.localFor({ number: 10 }, null)).toBeNull();
  expect(L.localFor({ number: null, id: "L-3" }, snap([br({})]))).toBeNull();
  expect(L.localFor({ number: 11 }, snap([br({})]))).toBeNull();
  const two = L.localFor({ number: 10 }, snap([br({ name: "10-a" }), br({ name: "10-b", committedAt: 9000 })]));
  expect(L.localCell(two, "full").more).toBe("+1");
  expect(two.branches).toEqual(["10-b", "10-a"]);
  expect(L.shortCount(999)).toBe("999");
  expect(L.shortCount(1000)).toBe("1k");
  expect(L.shortCount(1204)).toBe("1.2k");
  expect(L.shortCount(12345)).toBe("12.3k");
  expect(L.localCell(local({ tree: tree(1200, 0, 1204, 3) }), "full")).toMatchObject({ files: "1.2k files", added: "+1.2k" });
  expect(L.localSortValue(dirty)).toBe(300001);
  expect(L.localSortValue(null)).toBeNull();
});

test("tooltip", () => {
  const s = { ...snap([br({ ahead: 1, behind: 0, tree: tree(3, 1, 42, 7) })]), fetchedAt: 1_000_000 };
  const l = L.localFor({ number: 10 }, s);
  expect(L.localTooltip(l, s, 1_000_000 + 2 * 60_000)).toBe("10-x · /r/wt/10-x · 2 modified · 1 untracked · 1 ahead of origin/main, 0 behind · fetched 2 min ago");
  const failed = { ...s, fetchFailed: true, fetchedAt: 1_000_000 };
  expect(L.localTooltip(l, failed, 1_000_000 + 2 * 3600_000)).toEndWith("couldn't fetch · last fetched 2 h ago");
  const clean = L.localFor({ number: 10 }, snap([br({ path: null, tree: null }), br({ name: "10-b", committedAt: 0 })]));
  expect(L.localTooltip(clean, snap([]), 0)).toBe("10-x · not checked out · 1 ahead of origin/main, 0 behind · also 10-b");
  expect(L.localTooltip(null, s, 0)).toBe("");
});

// ---------------------------------------------------------------- the reader

/** A fake `run` answering by the joined argv; records every call. */
function fakeRun(answers, { throwAll = false } = {}) {
  const calls = [];
  const run = async (command, args, opts) => {
    calls.push({ command, args, opts });
    if (throwAll) throw new Error("git: not found");
    const key = `${command} ${args.join(" ")}`;
    for (const [k, v] of Object.entries(answers)) if (key === k) return typeof v === "string" ? { code: 0, stdout: v, stderr: "" } : v;
    return { code: 128, stdout: "", stderr: "fatal" };
  };
  return { run, calls };
}
const M = "/r";
const ANSWERS = {
  [`git ${ARGV.base(M, "origin/HEAD").join(" ")}`]: "origin/main\n",
  [`git ${ARGV.worktrees(M).join(" ")}`]: WORKTREES,
  [`git ${ARGV.refs(M).join(" ")}`]: "main\t1700000000\n10-cli-parse-arguments\t1700000600\n12-other\t1700000300\n33-skip\t1\n",
  [`git ${ARGV.commonDir(M).join(" ")}`]: "/r/.git\n",
  [`git ${ARGV.remoteRef(M, "origin/main").join(" ")}`]: "abc\n",
  ["stat -f %m /r/.git/FETCH_HEAD"]: "1700000900\n",
  [`git ${ARGV.count(M, "origin/main", "10-cli-parse-arguments").join(" ")}`]: "0\t1\n",
  [`git ${ARGV.count(M, "origin/main", "12-other").join(" ")}`]: "3\t0\n",
  [`git ${ARGV.status("/r/worktrees/10-cli").join(" ")}`]: " M src/a.ts\nA  src/b.ts\n?? test/c.ts\n",
  [`git ${ARGV.numstat("/r/worktrees/10-cli").join(" ")}`]: "30\t5\tsrc/a.ts\n12\t2\tsrc/b.ts\n",
};

test("argv lists", () => {
  expect(ARGV.status("/p")).toEqual(["-C", "/p", "--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all"]);
  expect(ARGV.numstat("/p")).toEqual(["-C", "/p", "--no-optional-locks", "diff", "--numstat", "HEAD"]);
  expect(ARGV.count("/r", "origin/main", "10-x")).toEqual(["-C", "/r", "rev-list", "--left-right", "--count", "origin/main...10-x"]);
  expect(ARGV.refs("/r")).toEqual(["-C", "/r", "for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"]);
  expect(ARGV.worktrees("/r")).toEqual(["-C", "/r", "worktree", "list", "--porcelain"]);
  expect(ARGV.base("/r", "origin/HEAD")).toEqual(["-C", "/r", "rev-parse", "--abbrev-ref", "origin/HEAD"]);
});

test("reads only", async () => {
  const { run, calls } = fakeRun(ANSWERS);
  const s = await readLocal(run, M, "origin/HEAD", new Set([10, 12]), { now: 5 });
  const READS = ["worktree", "for-each-ref", "rev-parse", "rev-list", "status", "diff"];
  for (const c of calls) {
    expect(["git", "stat"]).toContain(c.command);
    if (c.command !== "git") continue;
    const sub = c.args.find((a, i) => i >= 2 && !a.startsWith("-"));
    expect(READS).toContain(sub);
    if (sub === "status" || sub === "diff") expect(c.args).toContain("--no-optional-locks");
    expect(c.args.join(" ")).not.toContain("33-skip");
  }
  expect(s).toEqual({
    at: 5, base: "origin/main", fetchedAt: 1700000900000, fetchFailed: false, main: "/r", remoteBase: true,
    roots: ["/r", "/r/worktrees/10-cli", "/r/worktrees/detached"],
    byIssue: {
      10: [{ name: "10-cli-parse-arguments", path: "/r/worktrees/10-cli", committedAt: 1700000600000, ahead: 1, behind: 0, tree: { files: 3, untracked: 1, modified: 2, added: 42, removed: 7 } }],
      12: [{ name: "12-other", path: null, committedAt: 1700000300000, ahead: 0, behind: 3, tree: null }],
    },
  });
  expect(calls.some((c) => c.args.includes("status") && c.args.includes("/r"))).toBe(false);
});

test("reader survives failures", async () => {
  expect(await readLocal(fakeRun({}, { throwAll: true }).run, M, "origin/HEAD", new Set([10]), { now: 0 })).toBeNull();
  const noWt = { ...ANSWERS, [`git ${ARGV.worktrees(M).join(" ")}`]: { code: 128, stdout: "", stderr: "not a git repository" } };
  expect(await readLocal(fakeRun(noWt).run, M, "origin/HEAD", new Set([10]), { now: 0 })).toBeNull();
  const noRefs = { ...ANSWERS }; delete noRefs[`git ${ARGV.refs(M).join(" ")}`];
  expect(await readLocal(fakeRun(noRefs).run, M, "origin/HEAD", new Set([10]), { now: 0 })).toBeNull();
  const badStatus = { ...ANSWERS }; delete badStatus[`git ${ARGV.status("/r/worktrees/10-cli").join(" ")}`];
  const s = await readLocal(fakeRun(badStatus).run, M, "origin/HEAD", new Set([10, 12]), { now: 0 });
  expect(s.byIssue[10]).toBeUndefined();
  expect(s.byIssue[12]).toHaveLength(1);
  const noStat = { ...ANSWERS }; delete noStat["stat -f %m /r/.git/FETCH_HEAD"];
  expect((await readLocal(fakeRun(noStat).run, M, "origin/HEAD", new Set([10]), { now: 0 })).fetchedAt).toBeNull();
  // A run that resolves to junk instead of { code, stdout } is a failure too.
  expect(await readLocal(async () => undefined, M, "origin/HEAD", new Set([10]), { now: 0 })).toBeNull();
});

test("fetch", () => {
  // BatchMode goes on git's own sshCommand (-c), so a user's GIT_SSH_COMMAND still wins and core.sshCommand is kept.
  expect(L.fetchArgv("/r", "origin/main")).toEqual({ command: "env", args: ["GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never", "git", "-c", "core.sshCommand=ssh -o BatchMode=yes", "-C", "/r", "fetch", "--quiet", "--no-tags", "--no-auto-maintenance", "--no-recurse-submodules", "origin", "main"] });
  expect(L.fetchArgv("/r", "origin/main", "ssh -i ~/.ssh/id_work\n").args).toContain("core.sshCommand=ssh -i ~/.ssh/id_work -o BatchMode=yes");
  expect(L.fetchArgv("/r", "origin/main", "  ").args).toContain("core.sshCommand=ssh -o BatchMode=yes");
  expect(L.fetchArgv("/r", "origin/main").args.some((a) => a.startsWith("GIT_SSH_COMMAND="))).toBe(false);
  expect(L.fetchArgv("/r", "upstream/release/2.0").args.slice(-2)).toEqual(["upstream", "release/2.0"]);
  expect(L.fetchArgv("/r", "main")).toBeNull();
  expect(L.fetchArgv("/r", "")).toBeNull();
  const now = 1_000_000;
  const due = (o) => L.fetchDue({ now, fetchedAt: null, lastTryAt: null, running: false, enabled: true, ...o });
  expect(due({ fetchedAt: now - 300000 })).toBe(true);
  expect(due({ fetchedAt: now - 299999 })).toBe(false);
  expect(due({})).toBe(true);
  expect(due({ running: true })).toBe(false);
  expect(due({ enabled: false })).toBe(false);
  expect(due({ lastTryAt: now - 1000 })).toBe(false);
  expect(due({ lastTryAt: now - 300000, fetchedAt: now - 400000 })).toBe(true);
});

test("single flight and fetch timing", async () => {
  const calls = [];
  const rejecting = async (c, a, o) => { calls.push(o); throw new Error("timed out"); };
  expect(await fetchBase(rejecting, "/r", "origin/main")).toEqual({ ok: false });
  expect(calls.at(-1)).toEqual({ timeout: 20000 }); // the fetch; the sshCommand read before it failing doesn't stop it
  expect(await fetchBase(async () => ({ code: 0, stdout: "" }), "/r", "origin/main")).toEqual({ ok: true });
  expect(await fetchBase(async () => ({ code: 1, stdout: "" }), "/r", "origin/main")).toEqual({ ok: false });
  // The configured sshCommand is read first and kept; unset (exit 1) falls back to plain ssh.
  const seen = [];
  const withSsh = async (c, a) => { seen.push(a); return a.includes("config") ? { code: 0, stdout: "ssh -i ~/.ssh/id_work\n" } : { code: 0, stdout: "" }; };
  expect(await fetchBase(withSsh, "/r", "origin/main")).toEqual({ ok: true });
  expect(seen[0]).toEqual(["-C", "/r", "config", "--get", "core.sshCommand"]);
  expect(seen[1]).toContain("core.sshCommand=ssh -i ~/.ssh/id_work -o BatchMode=yes");
  const unset = [];
  await fetchBase(async (c, a) => { unset.push(a); return { code: a.includes("config") ? 1 : 0, stdout: "" }; }, "/r", "origin/main");
  expect(unset[1]).toContain("core.sshCommand=ssh -o BatchMode=yes");
  let n = 0;
  expect(await fetchBase(async () => { n++; return { code: 0 }; }, "/r", "main")).toEqual({ ok: false });
  expect(n).toBe(0);
});

test("shared snapshot", () => {
  const s = { at: 1_000_000, base: "origin/main", fetchedAt: 5, fetchFailed: false, byIssue: { 10: [br({})] } };
  expect(L.localFromShared(L.localToShared(s), s.at + 89000)).toEqual(s);
  expect(L.localFromShared(JSON.parse(JSON.stringify(L.localToShared(s))), s.at + 89000)).toEqual(JSON.parse(JSON.stringify(s)));
  expect(L.localFromShared(L.localToShared(s), s.at + 91000)).toBeNull();
  expect(L.localFromShared("x", 0)).toBeNull();
  expect(L.localFromShared(null, 0)).toBeNull();
  expect(L.localFromShared({ at: 0, snapshot: { byIssue: null } }, 0)).toBeNull();
});

test("development line", () => {
  expect(L.localLine(local({ ahead: 1, behind: 0, tree: tree(3, 0, 42, 7) }), "origin/main")).toBe("3 files changed +42 −7 · 1 ahead, 0 behind main");
  expect(L.localLine(local({ tree: tree(1, 1) }), "origin/main")).toBe("1 file changed · 1 ahead, 0 behind main");
  expect(L.localLine(local({}), "main")).toBe("No uncommitted changes · 1 ahead, 0 behind main");
  expect(L.localLine(local({ path: null, tree: null }), "upstream/dev")).toBe("Not checked out · 1 ahead, 0 behind dev");
  expect(L.localLine(null, "main")).toBe("");
});

// ---------------------------------------------------------------- scheduling across copies (review fix 4)

const snapAt = (at, o = {}) => ({ at, base: "origin/main", fetchedAt: null, fetchFailed: false, fetchTryAt: null, byIssue: { 10: [br({})] }, ...o });

test("schedule: read unless one is running here or another copy read under 13 s ago", () => {
  const now = 1_000_000;
  expect(L.localNext({ now, prev: null, mine: {} }).kind).toBe("read");
  expect(L.localNext({ now, prev: null, mine: { reading: true } }).kind).toBe("skip");
  expect(L.localNext({ now, prev: L.localToShared(snapAt(now - 5000)), mine: {} }).kind).toBe("skip");
  expect(L.localNext({ now, prev: L.localToShared(snapAt(now - 5000)), mine: {}, force: true }).kind).toBe("read");
  expect(L.localNext({ now, prev: L.localToShared(snapAt(now - 14000)), mine: {} }).kind).toBe("read");
});

test("schedule: a second copy doesn't fetch while the first one's try is under 5 minutes old", () => {
  const now = 10_000_000;
  const first = L.localNext({ now, prev: null, mine: {}, snapshot: snapAt(now), enabled: true, canFetch: true });
  expect(first.kind).toBe("fetch");
  expect(first.tryAt).toBe(now);
  // The first copy published its try before fetching; the second copy reads that.
  const prev = L.localToShared(L.localValue(snapAt(now), null, { tryAt: first.tryAt }));
  expect(prev.snapshot.fetchTryAt).toBe(now);
  expect(L.localNext({ now: now + 60_000, prev, mine: {}, snapshot: snapAt(now + 60_000), enabled: true, canFetch: true }).kind).not.toBe("fetch");
  expect(L.localNext({ now: now + 300_000, prev, mine: {}, snapshot: snapAt(now + 300_000), enabled: true, canFetch: true }).kind).toBe("fetch");
  expect(L.localNext({ now, prev: null, mine: { fetching: true }, snapshot: snapAt(now), enabled: true, canFetch: true }).kind).not.toBe("fetch");
  expect(L.localNext({ now, prev: null, mine: {}, snapshot: snapAt(now), enabled: true, canFetch: false }).kind).not.toBe("fetch");
  expect(L.localNext({ now, prev: null, mine: {}, snapshot: snapAt(now), enabled: false, canFetch: true }).kind).not.toBe("fetch");
});

test("schedule: the try time never moves backwards", () => {
  const prev = L.localToShared(snapAt(100, { fetchTryAt: 5000 }));
  expect(L.localValue(snapAt(200), prev, { tryAt: 3000 }).fetchTryAt).toBe(5000);
  expect(L.localValue(snapAt(200), prev, { tryAt: 9000 }).fetchTryAt).toBe(9000);
  expect(L.localValue(snapAt(200, { fetchTryAt: 7000 }), prev, {}).fetchTryAt).toBe(7000);
  expect(L.localValue(snapAt(200), null, {}).fetchTryAt).toBeNull();
});

test("schedule: an unchanged snapshot under 45 s old is not republished", () => {
  const now = 1_000_000;
  const prev = L.localToShared(snapAt(now - 20_000));
  expect(L.localPublishNeeded(prev, snapAt(now), now)).toBe(false);
  expect(L.localPublishNeeded(prev, snapAt(now, { byIssue: {} }), now)).toBe(true);
  expect(L.localPublishNeeded(L.localToShared(snapAt(now - 45_000)), snapAt(now), now)).toBe(true);
  expect(L.localPublishNeeded(null, snapAt(now), now)).toBe(true);
  const step = L.localNext({ now, prev, mine: {}, snapshot: snapAt(now), enabled: false, canFetch: true });
  expect(step.kind).toBe("skip");
  expect(L.localNext({ now, prev, mine: {}, snapshot: snapAt(now, { byIssue: {} }), enabled: false, canFetch: true })).toMatchObject({ kind: "publish" });
});

// ---------------------------------------------------------------- base, main worktree, prunable (review fixes 5, 9, 16)

test("a checkout without origin/HEAD falls back to origin/main, then origin/master", async () => {
  const noHead = { ...ANSWERS }; delete noHead[`git ${ARGV.base(M, "origin/HEAD").join(" ")}`];
  noHead[`git ${ARGV.base(M, "origin/main").join(" ")}`] = "origin/main\n";
  const s = await readLocal(fakeRun(noHead).run, M, "origin/HEAD", new Set([10]), { now: 0 });
  expect(s.base).toBe("origin/main");
  expect(s.byIssue[10]).toHaveLength(1);
  const master = { ...noHead }; delete master[`git ${ARGV.base(M, "origin/main").join(" ")}`];
  master[`git ${ARGV.base(M, "origin/master").join(" ")}`] = "origin/master\n";
  master[`git ${ARGV.count(M, "origin/master", "10-cli-parse-arguments").join(" ")}`] = "2\t0\n";
  expect((await readLocal(fakeRun(master).run, M, "origin/HEAD", new Set([10]), { now: 0 })).base).toBe("origin/master");
});

test("no base resolves: a noBase snapshot with no branches, and no fetch", async () => {
  const none = { ...ANSWERS }; delete none[`git ${ARGV.base(M, "origin/HEAD").join(" ")}`];
  const { run, calls } = fakeRun(none);
  const s = await readLocal(run, M, "origin/HEAD", new Set([10]), { now: 0 });
  expect(s).toMatchObject({ noBase: true, base: "origin/HEAD", byIssue: {} });
  expect(calls.some((c) => c.args.includes("rev-list"))).toBe(false);
  const custom = { ...ANSWERS }; delete custom[`git ${ARGV.base(M, "origin/HEAD").join(" ")}`];
  expect((await readLocal(fakeRun(custom).run, M, "upstream/dev", new Set([10]), { now: 0 })).noBase).toBe(true);
  expect(L.localNext({ now: 1e9, prev: null, mine: {}, snapshot: s, enabled: true, canFetch: L.canFetch(s) }).kind).not.toBe("fetch");
  expect(L.baseTip(s)).toBe("Can't find the base branch (origin/HEAD). Set launch.base in Settings › Start.");
  expect(L.baseTip({ ...s, noBase: false })).toBeNull();
});

test("only a remote-tracking base is fetched", async () => {
  const s = await readLocal(fakeRun(ANSWERS).run, M, "origin/HEAD", new Set([10]), { now: 0 });
  expect(L.canFetch(s)).toBe(true);
  const local = { ...ANSWERS, [`git ${ARGV.base(M, "release/1.0").join(" ")}`]: "release/1.0\n", [`git ${ARGV.count(M, "release/1.0", "10-cli-parse-arguments").join(" ")}`]: "0\t1\n" };
  const r = await readLocal(fakeRun(local).run, M, "release/1.0", new Set([10]), { now: 0 });
  expect(r.remoteBase).toBe(false);
  expect(L.canFetch(r)).toBe(false);
  expect(L.canFetch(null)).toBe(false);
});

test("a reader started in a linked worktree uses the main worktree", async () => {
  const W = "/r/worktrees/10-cli";
  const from = Object.fromEntries(Object.entries(ANSWERS).map(([k, v]) => [k.replace(`-C ${M} `, `-C ${W} `), v]));
  from[`git ${ARGV.commonDir(W).join(" ")}`] = "/r/.git\n";
  const s = await readLocal(fakeRun(from).run, W, "origin/HEAD", new Set([10]), { now: 0 });
  expect(s.main).toBe("/r");
  expect(s.fetchedAt).toBe(1700000900000); // the main worktree's FETCH_HEAD, in the common git dir
  const calls = [];
  await fetchBase(async (c, a, o) => { calls.push(a); return { code: 0 }; }, s.main, s.base);
  expect(calls[0]).toContain("/r");
  expect(calls[0]).not.toContain(W);
});

test("a worktree whose folder is gone shows its branch as not checked out", async () => {
  expect(L.parseWorktrees("worktree /r\nHEAD a\nbranch refs/heads/main\n\nworktree /gone\nHEAD b\nbranch refs/heads/10-x\nprunable gitdir file points to non-existent location\n")).toEqual([
    { path: "/r", branch: "main" }, { path: "/gone", branch: "10-x", prunable: true },
  ]);
  const gone = { ...ANSWERS, [`git ${ARGV.worktrees(M).join(" ")}`]: WORKTREES.replace("branch refs/heads/10-cli-parse-arguments", "branch refs/heads/10-cli-parse-arguments\nprunable gitdir file points to non-existent location") };
  const s = await readLocal(fakeRun(gone).run, M, "origin/HEAD", new Set([10]), { now: 0 });
  expect(s.byIssue[10][0]).toMatchObject({ path: null, tree: null });
  expect(L.localFor({ number: 10 }, s).kind).toBe("branch");
  expect(s.roots).not.toContain("/r/worktrees/10-cli");
});

test("roots stay readable when the snapshot is stale", () => {
  const v = L.localToShared(snapAt(0, { roots: ["/r", "/r/wt/10"] }));
  expect(L.localFromShared(v, 10_000_000)).toBeNull();
  expect(L.localRoots(v)).toEqual(["/r", "/r/wt/10"]);
  expect(L.localRoots(null)).toEqual([]);
  expect(L.localRoots({ snapshot: { roots: "x" } })).toEqual([]);
});

test("only a found checkout is cached, for 5 minutes", () => {
  expect(L.checkoutCache(null, 1000)).toBeNull(); // "none found" is never remembered
  const c = L.checkoutCache("/r", 1000);
  expect(L.cachedCheckout(c, 1000 + 299_999)).toBe("/r");
  expect(L.cachedCheckout(c, 1000 + 300_000)).toBeNull();
  expect(L.cachedCheckout(null, 0)).toBeNull();
});

test("after a read the checkout cache holds the main worktree, and a failed read clears it", () => {
  const c = L.checkoutCache("/r/.worktrees/10-x", 1000); // the focused pane's linked worktree, found as Start finds it
  expect(L.checkoutAfterRead(c, { main: "/r" })).toEqual({ folder: "/r", at: 1000 }); // keeps its age: a Space opened later is still seen within 5 min
  expect(L.checkoutAfterRead(c, { main: null })).toBe(c);
  expect(L.checkoutAfterRead(c, {})).toBe(c);
  expect(L.checkoutAfterRead(c, null)).toBeNull(); // the worktree was removed: look again on the next read
  expect(L.checkoutAfterRead(null, { main: "/r" })).toBeNull();
});

test("schedule: a shared fetch failure clears once FETCH_HEAD is from the try's second or later (stat gives whole seconds)", () => {
  const prev = L.localToShared(snapAt(100, { fetchTryAt: 1_700_000_000_600, fetchFailed: true })); // the losing copy's try, 0.6 s into the second
  expect(L.localValue(snapAt(200, { fetchedAt: 1_700_000_000_000 }), prev, {}).fetchFailed).toBe(false); // the winner's FETCH_HEAD, that same second
  expect(L.localValue(snapAt(200, { fetchedAt: 1_699_999_999_000 }), prev, {}).fetchFailed).toBe(true);
  expect(L.localValue(snapAt(200, { fetchedAt: null }), prev, {}).fetchFailed).toBe(true);
});

test("schedule: of two copies that tried at once, the later try fetches (the shared try time is the newest one)", () => {
  expect(L.fetchStillMine(L.localToShared(snapAt(0, { fetchTryAt: 5000 })), 5000)).toBe(true);
  expect(L.fetchStillMine(L.localToShared(snapAt(0, { fetchTryAt: 5004 })), 5000)).toBe(false); // another copy tried after us: it fetches
  expect(L.fetchStillMine(L.localToShared(snapAt(0, { fetchTryAt: 4990 })), 5000)).toBe(true); // ours is the later one (or our write isn't visible yet)
  expect(L.fetchStillMine(null, 5000)).toBe(true);
});

test("fetchBase asks `proceed` right before the fetch and skips it when that says no", async () => {
  const seen = [];
  const run = async (c, a) => { seen.push(a); return { code: 0, stdout: "" }; };
  expect(await fetchBase(run, "/r", "origin/main", { proceed: () => false })).toEqual({ ok: false, skipped: true });
  expect(seen.some((a) => a.includes("fetch"))).toBe(false);
  expect(await fetchBase(run, "/r", "origin/main", { proceed: () => true })).toEqual({ ok: true });
});

import { localKey, LOCAL_KEY as LK } from "../../mod/lib/local.js";
test("the Local snapshot is keyed per repo (review I6); no repo keeps the old key", () => {
  expect(localKey("org/api")).toBe("herdr-gh-sync.local/org/api");
  expect(localKey(null)).toBe(LK);
});
