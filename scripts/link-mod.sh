#!/bin/sh
# Installs mod/ as Herdr's herdr-gh-sync mod and runs Herdr's load check.
#   scripts/link-mod.sh          copy mod/ into Herdr's mods folder (default; rerun after every change)
#   scripts/link-mod.sh --link   symlink instead: loads, but Herdr's hot reload doesn't see edits behind a link
# The copy carries a .hgs-copy marker, so this script only ever replaces its own copy or link.
set -eu
here="$(cd "$(dirname "$0")/.." && pwd)"
dest="$HOME/.config/herdr-app/mods/herdr-gh-sync"
if [ -e "$dest" ] && [ ! -L "$dest" ] && [ ! -f "$dest/.hgs-copy" ]; then
  echo "link-mod: $dest exists and isn't this script's copy or link; refusing to replace it" >&2
  exit 1
fi
if [ "${1:-}" = "--link" ]; then
  [ -d "$dest" ] && [ ! -L "$dest" ] && rm -rf "$dest"
  ln -sfn "$here/mod" "$dest"
  echo "linked $dest -> $here/mod"
else
  [ -L "$dest" ] && rm "$dest"
  mkdir -p "$dest"
  rsync -a --delete --exclude gpui-kit.d.ts --exclude jsconfig.json --exclude .hgs-copy "$here/mod/" "$dest/"
  echo "copied from $here/mod" > "$dest/.hgs-copy"
  echo "copied $here/mod -> $dest"
fi
herdr-app check "$dest"
