#!/bin/sh
# Links mod/ into Herdr's mods folder and runs Herdr's load check.
set -eu
here="$(cd "$(dirname "$0")/.." && pwd)"
dest="$HOME/.config/herdr-app/mods/herdr-gh-sync"
if [ -e "$dest" ] && [ ! -L "$dest" ]; then
  echo "link-mod: $dest exists and is not a link; refusing to replace it" >&2
  exit 1
fi
ln -sfn "$here/mod" "$dest"
echo "linked $dest -> $here/mod"
herdr-app check "$dest"
