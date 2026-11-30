#!/bin/sh
# Run the hub with the author's gh login as its GitHub token (testing only; a bot account later).
# The token goes through the environment, never argv or a file. Usage: scripts/run-hub.sh serve --repo owner/name (also init, sync run, user add …, each with --repo)
set -e
cd "$(dirname "$0")/.."
# No token (gh logged out) still starts the hub: it shows the not_logged_in error state instead of exiting.
GH_TOKEN="$(gh auth token 2>/dev/null)" || GH_TOKEN=""
export GH_TOKEN
exec bun bin/herdr-gh-sync "$@"
