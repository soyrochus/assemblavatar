# Visual conversation in Chat

**20 December 2026 · Implementation and offline verification of [005](../005-specs-gpt-live-1.2-and-visual-conversation.md)**

Chat defaults to GPT-Live-1.2 and Marin. Sharing starts off. A caller can attach a camera or screen to the existing WebRTC connection after the call is ready. The broker and workspace agent receive no frames. Setting `OPENAI_LIVE_MODEL=gpt-live-1.1` and restarting the broker restores the previous audio-only feature set.

Keep the [004 interruption policy](0004-audio-and-lip-motion.md). Live is asked to listen quietly during caller speech. Overlapping acknowledgements and recovery still need a live comparison.

## What the tests established

- The [broker tests](../../tests/unit/config.test.ts) exercise the ten new voices, timing, legacy discovery, model overrides and rejected media. [Preview tests](../../tests/unit/preview.test.ts) use a simulated WebSocket.
- The [local WebRTC test](../../tests/browser/sharing.ts) sends changing canvas frames over H.264. Camera, stop, screen and stop use one session request. Captions persist across the switch. A manual cut while sharing suppresses a stale caption, and fresh speech resumes. Ten repeat cycles and a late grant after a new call leave no live synthetic capture tracks.
- The [agent browser test](../../tests/browser/agent.ts) disconnects the application event stream during sharing. The track ends and reconnecting leaves sharing off. [Coordinator tests](../../tests/agent/session.test.ts) cover silent changes, late and repeated fragments, pending results and spoken stop. A fresh request starts one task. The synthetic screen title is absent from history and tool inputs.

## Measurements

Two three-second samples from the same call in headless Chromium on Linux, using SwiftShader at 1250 × 840 CSS pixels. The peer sent a continuous tone. The screen fixture was a 160 × 90 canvas at 12 fps. Frame intervals come from `requestAnimationFrame` in Chat.

| Sharing | Video frames decoded by peer | Audio packets received by Chat | Packets lost | Concealed samples | Frame interval p95 / p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Off | 0 | 158 | 0 | 0 | 116.7 / 383.3 ms |
| Screen | 36 | 159 | 0 | 0 | 116.8 / 150.1 ms |

Both samples missed the [display targets](../001-spec-first-implementation.md#proposed-initial-budgets) of 22 ms p95 and 50 ms p99. The short software-rendered samples cannot establish performance on a reference display. The audio receiver reported no loss or concealment in these windows. Local cuts were tested separately.

Standalone `bun run benchmark` on Bun 1.4.0 produced 1,000 local cuts across ten rate and delay combinations, with zero stale resumptions. The highest p99 worklet time was 0.574% of a block and the maximum was 63.245%. In a separate run concurrent with the browser suite the maximum reached 209.462%, so individual blocks can overrun under contention. Neither replay measures device output.

Room simulation produced 12 of 12 intended cuts for caller speech over echo, no cuts for bursts or echo alone and 3 of 12 false cuts for nearby speech. Offline portrait replay measured median / p95 lip timing of 30 / 85 ms at 44.1 kHz and 35 / 90 ms at 48 kHz across 60 events per rate.

## Outstanding verification

No paid calls or physical devices were used. The [opt-in trial](../005-specs-gpt-live-1.2-and-visual-conversation.md#opt-in-live-trial) remains open, including how accurately Live follows visual changes, how it responds after sharing stops, the 1.1 comparison and actual costs. Five-minute hardware-accelerated display timing, lip timing during capture, device-level audio gaps and real network conditions remain unverified.
