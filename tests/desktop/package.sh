#!/usr/bin/env bash
# Launch only the extracted package in a private virtual X display. No installation.
set -euo pipefail
out="$PWD/reports"
mkdir -p "$out"
work="$(mktemp -d)"
dpkg-deb --extract "${1:-target/release/bundle/deb/Assemblavatar Studio_0.1.0_amd64.deb}" "$work"
cd "$work"
export HOME="$work" XDG_CONFIG_HOME="$work/config" XDG_DATA_HOME="$work/data" XDG_CACHE_HOME="$work/cache"
export LIBGL_ALWAYS_SOFTWARE=1 GDK_BACKEND=x11
unset OPENAI_API_KEY OPENAI_IMAGE_MODEL
export ASSEMBLAVATAR_LOOKAHEAD_MS=41
printf 'ASSEMBLAVATAR_LOOKAHEAD_MS=invalid\nOPENAI_API_KEY=studio-display-test-only\n' > .env
timeout 35s dbus-run-session -- xvfb-run -a -s '-screen 0 1344x880x24' bash -euc '
  ./usr/bin/assemblavatar 2>diagnostics.log &
  app=$!
  trap "kill $app 2>/dev/null || true" EXIT
  sleep 7
  kill -0 "$app"
  ffmpeg -loglevel error -nostdin -f x11grab -video_size 1344x880 -i "$DISPLAY" -frames:v 1 -y "$1/desktop.png"
  if grep -q CONFIG_INVALID diagnostics.log; then exit 1; fi
' _ "$out"
echo "Inspect $out/desktop.png for photo import and OpenAI controls with the placeholder key."
