# Shared helpers for setup.sh, start.sh and stop.sh. Sourced, not run.
here="$(cd "$(dirname "$0")/.." && pwd)"

say()  { printf '\033[1m==>\033[0m %s\n' "$*"; }
ok()   { printf '    \033[32mok\033[0m %s\n' "$*"; }
skip() { printf '    \033[2mskip\033[0m %s\n' "$*"; }
warn() { printf '    \033[33m!\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
has()  { command -v "$1" >/dev/null 2>&1; }

# on_repos: every repo the registry has on, one per line (none when there's no registry yet).
on_repos() {
  hgs hubs --json 2>/dev/null | bun -e 'try { for (const h of JSON.parse(await Bun.stdin.text())) if (h.answer === "on") console.log(h.repo); } catch {}' || true
}

# main_checkout: the repo's main working tree, also when this script runs from a worktree under .worktrees/.
main_checkout() {
  common="$(git -C "$here" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || { echo "$here"; return; }
  dirname "$common"
}

# hgs: the main checkout's, like the one on your PATH, so hubs never run code from a worktree that may go away.
main="$(main_checkout)"
hgs() { bun "$main/bin/hgs" "$@"; }
if [ "$main" != "$here" ]; then
  printf '    \033[33m!\033[0m %s\n' "this is a worktree ($here); hgs and the hubs run from the main checkout $main" >&2
fi
