#!/bin/sh
# One-time setup on this machine: tools, GitHub login (with the project scope), dependencies, `hgs` on your PATH,
# the registry (migrated from an older hub.json), the Herdr mods and layout. Safe to re-run: every step checks first.
# Repos are turned on from the Herdr pane (or `hgs repo on owner/name`); each gets its own hub, started on use.
#   scripts/setup.sh              everything
#   scripts/setup.sh --no-herdr   skip the Herdr mods and layout (hgs only)
set -eu
. "$(dirname "$0")/common.sh"
cd "$here"

herdr=1
for a in "$@"; do
  case "$a" in
    --no-herdr) herdr=0 ;;
    -h|--help) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $a (try --help)" ;;
  esac
done

# 1. Tools ---------------------------------------------------------------------------------------
say "Tools"
for tool in bun gh git; do
  if has "$tool"; then ok "$tool"
  elif has brew; then
    case "$tool" in bun) brew install oven-sh/bun/bun ;; *) brew install "$tool" ;; esac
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
  warn "hubs read GitHub Projects, which needs the 'project' scope; gh will open the browser to add it"
  gh auth refresh -s project
fi
ok "GitHub account: $(gh api user --jq .login)"

# 3. Where hgs lives ---------------------------------------------------------------------------
# hgs on your PATH always runs the main checkout, never a worktree (worktrees come and go).
# common.sh set $main (and warned when this is a worktree).
[ -x "$main/bin/hgs" ] || die "$main/bin/hgs is missing: is $main a checkout of herdr-gh-sync?"
[ -f "$main/src/shared/registry.ts" ] || die "the main checkout $main doesn't have per-repo hubs yet: merge or pull this branch there first, then re-run"

# 4. Dependencies ------------------------------------------------------------------------------
say "Dependencies"
for d in $(printf '%s\n%s\n' "$main" "$here" | sort -u); do
  (cd "$d" && { bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null; })
  ok "bun install in $d"
done

# 5. hgs on PATH -------------------------------------------------------------------------------
say "hgs"
link="$HOME/.local/bin/hgs"
mkdir -p "$HOME/.local/bin"
if [ -e "$link" ] && [ ! -L "$link" ]; then
  warn "$link exists and isn't a link; leaving it (remove it and re-run to link $main/bin/hgs)"
elif [ "$(readlink "$link" 2>/dev/null || true)" = "$main/bin/hgs" ]; then
  skip "$link already points at $main/bin/hgs"
else
  ln -sfn "$main/bin/hgs" "$link"
  ok "linked $link -> $main/bin/hgs"
fi
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) warn "add ~/.local/bin to your PATH to use hgs from any folder" ;; esac
found="$(command -v hgs 2>/dev/null || true)"
case "$found" in /*) ;; *) found="" ;; esac # an alias or function prints its name, not a path
if [ -n "$found" ] && [ "$found" != "$link" ]; then warn "another hgs comes first on your PATH: $found"; fi

# 6. Registry ----------------------------------------------------------------------------------
# hgs migrates an older hub.json (and config.json's token) into hubs.json the first time it reads the registry.
say "Registry"
hubs="$(bun "$main/bin/hgs" hubs --json)" || die "hgs couldn't read the registry"
n="$(printf '%s' "$hubs" | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).length)')"
if [ "$n" = 0 ]; then ok "no repos yet: turn repos on from the Herdr pane, or run hgs repo on owner/name"
else ok "$n repo(s) in the registry:"; bun "$main/bin/hgs" hubs | sed 's/^/      /'
fi
# A hub left running from before this version (herdr keeps terminals across restarts) answers /sync without a
# state: replace it so the new code, sleep and the GitHub usage reading apply.
old="$(printf '%s' "$hubs" | bun -e 'for (const h of JSON.parse(await Bun.stdin.text())) if (h.answer === "on" && h.running && !h.state) console.log(h.repo)')"
for r in $old; do
  if out="$(bun "$main/bin/hgs" hub restart "$r" 2>&1)"; then ok "replaced an older hub: $out"; else warn "couldn't replace the older hub for $r: $out"; fi
done

# 7. Herdr pane --------------------------------------------------------------------------------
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
echo "    Open a repo in a Herdr Space and turn it on in the pane; its hub starts when you use it."
echo "    Without the pane: hgs repo on owner/name, then hgs list in a checkout of it."
echo "    scripts/start.sh and scripts/stop.sh start or stop every hub that is on; scripts/start.sh --restart after pulling new code."
[ "$herdr" = 1 ] && echo "    Quit and reopen Herdr to load the pane."
exit 0
