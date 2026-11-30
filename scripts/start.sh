#!/bin/sh
# Starts hubs in the background (one per repo) and waits until each answers. `hgs hub start` does the work.
#   scripts/start.sh                       every repo that is on (does nothing for hubs already running)
#   scripts/start.sh owner/name            that repo's hub
#   scripts/start.sh --restart [owner/name] stop first, then start again (use after pulling new code)
# Inside Herdr each hub runs in a detached terminal labelled app=herdr-gh-sync-hub and repo=owner/name (see `hc ls`).
# Without Herdr it runs with nohup and logs to ~/.local/state/herdr-gh-sync/<owner>__<name>.log.
set -eu
. "$(dirname "$0")/common.sh"

restart=0; repos=""
for a in "$@"; do
  case "$a" in
    --restart) restart=1 ;;
    -h|--help) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    */*) repos="$repos $a" ;;
    *) die "unknown option $a (try --help)" ;;
  esac
done
[ -n "$repos" ] || repos="$(on_repos)"
[ -n "$repos" ] || { skip "no repo is on yet: turn one on in the pane, or run hgs repo on owner/name"; exit 0; }

failed=0
for r in $repos; do
  # restart: stop (also a pre-v4 hub started without --repo), then start: new code and a fresh gh token.
  if [ "$restart" = 1 ]; then cmd=restart; else cmd=start; fi
  if out="$(hgs hub "$cmd" "$r" 2>&1)"; then ok "$out"; else warn "$out"; failed=1; fi
done
exit "$failed"
