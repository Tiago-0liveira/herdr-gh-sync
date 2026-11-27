#!/bin/sh
# Stops the hub, whether start.sh ran it in a Herdr terminal or with nohup.
set -eu
. "$(dirname "$0")/common.sh"

stopped=""
for t in $(hub_terminals); do
  hc kill "$t" >/dev/null && stopped="$stopped $t"
done
if [ -f "$state_dir/hub.pid" ]; then
  pid="$(cat "$state_dir/hub.pid")"
  if kill "$pid" 2>/dev/null; then stopped="$stopped pid $pid"; fi
  rm -f "$state_dir/hub.pid"
fi

if [ -n "$stopped" ]; then
  n=10; while [ "$n" -gt 0 ] && hub_up; do sleep 1; n=$((n - 1)); done
  ok "stopped the hub:$stopped"
elif hub_up; then
  warn "something answers on $(hub_url), but it wasn't started by start.sh; stop it by hand"
  exit 1
else
  skip "the hub isn't running"
fi
