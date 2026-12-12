#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: ./start.sh [chat|studio] [--web] [--no-open]"
  echo "Start Chat and desktop Studio, or select one app."
  echo "  --web       Use the browser preview of Studio"
  echo "  --no-open   Print web URLs without opening browser tabs"
}

root="$(cd -- "$(dirname -- "$0")" && pwd)"
app=both
case "${1:-}" in
  chat|studio) app="$1"; shift ;;
esac
web=false
open=true
for arg in "$@"; do
  case "$arg" in
    --web) web=true ;;
    --no-open) open=false ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

# Only dependency setup and builds run in the repository. The applications
# must see the caller's working directory when resolving their .env files.
studio="$root/target/release/assemblavatar"
if [[ "$app" == studio && "$web" == false && -x "$studio" ]]; then
  exec "$studio"
fi
if ! command -v bun >/dev/null; then
  echo "Bun is required. See $root/README.md for setup." >&2
  exit 1
fi
if [[ ! -x "$root/node_modules/.bin/vite" || ! -d "$root/packages/protocol/node_modules/marked" || ! -d "$root/apps/server/node_modules/@openai/agents" ]]; then
  (cd "$root" && bun install --frozen-lockfile)
fi
if [[ "$app" != chat && "$web" == false && ! -x "$studio" ]]; then
  echo "Building desktop Studio for the first launch…"
  (
    cd "$root"
    # The notice generator reads Cargo metadata offline before the Tauri build.
    cargo fetch --locked --target "$(rustc -vV | sed -n 's/^host: //p')"
    bun run build:studio
  )
  if [[ "$app" == studio ]]; then exec "$studio"; fi
fi
exec bun run --no-env-file "$root/scripts/launch.ts" "$app" "$web" "$open"
