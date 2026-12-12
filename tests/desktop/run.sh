#!/usr/bin/env bash
set -euo pipefail
root="$(pwd)"
work="$(mktemp -d)"
unset OPENAI_API_KEY OPENAI_IMAGE_MODEL
export ASSEMBLAVATAR_LOOKAHEAD_MS=41
printf 'ASSEMBLAVATAR_LOOKAHEAD_MS=70\n' > "$work/.env"
bun run build > "$work/web.log" 2>&1 || { tail -50 "$work/web.log"; exit 1; }
cargo build --locked --offline --features smoke,custom-protocol
cd "$work"
export XDG_CONFIG_HOME="$work/config" XDG_DATA_HOME="$work/data" XDG_CACHE_HOME="$work/cache"
export LIBGL_ALWAYS_SOFTWARE=1 GDK_BACKEND=x11
timeout 45s dbus-run-session -- xvfb-run -a -s '-screen 0 1440x960x24' "$root/target/debug/assemblavatar" | tee "$work/smoke.log"
grep -q STUDIO_SMOKE=true "$work/smoke.log"
