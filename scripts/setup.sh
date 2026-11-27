#!/bin/sh
# One-time setup on this machine: tools, GitHub login, hub config, first import, your admin user,
# the hub itself, `hgs`, and the Herdr pane. Safe to re-run: every step checks first and skips what's done.
#   scripts/setup.sh              everything
#   scripts/setup.sh --no-herdr   skip the Herdr mods and layout (hub and hgs only)
set -eu
. "$(dirname "$0")/common.sh"
cd "$here"

herdr=1
for a in "$@"; do
  case "$a" in
    --no-herdr) herdr=0 ;;
    -h|--help) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $a (try --help)" ;;
  esac
done

# 1. Tools ---------------------------------------------------------------------------------------
say "Tools"
for tool in bun gh; do
  if has "$tool"; then ok "$tool"
  elif has brew; then
    case "$tool" in bun) brew install oven-sh/bun/bun ;; gh) brew install gh ;; esac
    ok "$tool (installed with Homebrew)"
  else die "$tool is missing and Homebrew isn't installed: install $tool, then re-run"
  fi
done
if [ "$herdr" = 1 ] && ! has herdr-app; then
  warn "herdr-app isn't on PATH: the Herdr pane steps will be skipped (install the Herdr app, then re-run)"
  herdr=0
fi

# 2. GitHub login ------------------------------------------------------------------------------
say "GitHub login"
if ! gh auth status >/dev/null 2>&1; then gh auth login; fi
if gh auth status 2>&1 | grep -q "'project'"; then ok "gh is logged in with the project scope"
else
  warn "the hub needs the 'project' scope; gh will open the browser to add it"
  gh auth refresh -s project
fi
login="$(gh api user --jq .login)"
ok "GitHub account: $login"

repo="$(bun -e 'import { SANDBOX } from "./src/sync/scope.ts"; console.log(SANDBOX.repo)')"
gh api "repos/$repo" --silent 2>/dev/null || die "$login can't see $repo. Ask its owner to add you as a collaborator, then re-run"
ok "$login can reach $repo"

# 3. Dependencies ------------------------------------------------------------------------------
say "Dependencies"
bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null
ok "bun install"

# 4. Hub config --------------------------------------------------------------------------------
say "Hub config"
if [ -f "$hub_json" ]; then skip "$hub_json already exists"
else
  mkdir -p "$cfg_dir"
  bun -e 'import { SANDBOX } from "./src/sync/scope.ts";
    const out = { repo: SANDBOX.repo, repoId: SANDBOX.repoId, projectId: SANDBOX.projectId, port: 7417, intervalMs: 300000 };
    require("fs").writeFileSync(process.argv[1], JSON.stringify(out, null, 2) + "\n", { mode: 0o600 });' "$hub_json"
  ok "wrote $hub_json (the sandbox repo and Project, port 7417, a cycle every 5 minutes)"
fi

# 5. First import ------------------------------------------------------------------------------
say "First import"
db="$(json_get "$hub_json" dbPath "$HOME/.local/share/herdr-gh-sync/hub.sqlite")"
imported="$(bun -e 'import { Database } from "bun:sqlite"; const f = process.argv[1];
  try { const db = new Database(f, { readonly: true }); console.log(db.query("SELECT value FROM meta WHERE key = ?").get("hubLogin") ? "yes" : "no"); } catch { console.log("no"); }' "$db")"
if [ "$imported" = yes ]; then skip "the store at $db is already imported"
else
  scripts/run-hub.sh init
  ok "imported the board into $db"
fi

# 6. Your hub user -----------------------------------------------------------------------------
say "Your hub user"
token=""
if [ -f "$client_json" ] && [ -n "$(json_get "$client_json" token)" ]; then
  skip "hgs already has a token in $client_json"
else
  token="$(bun bin/herdr-gh-sync user add "$login" --role admin --json | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).token)')"
  ok "created hub user $login (admin)"
fi

# 7. The hub -----------------------------------------------------------------------------------
"$here/scripts/start.sh"

# 8. hgs ---------------------------------------------------------------------------------------
say "hgs"
if [ -n "$token" ]; then
  bun bin/hgs login "$(hub_url)" "$token" >/dev/null
  ok "hgs is logged in to $(hub_url) as $login (the pane uses the same login)"
fi
if has hgs; then skip "hgs is already on PATH ($(command -v hgs))"
else
  mkdir -p "$HOME/.local/bin"
  ln -sf "$here/bin/hgs" "$HOME/.local/bin/hgs"
  ok "linked ~/.local/bin/hgs"
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) warn "add ~/.local/bin to your PATH to use hgs from any folder" ;; esac
fi

# 9. Herdr pane --------------------------------------------------------------------------------
if [ "$herdr" = 1 ]; then
  say "Herdr pane"
  scripts/link-mod.sh >/dev/null && ok "installed the herdr-gh-sync, hgs-pane and hgs-agents mods"
  layout="$HOME/.config/herdr-app/layouts/main-issues.json"
  if [ ! -f "$layout" ]; then
    if herdr-app do layout.clone '{"name":"main","as":"main-issues"}' >/dev/null 2>&1; then ok "cloned Herdr's main layout as main-issues"
    else warn "couldn't clone the layout (is the Herdr app open?): open Herdr and re-run"; layout=""
    fi
  fi
  if [ -n "$layout" ]; then bun scripts/install-layout.ts | sed 's/^/    /'; fi
fi

say "Done"
echo "    The hub runs at $(hub_url). Start it again later with scripts/start.sh, stop it with scripts/stop.sh."
[ "$herdr" = 1 ] && echo "    Quit and reopen Herdr to load the pane."
echo "    Try: hgs list"
