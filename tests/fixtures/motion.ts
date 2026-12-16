import { strict as assert } from "node:assert"
import { SpeechAnalysis } from "../../packages/audio/speech"
import { AvatarRuntime } from "../../packages/runtime"
import type { Avatar } from "../../packages/avatar-format"
import { clip } from "./audio"

// Audio-only landmarks in milliseconds, independent of the estimator.
// Strongest 15 RMS peaks per original clip, 30 ms windows every 5 ms,
// minimum separation 220 ms. This measures sample-clock alignment, not
// phoneme recognition, display latency or speaker hardware latency.
const peaks = [
  [40, 310, 1025, 1310, 2080, 2385, 3480, 3865, 4945, 5325, 5710, 6025, 6590, 7210, 7925],
  [160, 1010, 1340, 1560, 1945, 2245, 2660, 2880, 4205, 4585, 5060, 5535, 6575, 7095, 8440],
  [105, 500, 835, 1500, 2425, 2800, 3355, 4000, 4255, 4675, 4900, 5415, 5770, 6360, 6890],
  [180, 965, 1605, 1885, 2245, 3075, 3340, 3795, 4545, 5460, 6065, 6415, 7035, 7290, 7770],
]

export function measureMotion(avatar: Avatar, jaw: number, round: number) {
  for (const rate of [44100, 48000]) {
    const errors: number[] = []
    const means: number[] = []
    for (const [index, marks] of peaks.entries()) {
      const x = clip(index, rate)
      const analysis = new SpeechAnalysis()
      const runtime = new AvatarRuntime(avatar)
      runtime.begin(1, rate)
      const step = rate / 100
      const expression = new Float32Array(7)
      const excursion: number[] = []
      let ahead = 0
      for (let i = 0; i < x.length; i += step) {
        while (ahead < i + 8 * step && ahead + 2 * step <= x.length) {
          runtime.enqueue(
            analysis.process({
              epoch: 1,
              rate,
              start: ahead,
              frames: x.subarray(ahead, ahead + 2 * step),
            }),
          )
          ahead += 2 * step
        }
        const { weights } = runtime.sample({
          epoch: 1,
          audibleSample: i,
          sceneTimeMs: (i * 1000) / rate,
          expression,
          reducedMotion: true,
        })
        const [open, , rounded] = weights[1]
        assert(weights[0].every((v, k) => Math.abs(v - weights[1][k]) <= 0.0001))
        const displacement = jaw * open + round * rounded
        const ref = 0.191 * open + 0.104 * rounded
        assert(Math.abs(displacement - ref) <= 0.1 * ref + 1e-7)
        excursion.push(displacement)
      }
      runtime.dispose()
      means.push(+(excursion.reduce((a, b) => a + b) / excursion.length).toFixed(5))
      for (const mark of marks) {
        let nearest = Infinity
        for (let i = 1; i < excursion.length - 1; i++) {
          const v = excursion[i]
          if (v >= 0.02 && v > excursion[i - 1] && v >= excursion[i + 1])
            nearest = Math.min(nearest, Math.abs(i * 10 - mark))
        }
        assert(nearest <= 110, `Missing lip peak near ${mark} ms in clip ${index}`)
        errors.push(nearest)
      }
    }
    errors.sort((a, b) => a - b)
    const median = errors[29],
      p95 = errors[56]
    assert(errors.length === 60 && median <= 50 && p95 <= 100)
    console.log("Portrait motion", { rate, means, peaks: errors.length, median, p95 })
  }
}
