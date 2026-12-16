# Local speech detection and portrait movement

**15 December 2026 · Implementation and offline verification of [004](../004-specs-noise-resilient-audio-and-lip-motion.md)**

## Playback decision

Chat uses a [fixed-coefficient detector](../../packages/audio/detector.ts) in a dedicated worker. It compares pitch repetition, harmonic structure, background level and the recent playback signal. The [asset register](../../models/assets.json) pins version 1, including all coefficients. It has no training data or external model dependency.

The [worklet](../../packages/audio/worklet.js) sends 10 ms microphone and output frames through a private channel with ten reusable buffers. The worker examines 30 ms at a time and checks up to 200 ms of recent playback for echo. Its required level advantage over the room varies between 4 and 12 dB. Speech confidence is a heuristic score.

Two successive scores of at least 0.62 lower the volume of a speaking avatar. The ramp takes 10 ms and reaches about −6 dB. Four qualifying frames in six confirm an onset. A rejected suspicion restores gain over 30 ms. The gate expires a suspicion after 80 ms and waits 300 ms before another dip. Confirmation stays active during that interval. Twenty-three consecutive scores below 0.32 end the caller's turn.

A genuine cut clears the old playback epoch. The first 10 ms of quiet audio immediately preceding a new onset can be retained within the configured delay after the recovery boundary. The remote WebRTC stream still lacks sample-level response identity. A long pause can resemble a turn boundary. Manual stop and the 15-second recovery limit remain available.

## Replay results

Measured on Apple silicon running macOS with Bun 1.4.4. The inputs were generated locally at 44.1 and 48 kHz. No physical input device or paid provider was used. Run `bun run benchmark` to reproduce the [room simulation](../../tests/benchmarks/room.ts) and worklet timing. Each condition below uses twelve four-second trials with one possible interruption per trial. The baseline uses the previous three-out-of-four energy rule.

| Microphone input | Prior triggers | New cuts | Intended cuts |
| --- | ---: | ---: | ---: |
| 40 ms burst | 12 | 0 | 0 |
| Delayed copy of playback | 12 | 0 | 0 |
| Nearby speech at varying levels | 6 | 3 | 0 |
| Caller over echo | 12 | 12 | 12 |

The nearby voice is a quieter copy of the same speech fixture used for the caller. A nearby person at a similar volume can still interrupt. The detector cannot identify speakers. The simulated echo is simpler than acoustic reflections from a real room.

- The [detector tests](../../tests/unit/detection.test.ts) verified sample-exact clean playback, the original seeded burst, typing, office hum, tones, mute, fallback and timeouts. All 24 annotated speech attempts mixed with noise stopped the old reply once. The p95 from the annotated onset to the last output sample was 163 ms in synchronous simulation.
- The [controller benchmark](../../tests/benchmarks/replay.ts) injected decisions for 1,000 interruptions across ten sample rate and delay combinations. No stale samples were observed in the checked intervals. Worklet p99 stayed under 1% of the block duration in Bun. This excludes worker scheduling and physical output buffering.
- The [runtime test](../../tests/unit/runtime.test.ts) measured 60 programmed closures, releases and peaks at each rate. Median errors were 29 and 28 ms respectively, with p95 of 36 ms at both rates. The [four speech clips](../../tests/fixtures/motion.ts) gave median errors of 30 and 35 ms and p95 of 85 and 90 ms across 60 audio energy landmarks. These measure movement against the sample clock. Visible lip timing on a physical display remains unmeasured.

## Portrait compatibility and release checks

The [calibration](../../packages/renderer/lips.ts) changes the jaw and round targets. Older Studio portraits with the recognised fixed or paired geometry receive the adjustment on load. The [compatibility tests](../../packages/renderer/portrait.test.ts) check attachment, preservation of spread, repeated opens and edited layouts. An existing paired portrait was also inspected at front and angled views. Its file digest was unchanged.

The browser suite exercised ordinary and agent calls through local WebRTC, detector failure, manual stop, microphone loss, diagnostics, Studio export and offline Chat. The macOS Studio smoke test passed. Physical headset and speaker tests in quiet and busy rooms, independent speech annotations, device latency and the opt-in [five-minute live trial](../001-spec-first-implementation.md#five-minute-script) remain outstanding. Record the device, room, route and detector version with those results. Compare local decisions with gaps already present in incoming audio.
