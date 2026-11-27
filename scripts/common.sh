# Shared helpers for setup.sh, start.sh and stop.sh. Sourced, not run.
here="$(cd "$(dirname "$0")/.." && pwd)"
cfg_dir="${XDG_CONFIG_HOME:-$HOME/.config}/herdr-gh-sync"
hub_json="$cfg_dir/hub.json"
client_json="${HGS_CONFIG:-$cfg_dir/config.json}"
state_dir="$HOME/.local/state/herdr-gh-sync"
label="app=herdr-gh-sync-hub"

say()  { printf '\033[1m==>\033[0m %s\n' "$*"; }
ok()   { printf '    \033[32mok\033[0m %s\n' "$*"; }
skip() { printf '    \033[2mskip\033[0m %s\n' "$*"; }
warn() { printf '    \033[33m!\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
has()  { command -v "$1" >/dev/null 2>&1; }

# json_get <file> <key> [default]: one top-level value from a JSON file, or the default.
json_get() {
  bun -e 'const [f, k, d] = process.argv.slice(1); let v; try { v = JSON.parse(require("fs").readFileSync(f, "utf8"))[k]; } catch {} console.log(v ?? d ?? "")' "$1" "$2" "${3:-}"
}

hub_port() { json_get "$hub_json" port 7417; }
hub_url()  { echo "http://127.0.0.1:$(hub_port)"; }

# hub_up: true when something answers on the hub's port (any HTTP status counts).
hub_up() { [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$(hub_url)/" || true)" != "000" ]; }

# hub_terminals: the Herdr terminals running the hub (empty when Herdr isn't running).
hub_terminals() {
  has hc || return 0
  hc ls --json --label "$label" 2>/dev/null | bun -e 'try { const d = JSON.parse(await Bun.stdin.text()); console.log((d.terminals ?? []).map((t) => t.address).join(" ")); } catch {}' || true
}

# wait_for_hub [seconds]: wait until the hub answers.
wait_for_hub() {
  n="${1:-20}"
  while [ "$n" -gt 0 ]; do hub_up && return 0; sleep 1; n=$((n - 1)); done
  return 1
}
