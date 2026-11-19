#!/usr/bin/env python3
"""Apply sandbox/seed-v2.json to the sandbox: longer bodies, more comments, new labels, and real PRs.

Only ever touches Tiago-0liveira/herdr-gh-sync-sandbox. Resumable: finished steps are recorded in
state-v2.json, so a rerun skips them. Writes are paced (>= PACE s apart). PR branches are pushed with
git from the local clone (no API cost); merged PRs are created and merged one at a time, each branched
from the latest main, so their changes never conflict.

Usage: python3 apply-v2.py [--dry-run]
"""
import json, os, subprocess, sys, time

REPO = "Tiago-0liveira/herdr-gh-sync-sandbox"
CLONE = os.path.expanduser("~/Projects/herdr-gh-sync-sandbox")
PACE = 1.2
HERE = os.path.dirname(os.path.abspath(__file__))
STATE_PATH = os.path.join(HERE, "state-v2.json")
DRY = "--dry-run" in sys.argv

seed = json.load(open(os.path.join(HERE, "seed-v2.json")))
state = json.load(open(STATE_PATH)) if os.path.exists(STATE_PATH) else {}
writes = 0


def save():
    json.dump(state, open(STATE_PATH, "w"), indent=1, sort_keys=True)


def run(cmd, cwd=None, inp=None):
    p = subprocess.run(cmd, cwd=cwd, input=inp, capture_output=True, text=True)
    if p.returncode != 0:
        raise SystemExit(f"{' '.join(cmd[:4])} failed: {p.stderr.strip()}\n{p.stdout[:400]}")
    return p.stdout


def api(method, path, body=None):
    """A paced GitHub write through gh (REST)."""
    global writes
    writes += 1
    if DRY:
        print("DRY", method, path, json.dumps(body)[:100] if body else "")
        return {}
    time.sleep(PACE)
    out = run(["gh", "api", "-X", method, f"repos/{REPO}/{path}", "--input", "-"], inp=json.dumps(body or {}))
    return json.loads(out) if out.strip() else {}


def step(key, fn):
    if key in state:
        return state[key]
    v = fn()
    if not DRY:
        state[key] = v if v is not None else True
        save()
    return v


def git(*args):
    if DRY:
        print("DRY git", *args)
        return ""
    return run(["git", *args], cwd=CLONE)


def main():
    assert run(["gh", "repo", "view", REPO, "--json", "nameWithOwner", "-q", ".nameWithOwner"]).strip() == REPO
    for lb in seed.get("newLabels", []):
        step(f"label:{lb['name']}", lambda: api("POST", "labels", lb).get("name", lb["name"]))

    for num, it in sorted(seed["issues"].items(), key=lambda kv: int(kv[0])):
        if "body" in it:
            step(f"body:{num}", lambda: bool(api("PATCH", f"issues/{num}", {"body": it["body"]})) or True)
        if it.get("addLabels"):
            step(f"labels:{num}", lambda: bool(api("POST", f"issues/{num}/labels", {"labels": it["addLabels"]})) or True)
        for k, text in enumerate(it.get("comments", [])):
            step(f"comment:{num}:{k}", lambda: api("POST", f"issues/{num}/comments", {"body": text}).get("id", 0))

    # PRs: merged ones first, one at a time from the latest main; then the rest.
    order = sorted(seed.get("prs", []), key=lambda p: 0 if p["state"] == "merged" else 1)
    for pr in order:
        key = f"pr:{pr['branch']}"
        if key in state and state[key].get("done"):
            continue
        git("checkout", "main"); git("pull", "--ff-only", "origin", "main")
        git("checkout", "-B", pr["branch"])
        for f in pr.get("files", []):
            if not DRY:
                path = os.path.join(CLONE, f["path"])
                os.makedirs(os.path.dirname(path), exist_ok=True)
                open(path, "w").write(f["content"])
            git("add", f["path"])
        git("commit", "-m", pr["title"] + "\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>")
        git("push", "-f", "origin", pr["branch"])
        made = state.get(key, {}).get("number")
        if not made:
            body = {"title": pr["title"], "head": pr["branch"], "base": "main", "body": pr["body"], "draft": pr["state"] == "draft"}
            try:
                made = api("POST", "pulls", body).get("number")
            except SystemExit as e:
                # GitHub Free refuses draft PRs in private repos: open it with "Draft:" in the title instead.
                if not body["draft"] or "draft" not in str(e).lower():
                    raise
                made = api("POST", "pulls", {**body, "draft": False, "title": "Draft: " + pr["title"]}).get("number")
        if not DRY:
            state[key] = {"number": made}; save()
        for k, text in enumerate(pr.get("reviewComments", [])):
            step(f"prcomment:{pr['branch']}:{k}", lambda: api("POST", f"issues/{made}/comments", {"body": text}).get("id", 0))
        if pr["state"] == "merged":
            api("PUT", f"pulls/{made}/merge", {"merge_method": "squash"})
        elif pr["state"] == "closed":
            api("PATCH", f"pulls/{made}", {"state": "closed"})
        if not DRY:
            state[key]["done"] = True; save()
        print(f"PR #{made} {pr['state']:6} {pr['title']}")
    git("checkout", "main")
    if not DRY:
        git("pull", "--ff-only", "origin", "main")
    print(f"done: {writes} API writes this run{' (dry run, nothing sent)' if DRY else ''}")
    if not DRY:
        print(run(["gh", "api", "graphql", "-f", "query={rateLimit{remaining cost}}"]).strip())


if __name__ == "__main__":
    main()
