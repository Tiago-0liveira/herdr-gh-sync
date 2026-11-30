#!/bin/sh
# Stops hubs, whether they run in a Herdr terminal or with nohup. `hgs hub stop` does the work; stores are kept.
#   scripts/stop.sh              every repo that is on
#   scripts/stop.sh owner/name   that repo's hub
set -eu
. "$(dirname "$0")/common.sh"

repos=""
for a in "$@"; do
  case "$a" in
    -h|--help) sed -n '2,4p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    */*) repos="$repos $a" ;;
    *) die "unknown option $a (try --help)" ;;
  esac
done
[ -n "$repos" ] || repos="$(on_repos)"
[ -n "$repos" ] || { skip "no repo is on"; exit 0; }

failed=0
for r in $repos; do
  if out="$(hgs hub stop "$r")"; then ok "$out"; else failed=1; fi
done
exit "$failed"
