#!/bin/sh
# Installs mod/ as Herdr's herdr-gh-sync mod, mod-header/ as hgs-pane (the pane header copy) and
# mod-agents/ as hgs-agents (the Agents sidebar copy), and runs Herdr's load check on each.
#   scripts/link-mod.sh          copy mod/ into Herdr's mods folder (default; rerun after every change)
#   scripts/link-mod.sh --link   symlink instead: loads, but Herdr's hot reload doesn't see edits behind a link
# Each copy carries a .hgs-copy marker, so this script only ever replaces its own copy or link.
set -eu
here="$(cd "$(dirname "$0")/.." && pwd)"
mods="$HOME/.config/herdr-app/mods"

install() { # install <repo folder> <mod name>
  src="$here/$1"; dest="$mods/$2"
  if [ -e "$dest" ] && [ ! -L "$dest" ] && [ ! -f "$dest/.hgs-copy" ]; then
    echo "link-mod: $dest exists and isn't this script's copy or link; refusing to replace it" >&2
    exit 1
  fi
  if [ "$mode" = "--link" ]; then
    if [ -d "$dest" ] && [ ! -L "$dest" ]; then rm -rf "$dest"; fi
    ln -sfn "$src" "$dest"
    echo "linked $dest -> $src"
  else
    if [ -L "$dest" ]; then rm "$dest"; fi
    mkdir -p "$dest"
    rsync -a --delete --exclude gpui-kit.d.ts --exclude jsconfig.json --exclude .gitignore --exclude .hgs-copy "$src/" "$dest/"
    echo "copied from $src" > "$dest/.hgs-copy"
    echo "copied $src -> $dest"
  fi
  herdr-app check "$dest"
}

mode="${1:-}"
install mod herdr-gh-sync
install mod-header hgs-pane
install mod-agents hgs-agents
