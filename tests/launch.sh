#!/usr/bin/env bash
# Run with ports 5173, 5174 and 17887 free. No external API or GUI required.
set -euo pipefail
root="$(cd -- "$(dirname -- "$0")/.." && pwd)"
work="$(mktemp -d)"
cd "$work"
export XDG_CONFIG_HOME="$work/config" OPENAI_API_KEY='' ASSEMBLAVATAR_LOOKAHEAD_MS=41
unset ASSEMBLAVATAR_PORT
mkdir -p "$XDG_CONFIG_HOME/assemblavatar"
printf 'ASSEMBLAVATAR_PORT=17886\n' > "$XDG_CONFIG_HOME/assemblavatar/config.toml"
printf 'ASSEMBLAVATAR_PORT=17887\nASSEMBLAVATAR_LOOKAHEAD_MS=70\n' > .env
printf 'ASSEMBLAVATAR_PORT=17888\n' > .env.local

bun run --no-env-file "$root/tests/launch-deps.ts"
"$root/start.sh" --web --no-open > launch.log 2>&1 &
launcher=$!
cleanup() {
  kill "$launcher" 2>/dev/null || true
  wait "$launcher" 2>/dev/null || true
}
trap cleanup EXIT
# Vite briefly binds the port to test availability. A client connecting to
# that probe can delay shutdown of the probe and block the real server.
for _ in {1..200}; do
  if ! kill -0 "$launcher" 2>/dev/null; then cat launch.log; exit 1; fi
  if grep -q "Studio is ready" launch.log; then break; fi
  sleep 0.1
done
if ! grep -q "Studio is ready" launch.log; then cat launch.log; exit 1; fi
curl --max-time 5 -fsS http://localhost:5174/ >/dev/null
curl -fsS http://127.0.0.1:17887/healthz | grep -q '"ok":true'
curl -fsS http://localhost:5173/api/v1/capabilities | grep -q '"liveAvailable":false,"lookaheadMs":41'
for port in 5173 5174; do
  curl -fsS "http://localhost:$port/main.tsx" >/dev/null
done
timeout 5 "$root/start-chat.sh" --no-open | grep -q "Reusing Chat"
timeout 5 "$root/start-studio.sh" --web --no-open | grep -q "Reusing Studio"
echo "Launch, working directory, broker proxy and preview reuse passed."
