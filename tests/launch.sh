#!/usr/bin/env bash
# Run with ports 5173, 5174 and 17887 free. No external API or GUI required.
set -euo pipefail
root="$(cd -- "$(dirname -- "$0")/.." && pwd)"
work="$(mktemp -d)"
cd "$work"
export XDG_CONFIG_HOME="$work/config" OPENAI_API_KEY='' ASSEMBLAVATAR_LOOKAHEAD_MS=41
unset ASSEMBLAVATAR_PORT ASSEMBLAVATAR_WORKSPACE_ROOT ASSEMBLAVATAR_CHAT_ORIGIN
unset ASSEMBLAVATAR_AGENT_PROFILES OPENAI_AGENT_MODEL ASSEMBLAVATAR_CHAT_HISTORY_DAYS
mkdir -p "$XDG_CONFIG_HOME/assemblavatar"
printf 'ASSEMBLAVATAR_PORT=17886\n' > "$XDG_CONFIG_HOME/assemblavatar/config.toml"
printf 'ASSEMBLAVATAR_PORT=17887\nASSEMBLAVATAR_LOOKAHEAD_MS=70\n' > .env
printf 'ASSEMBLAVATAR_PORT=17888\n' > .env.local

bun run --no-env-file "$root/tests/launch-deps.ts"
cleanup() {
  kill "$launcher" 2>/dev/null || true
  wait "$launcher" 2>/dev/null || true
}
launch_and_wait() {
  local app="$1"
  shift
  "$@" --no-open > launch.log 2>&1 &
  launcher=$!
  trap cleanup EXIT
  # Vite briefly binds the port to test availability. Wait for the real server.
  for _ in {1..200}; do
    if ! kill -0 "$launcher" 2>/dev/null; then break; fi
    if grep -q "$app is ready" launch.log; then return; fi
    sleep 0.1
  done
  cat launch.log
  exit 1
}
launch_and_wait Studio "$root/start.sh" --web
curl --max-time 5 -fsS http://localhost:5174/ >/dev/null
curl -fsS http://127.0.0.1:17887/healthz | grep -q '"ok":true'
curl -fsS http://localhost:5173/api/v1/capabilities | grep -q '"liveAvailable":false,"lookaheadMs":41'
for port in 5173 5174; do
  curl -fsS "http://localhost:$port/main.tsx" >/dev/null
done
timeout 5 "$root/start-chat.sh" --no-open | grep -q "Reusing Chat"
timeout 5 "$root/start-studio.sh" --web --no-open | grep -q "Reusing Studio"
if timeout 5 "$root/start-chat.sh" --workspace-root . --no-open > reuse.log 2>&1; then exit 1; fi
grep -q "Chat is already running" reuse.log
cleanup
trap - EXIT

# Test the real picker through Vite. No model requests are made.
export OPENAI_API_KEY=fake-key
browse_root() {
  curl -fsS http://localhost:5173/api/v1/agent/directories \
    -H 'Origin: http://localhost:5173' -H 'Content-Type: application/json' --data '{"path":"."}'
}
launch_and_wait Chat "$root/start-chat.sh"
browse_root | grep -Fq "\"root\":\"${root##*/}\""
cleanup
trap - EXIT

mkdir -p "Team projects/Notes" "Other projects"
printf 'ASSEMBLAVATAR_WORKSPACE_ROOT=.\n' >> .env
printf 'ASSEMBLAVATAR_PORT=17888\n' > "Team projects/.env"
ln -s "Team projects" linked
for bad in missing linked /proc; do
  if timeout 5 "$root/start-chat.sh" --no-open --workspace-root="$bad" > invalid.log 2>&1; then exit 1; fi
  grep -q "Cannot use --workspace-root" invalid.log
done
launch_and_wait Chat "$root/start-chat.sh" --workspace-root "Team projects"
page="$(browse_root)"
[[ "$page" == *'"root":"Team projects"'* && "$page" == *'"name":"Notes"'* ]]
[[ "$page" != *"Other projects"* && "$page" != *".env"* && "$page" != *"$work"* ]]
curl -fsS http://127.0.0.1:17887/healthz | grep -q '"ok":true'
cleanup
trap - EXIT

export ASSEMBLAVATAR_WORKSPACE_ROOT="$work/Other projects"
launch_and_wait Chat "$root/start-chat.sh" --workspace-root="$work/Team projects/Notes"
browse_root | grep -Fq '"root":"Notes"'
echo "Launch, working directory, broker proxy, preview reuse and workspace roots passed."
