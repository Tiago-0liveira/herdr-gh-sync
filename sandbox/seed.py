#!/usr/bin/env python3
"""Seed the herdr-gh-sync test sandbox: a private repo + user Project + ~32 synthetic issues.

Resumable and idempotent: every finished step is recorded in state.json next to this file,
so a rerun skips what is done. Writes are paced (>= PACE seconds apart) to stay far below
GitHub's content-creation limits. Mentions name only the owner's own login.

Usage: python3 seed.py [--dry-run]
"""
import json, os, subprocess, sys, time

OWNER = "Tiago-0liveira"
REPO = "herdr-gh-sync-sandbox"
PROJECT_TITLE = "herdr-gh-sync sandbox"
PACE = 1.2
HERE = os.path.dirname(os.path.abspath(__file__))
STATE_PATH = os.path.join(HERE, "state.json")
DRY = "--dry-run" in sys.argv
ME = "@" + OWNER

state = json.load(open(STATE_PATH)) if os.path.exists(STATE_PATH) else {}
writes = 0


def save():
    json.dump(state, open(STATE_PATH, "w"), indent=1, sort_keys=True)


def gh(args, body=None):
    p = subprocess.run(["gh"] + args, input=json.dumps(body) if body is not None else None,
                       capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit(f"gh {' '.join(args[:3])} failed: {p.stderr.strip()}\n{p.stdout[:500]}")
    return json.loads(p.stdout) if p.stdout.strip() else None


def write(args, body=None):
    """A GitHub write: paced, counted, skipped in dry runs."""
    global writes
    writes += 1
    if DRY:
        print("DRY", " ".join(args[:4]), (json.dumps(body)[:120] if body else ""))
        return None
    time.sleep(PACE)
    return gh(args, body)


def gql(query, write_op=True, **variables):
    body = {"query": query, "variables": variables}
    r = write(["api", "graphql", "--input", "-"], body) if write_op else gh(["api", "graphql", "--input", "-"], body)
    if r is None:
        return None
    if r.get("errors"):
        raise SystemExit(f"GraphQL error: {r['errors']}")
    return r["data"]


def step(key, fn):
    if key in state:
        return state[key]
    v = fn()
    if not DRY:
        state[key] = v
        save()
    return v


# ---------------------------------------------------------------- data
LABELS = [
    ("epic", "5319e7", "A large body of work split into stories"),
    ("story", "1d76db", "A user-facing slice of an epic"),
    ("chore", "c5def5", "Maintenance with no user-facing change"),
    ("area:core", "0e8a16", "The textkit library"),
    ("area:cli", "fbca04", "The textkit command line"),
    ("perf", "d93f0b", "Performance"),
]  # bug, enhancement, documentation, question, duplicate, wontfix ship with every repo
MILESTONES = [("v0.1", "First usable release", "2026-12-06T23:59:59Z"),
              ("v0.2", "CLI polish", "2026-12-20T23:59:59Z")]

# key, title, labels, milestone, assignee?, status, priority, size, estimate, iteration, start, target, body
ISSUES = [
    ("epic", "Epic: textkit v0.1 — a tiny text utilities library", ["epic"], "v0.1", True, "In progress", "P0", "XL", 21, "Sprint 1", "2026-11-09", "2026-12-06",
     "Ship a small, dependency-free text toolkit: a library (`src/`) and a CLI (`textkit`).\n\n## Stories\n- string helpers\n- CLI wrapper\n- docs and examples\n- testing\n\nOwner: " + ME),
    ("s-helpers", "Story: string helpers", ["story", "area:core"], "v0.1", True, "In progress", "P0", "L", 8, "Sprint 1", "2026-11-09", "2026-11-22",
     "As a developer I can import `slugify`, `truncate`, `titleCase` and `wordCount` from textkit.\n\n- [ ] slugify\n- [ ] truncate\n- [ ] titleCase\n- [ ] wordCount"),
    ("s-cli", "Story: CLI wrapper", ["story", "area:cli"], "v0.1", False, "Ready", "P1", "L", 8, "Sprint 2", "2026-11-23", "2026-12-06",
     "As a shell user I can run `textkit slug \"Hello World\"` and `textkit count file.txt`."),
    ("s-docs", "Story: docs and examples", ["story", "documentation"], "v0.1", False, "Backlog", "P2", "M", 3, "Sprint 2", None, None,
     "README usage, a CONTRIBUTING guide and runnable examples."),
    ("s-test", "Story: testing", ["story", "chore"], "v0.1", True, "Ready", "P1", "M", 5, "Sprint 1", None, None,
     "Every helper has unit tests that run with `bun test`. No CI for now (Actions are out of scope for the sandbox)."),
    ("slugify", "Add slugify(text)", ["enhancement", "area:core"], "v0.1", True, "In review", "P0", "S", 2, "Sprint 1", "2026-11-12", "2026-11-19",
     "`slugify(\"Hello, World!\")` → `hello-world`.\n\n```ts\nexport function slugify(text: string): string\n```\n\nSee #22 for the non-ASCII case."),
    ("truncate", "Add truncate(text, max) with ellipsis", ["enhancement", "area:core"], "v0.1", True, "In progress", "P1", "S", 2, "Sprint 1", "2026-11-16", None,
     "Cut at `max` characters and append `…`. Never cut inside a word when a space is within 10 characters."),
    ("titlecase", "Add titleCase(text)", ["enhancement", "area:core"], "v0.1", False, "Ready", "P2", "XS", 1, "Sprint 2", None, None,
     "Capitalise each word. Open question in #28 about small words."),
    ("wordcount", "Add wordCount(text)", ["enhancement", "area:core"], "v0.1", False, "Done", "P1", "XS", 1, "Sprint 1", "2026-11-10", "2026-11-12",
     "Count words separated by any whitespace.\r\n\r\nThis body was written on Windows (CRLF line endings) on purpose:\r\nthe hub must normalise CRLF to LF before diffing.\r\n"),
    ("cli-args", "CLI: parse arguments", ["enhancement", "area:cli"], "v0.1", True, "Ready", "P1", "S", 2, "Sprint 2", None, None,
     "Parse `textkit <command> [args] [--json]` with no dependencies. Unknown commands print usage and exit 2."),
    ("cli-slug", "CLI: `textkit slug` command", ["enhancement", "area:cli"], "v0.1", False, "Backlog", "P2", "XS", 1, "Sprint 2", None, None,
     "Prints `slugify(arg)`. Needs #10 first."),
    ("cli-count", "CLI: `textkit count` command", ["enhancement", "area:cli"], "v0.1", False, "Backlog", "P2", "XS", 1, "Sprint 2", None, None,
     "Prints the word count of a file or of stdin."),
    ("cli-stdin", "CLI: read from stdin when no file is given", ["enhancement", "area:cli"], "v0.2", False, "Backlog", "P2", "S", 2, None, None, None,
     "`echo hi | textkit count` should print `1`."),
    ("readme", "Docs: README usage section", ["documentation"], "v0.1", False, "Backlog", "P2", "XS", 1, None, None, None,
     "Show install, library usage and CLI usage."),
    ("contrib", "Docs: CONTRIBUTING.md", ["documentation"], "v0.2", False, "Backlog", None, "XS", None, None, None, None,
     "How to run tests, code style, how to open an issue."),
    ("examples", "Docs: examples/ folder", ["documentation"], "v0.2", False, "Backlog", None, "S", None, None, None, None,
     "One runnable example per helper."),
    ("t-slugify", "Tests: slugify edge cases", ["chore", "area:core"], "v0.1", True, "In progress", "P1", "XS", 1, "Sprint 1", "2026-11-18", None,
     "Empty string, only punctuation, repeated dashes, leading/trailing spaces, non-ASCII (#22)."),
    ("t-runner", "Tests: set up bun test", ["chore"], "v0.1", False, "Done", "P1", "XS", 1, "Sprint 1", "2026-11-09", "2026-11-10",
     "Add a `test` script and one passing sample test."),
    ("t-coverage", "Tests: coverage report", ["chore"], "v0.2", False, "Backlog", None, "XS", None, None, None, None,
     "Print coverage with `bun test --coverage`."),
    ("bug-crlf", "wordCount counts a CRLF line break as an extra word", ["bug", "area:core"], "v0.1", True, "Ready", "P0", "XS", 1, "Sprint 1", None, None,
     "Steps:\n1. `wordCount(\"a\\r\\nb\")`\n2. Expected `2`, got `3`.\n\nFollow-up to #9."),
    ("bug-emoji", "truncate splits emoji surrogate pairs", ["bug", "area:core"], "v0.1", False, "Backlog", "P1", "S", 2, None, None, None,
     "`truncate(\"👋👋👋\", 2)` returns a broken character. Count code points, not UTF-16 units."),
    ("bug-ascii", "slugify drops non-ASCII letters (é should become e)", ["bug", "area:core"], "v0.1", False, "Ready", "P1", "S", 2, "Sprint 2", None, None,
     "`slugify(\"Café déjà vu\")` gives `caf-dj-vu`; expected `cafe-deja-vu`. Normalise with NFKD and strip marks."),
    ("chore-editorconfig", "Add .editorconfig", ["chore"], None, False, "Backlog", None, "XS", None, None, None, None,
     "2 spaces, LF, final newline."),
    ("chore-license", "Pick a license", ["chore"], "v0.1", True, "Done", "P2", "XS", None, None, None, None,
     "MIT, like the rest of the toolbox."),
    ("feat-reverse", "Add reverse(text) helper", ["enhancement", "wontfix"], None, False, "Done", None, "XS", None, None, None, None,
     "Reverse a string by grapheme."),
    ("dup-ascii", "Accented letters vanish from slugs", ["bug", "duplicate"], None, False, "Done", None, None, None, None, None, None,
     "`slugify(\"Ångström\")` → `ngstrm`."),
    ("cli-json", "CLI: `--json` output for every command", ["enhancement", "area:cli"], "v0.2", False, "Backlog", "P2", "S", 2, None, None, None,
     "Print `{\"result\": …}` so scripts can parse it."),
    ("q-titlecase", "Should titleCase keep small words lowercase?", ["question"], "v0.1", False, "Backlog", None, None, None, None, None, None,
     "\"The Lord of the Rings\" vs \"The Lord Of The Rings\". Which one should `titleCase` produce? " + ME + " to decide."),
    ("perf-wordcount", "wordCount is slow on 10 MB input", ["perf", "area:core"], "v0.2", False, "Backlog", "P2", "M", 3, None, None, None,
     "Takes ~800 ms on a 10 MB file. A single pass without `split` should be enough."),
    ("cli-color", "CLI: colour output when stdout is a TTY", ["enhancement", "area:cli"], "v0.2", False, "Backlog", None, "S", 2, None, None, None,
     "Respect `NO_COLOR`."),
    ("changelog", "Docs: CHANGELOG.md", ["documentation"], "v0.1", False, "Backlog", None, "XS", None, None, None, None,
     "Keep a Changelog format."),
    ("release", "Release v0.1 checklist", ["chore"], "v0.1", True, "Backlog", "P1", "S", 1, "Sprint 2", None, "2026-12-06",
     "- [ ] all v0.1 issues closed\n- [ ] README done\n- [ ] tag `v0.1.0`"),
]
SUBS = {"epic": ["s-helpers", "s-cli", "s-docs", "s-test"],
        "s-helpers": ["slugify", "truncate", "titlecase", "wordcount"],
        "s-cli": ["cli-args", "cli-slug", "cli-count", "cli-stdin"],
        "s-docs": ["readme", "contrib", "examples"],
        "s-test": ["t-slugify", "t-runner", "t-coverage"]}
BLOCKED_BY = [("cli-slug", "cli-args"), ("cli-count", "cli-args"), ("cli-stdin", "cli-args"),
              ("cli-color", "cli-args"), ("release", "s-helpers"), ("release", "readme")]
RELATES = [("bug-emoji", "truncate"), ("bug-ascii", "slugify"), ("perf-wordcount", "wordcount")]
CLOSE = [("wordcount", "COMPLETED", None), ("t-runner", "COMPLETED", None), ("chore-license", "COMPLETED", None),
         ("feat-reverse", "NOT_PLANNED", None), ("dup-ascii", "DUPLICATE", "bug-ascii")]
COMMENTS = [
    ("epic", "Kick-off: first sprint covers the helpers and the test runner."),
    ("epic", ME + " CLI work moves to sprint 2 so the helpers land first."),
    ("slugify", "PR is up, waiting for review. Non-ASCII handled separately in #22."),
    ("slugify", "Looks good to me; one nit about trailing dashes."),
    ("truncate", "Edge case: what if `max` is smaller than the ellipsis?"),
    ("truncate", "Then return just `…`. Added to the tests."),
    ("q-titlecase", "I'd follow Chicago style: keep a, an, the, of, in lowercase unless first."),
    ("q-titlecase", ME + " fine by me, but make it an option."),
    ("q-titlecase", "Option it is: `titleCase(text, { smallWords: true })`."),
    ("bug-crlf", "Reproduced on macOS with a file saved from Windows."),
    ("dup-ascii", "Duplicate of #22."),
    ("feat-reverse", "Not planned: no one asked for it and grapheme splitting needs a dependency."),
    ("perf-wordcount", "Benchmark script: `bun run bench/wordcount.ts`."),
    ("release", ME + " ping me when the README is done."),
]
STATUS_OPTIONS = [("Backlog", "GREEN", "This item hasn't been started"), ("Ready", "BLUE", "This is ready to be picked up"),
                  ("In progress", "YELLOW", "This is actively being worked on"), ("In review", "PURPLE", "This item is in review"),
                  ("Done", "ORANGE", "This has been completed")]
PRIORITY_OPTIONS = [("P0", "RED", "Drop everything"), ("P1", "ORANGE", "Next up"), ("P2", "GRAY", "When there is time")]
SIZE_OPTIONS = [("XS", "GREEN", ""), ("S", "BLUE", ""), ("M", "YELLOW", ""), ("L", "ORANGE", ""), ("XL", "RED", "")]
ITERATIONS = [("Sprint 1", "2026-11-09"), ("Sprint 2", "2026-11-23"), ("Sprint 3", "2026-12-07")]


def opts(lst):
    return [{"name": n, "color": c, "description": d} for n, c, d in lst]


# ---------------------------------------------------------------- run
def main():
    # Repo (private) — created once, pushed with code separately via git.
    def mk_repo():
        r = write(["api", "-X", "POST", "user/repos", "--input", "-"],
                  {"name": REPO, "private": True, "auto_init": True, "has_wiki": False,
                   "description": "Private sandbox for herdr-gh-sync tests. Synthetic data only."})
        return {"id": r["node_id"], "full": r["full_name"]} if r else {}
    repo = step("repo", mk_repo)
    if not DRY:
        assert repo["full"] == f"{OWNER}/{REPO}", repo
    full = f"{OWNER}/{REPO}"

    for name, color, desc in LABELS:
        step(f"label:{name}", lambda: (write(["api", "-X", "POST", f"repos/{full}/labels", "--input", "-"],
                                             {"name": name, "color": color, "description": desc}) or {}).get("name", name))
    ms = {}
    for title, desc, due in MILESTONES:
        ms[title] = step(f"milestone:{title}", lambda: (write(["api", "-X", "POST", f"repos/{full}/milestones", "--input", "-"],
                                                              {"title": title, "description": desc, "due_on": due}) or {}).get("number"))

    # Existing issues by title, so a crash between create and save never duplicates.
    existing = {} if DRY else {i["title"]: i for i in gh(["api", f"repos/{full}/issues?state=all&per_page=100"]) if "pull_request" not in i}
    nums, nids = {}, {}
    for (key, title, labels, milestone, assign, *_rest, body) in ISSUES:
        def mk_issue():
            if title in existing:
                i = existing[title]
            else:
                b = {"title": title, "body": body, "labels": labels}
                if milestone:
                    b["milestone"] = ms[milestone]
                if assign:
                    b["assignees"] = [OWNER]
                i = write(["api", "-X", "POST", f"repos/{full}/issues", "--input", "-"], b)
            return {"number": i["number"], "node": i["node_id"], "id": i["id"]} if i else {"number": 0, "node": key}
        v = step(f"issue:{key}", mk_issue)
        nums[key], nids[key] = v["number"], v["node"]
        print(f"#{v['number']:>3} {title}")

    for parent, kids in SUBS.items():
        for kid in kids:
            step(f"sub:{parent}>{kid}", lambda: bool(gql(
                "mutation($i:ID!,$s:ID!){addSubIssue(input:{issueId:$i,subIssueId:$s}){issue{number}}}", i=nids[parent], s=nids[kid])) or True)
    for issue, blocker in BLOCKED_BY:
        step(f"blocked:{issue}<{blocker}", lambda: bool(gql(
            "mutation($i:ID!,$b:ID!){addBlockedBy(input:{issueId:$i,blockingIssueId:$b}){issue{number}}}", i=nids[issue], b=nids[blocker])) or True)
    for a, b in RELATES:
        step(f"relates:{a}~{b}", lambda: bool(gql(
            "mutation($i:ID!,$r:ID!){addRelatesTo(input:{issueId:$i,relatedIssueId:$r}){clientMutationId}}", i=nids[a], r=nids[b])) or True)
    for n, (key, text) in enumerate(COMMENTS):
        step(f"comment:{n}", lambda: (write(["api", "-X", "POST", f"repos/{full}/issues/{nums[key]}/comments", "--input", "-"],
                                            {"body": text}) or {}).get("id", 0))

    # Project (user-owned, private by default), linked to the repo.
    def mk_project():
        me = gh(["api", "graphql", "-f", "query={viewer{id}}"])["data"]["viewer"]["id"]
        d = gql("mutation($o:ID!,$t:String!,$r:ID!){createProjectV2(input:{ownerId:$o,title:$t,repositoryId:$r}){projectV2{id number url}}}",
                o=me, t=PROJECT_TITLE, r=repo.get("id", "R"))
        return d["createProjectV2"]["projectV2"] if d else {"id": "P", "number": 0, "url": ""}
    proj = step("project", mk_project)
    print("project", proj.get("url"))

    def status_field():
        d = gh(["api", "graphql", "-f", "query=query($p:ID!){node(id:$p){... on ProjectV2{field(name:\"Status\"){... on ProjectV2SingleSelectField{id}}}}}",
                "-f", f"p={proj['id']}"]) if not DRY else None
        fid = d["data"]["node"]["field"]["id"] if d else "F"
        gql("mutation($f:ID!,$o:[ProjectV2SingleSelectFieldOptionInput!]){updateProjectV2Field(input:{fieldId:$f,singleSelectOptions:$o}){projectV2Field{... on ProjectV2SingleSelectField{id}}}}",
            f=fid, o=opts(STATUS_OPTIONS))
        return fid
    step("field:Status", status_field)

    def mk_field(name, data_type, **extra):
        def run():
            d = gql("mutation($p:ID!,$n:String!,$t:ProjectV2CustomFieldType!,$o:[ProjectV2SingleSelectFieldOptionInput!],$i:ProjectV2IterationFieldConfigurationInput){createProjectV2Field(input:{projectId:$p,name:$n,dataType:$t,singleSelectOptions:$o,iterationConfiguration:$i}){projectV2Field{... on ProjectV2FieldCommon{id}}}}",
                    p=proj["id"], n=name, t=data_type, o=extra.get("o"), i=extra.get("i"))
            return d["createProjectV2Field"]["projectV2Field"]["id"] if d else name
        return step(f"field:{name}", run)
    mk_field("Priority", "SINGLE_SELECT", o=opts(PRIORITY_OPTIONS))
    mk_field("Size", "SINGLE_SELECT", o=opts(SIZE_OPTIONS))
    mk_field("Estimate", "NUMBER")
    mk_field("Iteration", "ITERATION", i={"startDate": ITERATIONS[0][1], "duration": 14,
                                          "iterations": [{"title": t, "startDate": s, "duration": 14} for t, s in ITERATIONS]})
    mk_field("Start date", "DATE")
    mk_field("Target date", "DATE")
    # Worker and Created by are left for the hub's own `init` to create (spec: init creates only those two).

    # Field option ids (one read).
    fields = {}
    if not DRY:
        d = gh(["api", "graphql", "-f", "query=query($p:ID!){node(id:$p){... on ProjectV2{fields(first:40){nodes{... on ProjectV2FieldCommon{id name} ... on ProjectV2SingleSelectField{options{id name}} ... on ProjectV2IterationField{configuration{iterations{id title}}}}}}}}",
                "-f", f"p={proj['id']}"])
        for f in d["data"]["node"]["fields"]["nodes"]:
            fields[f["name"]] = {"id": f["id"], "opts": {o["name"]: o["id"] for o in f.get("options", [])},
                                 "its": {i["title"]: i["id"] for i in (f.get("configuration") or {}).get("iterations", [])}}

    for (key, title, labels, milestone, assign, status, prio, size, est, it, start, target, body) in ISSUES:
        item = step(f"item:{key}", lambda: ((gql("mutation($p:ID!,$c:ID!){addProjectV2ItemById(input:{projectId:$p,contentId:$c}){item{id}}}",
                                                p=proj["id"], c=nids[key]) or {}).get("addProjectV2ItemById", {}).get("item", {}).get("id", "I")))

        def set_fields():
            vals = []
            if status: vals.append(("Status", {"singleSelectOptionId": fields.get("Status", {}).get("opts", {}).get(status, status)}))
            if prio: vals.append(("Priority", {"singleSelectOptionId": fields.get("Priority", {}).get("opts", {}).get(prio, prio)}))
            if size: vals.append(("Size", {"singleSelectOptionId": fields.get("Size", {}).get("opts", {}).get(size, size)}))
            if est is not None: vals.append(("Estimate", {"number": est}))
            if it: vals.append(("Iteration", {"iterationId": fields.get("Iteration", {}).get("its", {}).get(it, it)}))
            if start: vals.append(("Start date", {"date": start}))
            if target: vals.append(("Target date", {"date": target}))
            if not vals:
                return True
            parts, varsdef, v = [], ["$p:ID!", "$i:ID!"], {"p": proj["id"], "i": item}
            for n, (fname, value) in enumerate(vals):
                varsdef += [f"$f{n}:ID!", f"$v{n}:ProjectV2FieldValue!"]
                v[f"f{n}"], v[f"v{n}"] = fields.get(fname, {}).get("id", fname), value
                parts.append(f"a{n}:updateProjectV2ItemFieldValue(input:{{projectId:$p,itemId:$i,fieldId:$f{n},value:$v{n}}}){{clientMutationId}}")
            gql(f"mutation({','.join(varsdef)}){{{' '.join(parts)}}}", **v)
            return True
        step(f"fields:{key}", set_fields)

    for key, reason, dup in CLOSE:
        step(f"close:{key}", lambda: bool(gql(
            "mutation($i:ID!,$r:IssueClosedStateReason,$d:ID){closeIssue(input:{issueId:$i,stateReason:$r,duplicateIssueId:$d}){issue{number}}}",
            i=nids[key], r=reason, d=nids[dup] if dup else None)) or True)

    print(f"done: {writes} write requests this run{' (dry run, nothing sent)' if DRY else ''}")
    if not DRY:
        print(gh(["api", "graphql", "-f", "query={rateLimit{remaining cost}}"])["data"])


if __name__ == "__main__":
    main()
