#!/bin/sh
# Run the hub with the author's gh login as its GitHub token (testing only; a bot account later).
# The token goes through the environment, never argv or a file. Usage: scripts/run-hub.sh serve --repo owner/name (also init, sync run, user add …, each with --repo)
set -e
cd "$(dirname "$0")/.."
GH_TOKEN="$(gh auth token)"
export GH_TOKEN
exec bun bin/herdr-gh-sync "$@"
