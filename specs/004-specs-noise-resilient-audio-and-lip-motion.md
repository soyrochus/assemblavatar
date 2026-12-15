# 004 · Noise-resilient audio and expressive lip motion

**15 December 2026 · Assemblavatar Chat and Studio · Proposed**

The avatar should finish a sentence through a burst of keyboard noise, yield quickly when the caller speaks and move its lips clearly throughout the answer. A caller in a noisy room should be able to see why playback changed.

This proposal revises the speech trigger in [001](001-spec-first-implementation.md#interruption-protocol) and the movement of [Studio portraits](decisions/0002-photo-studio.md). It preserves the [agent interruption rules](002-spec-incorporate-agent-sdk.md#interruption-and-recovery), [conversation history](003-specs-conversation-history.md), enhanced portrait, mouth lining, teeth and shading. Deliver and evaluate audio and movement separately.

## 1. Evidence and limits

| Observation before this change | Interpretation |
| --- | --- |
| All four bundled speech clips matched the source sample for sample after the configured 80 ms delay at 44.1 and 48 kHz with a quiet microphone input. | Clean local playback passed this replay. |
| A 40 ms burst of synthetic microphone noise at −28 dBFS during a reply triggered a cut at about 1.029 s. Playback differed from the clean run until about 3.272 s. Muting the microphone prevented the cut. | A short noise can disrupt over two seconds of a reply. This interval measures divergence from clean playback, including recovery. |
| With identical speech weights across the four clips, one portrait showed about 24% less mean centre lip separation than the earlier movement formula. The open pose lost about 8% and the rounded pose about 32%. | The mouth can look less responsive even when the audio and pose timing are intact. The size of the effect depends on the portrait. |

The [current gate](../packages/audio/worklet.js) counts three loud 10 ms frames out of four as speech. Its fixed threshold is about −31 dBFS RMS. A cut discards queued samples and waits for a new answer. These measurements establish a local failure mode. The caller's actual room, microphone processing, network and live service were outside the replay.

## 2. Detect speech locally

Apply the change to ordinary and agent calls in Chat. Keep the two inputs separate. Only the incoming reply drives lip motion. Only the microphone supplies evidence of caller speech. Preserve browser echo cancellation, noise suppression and the existing WebRTC transmission path. Studio preview, offline demos and voice samples need no microphone.

- Estimate the background level in decibels relative to digital full scale (dBFS) from recent non-speech frames. Adapt gradually to sustained room noise. Exclude speech, isolated peaks and likely speaker echo from the estimate. Allow immediate speech at startup without a compulsory silence period.
- Combine level above that background with a lightweight local voice activity detector (VAD) that estimates whether the microphone contains speech. Use separate onset and release thresholds to prevent rapid switching. A loud frame alone can never confirm an interruption. Keep soft speech eligible for detection.
- Run inference in a dedicated worker with bounded buffers. Keep the audio worklet free of blocking operations, model execution and per-block allocations. Tag results with the call, microphone generation, playback epoch and sample range. Ignore late, duplicate or superseded decisions. Reset microphone history on mute, device change and teardown.
- If the detector fails to load or falls behind, release any temporary attenuation, preserve playback and expose the degraded state with **Stop speaking** available. Resume automatic detection only with fresh evidence. A detector fault cannot reopen a confirmed cut.

Select the smallest local model that passes the tests below. Record the version, size, licence, digest and notices for code and weights under [asset admission](001-spec-first-implementation.md#asset-admission-procedure). Bundle the approved assets. Add no remote inference, microphone upload destination or billable service call.

## 3. Make suspected interruptions reversible

Keep the existing playback clock and lookahead. The following gain and timing values are initial tuning targets. Measure them against the budgets in section 6.

| Event | Playback and conversation behaviour |
| --- | --- |
| Possible speech during a reply | Smoothly lower the reply by up to 6 dB for at most 80 ms while awaiting confirmation. Apply gain after speech analysis and independently of the volume control. Keep consuming samples, animating the mouth and displaying captions on the original timeline. |
| Suspicion rejected or expired | Restore the selected volume within 40 ms, at most 120 ms from first suspicion. Continue at the current sample. Require fresh evidence before another dip. Repeated noise must never hold the volume down indefinitely. |
| Caller speech confirmed during a queued or audible reply | Cut once at the next worklet block with a ramp of at most 5 ms. Advance the playback epoch, discard old audio, poses and pending captions, reset the output clock and signal interruption. Keep listening to the caller. |
| Caller speech with no reply | Show Listening on confirmation and Thinking at speech end. Suppress any reply that starts while the caller is still speaking. Avoid repeated cuts within one utterance. |
| Manual stop, mute or end call | Stop bypasses detection. Mute immediately disables microphone transmission and detection, releases a pending dip and preserves incoming playback. End call always releases tracks, buffers and workers. |

A suspicion stays internal. It cannot change the call status, hold an agent summary, clear captions or start the recovery timer in [Chat](../apps/chat/live.ts). Confirmed caller speech holds pending summaries and leaves running work intact. **Stop speaking** revokes queued speech for that task. **Cancel task** remains a separate action.

After a confirmed cut, discard continuing old speech. Require the caller to finish, at least 200 ms of remote quiet after the cut and a distinct subsequent reply onset. Preserve its first consonant. A pause within an old answer can resemble a boundary. Reject known stale content and retain the existing 15-second recovery limit with an explicit fresh-session option if separation remains uncertain. Never replay discarded samples or restart a paid call automatically.

## 4. Optional microphone diagnostics

Offer a keyboard-accessible panel in Chat during a call. Show microphone level, estimated background, speech confidence, detector availability and the current playback action. Display recent decisions with elapsed time, reason and duration. Distinguish a recovered volume dip, a confirmed local cut and a manual stop. Only labelled tests or caller feedback can establish whether a cut was mistaken.

Update meters at most five times per second. Retain at most 20 events in memory for the call. Opening the panel never requests microphone access. Clear events on teardown and exclude them from history, logs and network messages. Save no microphone audio.

## 5. Restore portrait movement

Calibrate [portrait motion](../packages/renderer/lips.ts) independently of microphone sensitivity, playback volume and the speech estimator. Increase jaw travel for open vowels. For rounded O and U sounds, increase separation mainly through the lower lip and jaw while keeping the upper lip over the teeth and drawing the corners inward. Preserve horizontal spread, neutral expression and full contact for M, B and P, including while smiling.

Keep the face and [mouth lining](../packages/renderer/mouth.ts) attached at all 11 inner-lip columns with matching displacement and weights. Retain fitted upper teeth, shading and continuous chin and neck surfaces. Leave photo enhancement, texture, landmarks, control order and saved user adjustments intact.

Use the same calibration for Studio preview, new exports and playback of existing compatible portraits. Support both the [earlier fixed mouth](../packages/renderer/legacy.ts) and the paired moving meshes. Identify known Studio layouts and already-calibrated assets explicitly. Apply compatibility adjustments once in memory, leaving the original archive untouched. Reopening or re-exporting must never amplify motion twice. Leave third-party, unknown and custom rigs unchanged.

### Measuring movement

Compare the same portrait, camera, sample indices and effective speech weights after lip closure. Measure vertical separation of landmarks 13 and 14 relative to rest. For a closed neutral seam, the earlier reference at `ec33832` is `0.191 × jawOpen + 0.104 × lipRound` in Studio's eye-centred coordinates. Multiply by 0.1 for exported geometry. Use this as a movement reference only.

Proposed acceptance targets for each reference portrait follow.

- At nonzero open and rounded vowel peaks, reach 90–110% of the earlier centre excursion. Report the two poses separately and the mean over each clip. Normalise distances by neutral mouth width between landmarks 61 and 291 for comparisons across portraits.
- At spread peaks, keep the horizontal distance between 78 and 308 within 10% of the current corrected portrait. At full closure, each [contact pair](../apps/studio/contact.ts) must be within 1% of mouth width, including with Smile active.
- Inspect front and angled views at rest, through transitions and with smiles and blinks. Require no exposed background inside the mouth, floating teeth, visible teeth through sealed or rounded lips, mesh intersections or dark triangles at the jaw. A numerical gain cannot override these checks.

## 6. Verification and delivery order

### First deliver audio continuity and diagnostics

Reproduce the original failure with four seconds of [clip 0](../packages/audio/clip0.wav) at 48 kHz and 3,840 samples of delay. Add noise only to microphone samples 48,000 through 49,919 inclusive. Start with seed 93. For each burst sample advance `s = (1664525 × s + 1013904223) mod 2^32` and emit `(s / 2^32 − 0.5) × sqrt(12) × 10^(−28/20)`. Set every other microphone sample to zero.

Run the same reply and avatar in every condition. Keep deterministic controller tests separate from tests that exercise the actual detector.

| Scenario | Required evidence |
| --- | --- |
| Quiet room, muted input and all four bundled clips | Sample-exact delayed output, zero false cuts or dips, identical pose timing. |
| Seeded noise, steady office noise, typing, repeated transients, constant input and tones | Zero cuts on the labelled non-speech fixtures. Account for any temporary gain change sample by sample. No gaps, reordering, caption loss or lingering attenuation. |
| Nearby conversations and loudspeaker echo | Compare false cuts per reply minute, dips and time attenuated against the original gate. Test speakers and headsets separately. Report residual errors. Speech detection alone cannot identify the intended caller. |
| Deliberate interruptions, including short, soft and overlapping speech | Use labelled, consented or licensed speech. Report attempts, misses, duplicate cuts and stop latency by condition. Require one cut per intended interruption in the reference set and zero stale resumptions. |
| Slow or unavailable detector, device loss, mute, unmute, manual stop and teardown | Verify fallback, stale-result rejection, safe recovery, agent and caption behaviour and resource release. |

Extend [worklet replay](../tests/benchmarks/replay.ts) and [browser peer tests](../tests/browser/peer.ts). Inject explicit decisions for 100 interruption cycles per configuration at 44.1 and 48 kHz, variable block sizes and 0, 40, 80, 100 and 120 ms delay. Move constant microphone levels and oscillator tones to negative detector tests.

Retain the [001 budgets](001-spec-first-implementation.md#proposed-initial-budgets). Worklet processing stays below 50% of block duration at p99 with zero clean replay overruns. At p95, old audio and speech pose each stop within 120 ms of confirmation and audible speech stops within 200 ms of annotated caller onset. The two stops differ by at most 50 ms. Include device buffering. Count missed interruptions as failures.

### Then deliver portrait calibration

Extend [portrait tests](../tests/browser/portrait.ts) with fictional or consented portraits covering both layouts and a newly exported file. Repeat the speech clips with identical inputs before and after calibration. Compare motion, contact and visual results from section 5. Across at least 60 annotated closures, releases and vowel peaks require median timing error ≤ 50 ms and p95 ≤ 100 ms. Count missing events as failures. Studio and Chat target weights must agree within 0.0001 at matching samples.

Report offline replay, real-device tests and an opt-in [five-minute live call](001-spec-first-implementation.md#five-minute-script) separately. Record the device, room, audio route, detector version and thresholds with each result. Distinguish local cuts from gaps already present in the incoming reply. Keep any untested conditions visible in the release decision.
