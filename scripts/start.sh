#!/bin/sh
# Starts the hub in the background and waits until it answers.
#   scripts/start.sh             start it (does nothing if it's already running)
#   scripts/start.sh --restart   stop it first, then start it again (use after pulling new code)
# Inside Herdr it runs in a detached terminal labelled app=herdr-gh-sync-hub (see it with `hc ls`).
# Without Herdr it runs with nohup and logs to ~/.local/state/herdr-gh-sync/hub.log.
set -eu
. "$(dirname "$0")/common.sh"

[ -f "$hub_json" ] || die "no $hub_json yet: run scripts/setup.sh first"

if [ "${1:-}" = "--restart" ]; then "$here/scripts/stop.sh"; fi

if hub_up; then
  ok "the hub is already running at $(hub_url) (scripts/start.sh --restart to restart it)"
  exit 0
fi

say "Starting the hub"
mkdir -p "$state_dir"
if has hc && hc ls --json >/dev/null 2>&1; then
  hc run --bg --no-parent --cwd "$here" --label "$label" -- scripts/run-hub.sh serve >/dev/null
  where="Herdr terminal $(hub_terminals) (hc read $(hub_terminals) to see its log)"
else
  nohup "$here/scripts/run-hub.sh" serve >>"$state_dir/hub.log" 2>&1 &
  echo $! >"$state_dir/hub.pid"
  where="pid $(cat "$state_dir/hub.pid"), log $state_dir/hub.log"
fi

if wait_for_hub 30; then
  ok "the hub is up at $(hub_url) · $where"
else
  die "the hub didn't answer within 30 s · $where"
fi

if [ -f "$client_json" ] && [ -n "$(json_get "$client_json" token)" ]; then
  bun "$here/bin/hgs" sync status || true
fi
