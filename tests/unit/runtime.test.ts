import { test, expect } from "bun:test"
import { AvatarRuntime } from "../../packages/runtime"
import { decode } from "../../packages/avatar-format"
import { Estimator } from "../../packages/audio/estimator"
import blueprint from "../../specs/docs/Assemblavatar.json"
const a = await decode(new Uint8Array(await Bun.file("apps/chat/public/mira.avatar").arrayBuffer()))
const rt = new AvatarRuntime(a)
const input = {
  epoch: 1,
  audibleSample: 0,
  sceneTimeMs: 0,
  expression: new Float32Array(7),
  reducedMotion: true,
}
test("blueprint example vectors and interpolated peaks", () => {
  const points = blueprint.sections.find((s) => s.id === "runtime")!.series!
  expect(points).toHaveLength(9)
  rt.begin(1, 48000)
  for (const p of points) {
    const expr = Float32Array.of(p.jaw_open_percent / 100, 0, p.lip_round_percent / 100, 0, 0, 0, 0)
    const out = rt.sample({ ...input, expression: expr })
    expect(out.weights[1][0]).toBeCloseTo(p.jaw_open_percent / 100)
    expect(out.weights[1][2]).toBeCloseTo(p.lip_round_percent / 100)
  }
  rt.enqueue([
    { epoch: 1, sample: 0, pose: [1, 0, 0, 0, 0] },
    { epoch: 1, sample: 480, pose: [0, 0, 0, 1, 0] },
  ])
  expect(rt.sample({ ...input, audibleSample: 240 }).weights[1][2]).toBeCloseTo(0.43)
})
test("sealed lips override smile, one hundred stale interruptions", () => {
  const expression = new Float32Array(a.controls.presets.Smile)
  for (let epoch = 2; epoch <= 101; epoch++) {
    rt.interrupt(epoch)
    rt.enqueue([{ epoch: epoch - 1, sample: 0, pose: [0, 0, 1, 0, 0] }])
    expect(rt.sample({ ...input, epoch }).weights[1][0]).toBe(0)
    rt.enqueue([{ epoch, sample: 0, pose: [0, 1, 0, 0, 0] }])
    const w = rt.sample({ ...input, epoch, expression }).weights[1]
    expect([...w]).toEqual([0, 1, 0, 0, 0, 0, 0])
  }
})
test("same seed and cursor give deterministic weights", () => {
  const b = new AvatarRuntime(a),
    c = new AvatarRuntime(a)
  b.begin(1, 44100)
  c.begin(1, 44100)
  for (let t = 0; t < 5000; t += 17) {
    const frame = { ...input, sceneTimeMs: t }
    expect(b.sample(frame)).toEqual(c.sample(frame))
  }
})
test("speech baseline separates silence, open, wide and rounded sounds", () => {
  const simulate = (hz: number) => {
    const estimator = new Estimator()
    const window = Float32Array.from(
      { length: 400 },
      (_, i) => 0.15 * Math.sin((2 * Math.PI * hz * i) / 16000),
    )
    let p = estimator.estimate(window, 16000, 0, 1)
    for (let i = 1; i < 10; i++) p = estimator.estimate(window, 16000, i * 160, 1)
    return p.pose
  }
  expect(simulate(0)[0]).toBe(1)
  expect(simulate(700)[2]).toBeGreaterThan(0.75)
  expect(simulate(350)[3]).toBeGreaterThan(0.75)
  expect(simulate(2700)[4]).toBeGreaterThan(0.75)
})
import { OutputClock } from "../../packages/audio/clock"
test("output ledger never seeks through silence or stale epochs", () => {
  const c = new OutputClock()
  c.update(1, 128, -128, 48000)
  expect(c.at(1, 100, 48000)).toBeNull()
  c.update(1, 512, 256, 48000)
  expect(c.at(1, 384, 48000)).toBe(128)
  c.update(2, 768, 0, 48000)
  c.update(1, 800, 400, 48000)
  expect(c.at(2, 640, 48000)).toBeNull()
  expect(c.at(1, 400, 48000)).toBeNull()
})

import { SpeechAnalysis } from "../../packages/audio/speech"
test("60 labelled closure, release and vowel events follow the audible clock", () => {
  for (const rate of [44100, 48000]) {
    const errors: number[] = []
    // Exercise the same 20 ms analysis chunks as the worker, with known
    // transitions between the low and open bands of the speech estimator.
    for (let trial = 0; trial < 20; trial++) {
      const seal = 60 + trial * 2,
        release = seal + 100,
        peak = release + 80
      const audio = Float32Array.from({ length: rate * 0.4 }, (_, i) => {
        const ms = (i * 1000) / rate
        const closed = ms >= seal && ms < release
        const amp = closed
          ? 0.04
          : ms < seal
            ? 0.07
            : Math.max(0, 0.076 * (1 - Math.abs(ms - peak) / 130))
        return amp * Math.sin((2 * Math.PI * (closed ? 180 : 700) * i) / rate)
      })
      const analysis = new SpeechAnalysis(),
        runtime = new AvatarRuntime(a)
      runtime.begin(1, rate)
      const block = rate / 50
      for (let start = 0; start < audio.length; start += block)
        runtime.enqueue(
          analysis.process({ epoch: 1, rate, start, frames: audio.subarray(start, start + block) }),
        )
      const gap: number[] = [],
        contact: number[] = []
      for (let ms = 0; ms < 400; ms += 5) {
        const { weights } = runtime.sample({ ...input, audibleSample: Math.round((ms * rate) / 1000) })
        gap.push(weights[1][0])
        contact.push(weights[1][1])
      }
      const close = contact.findIndex((v) => v > 0.65)
      const open = contact.findIndex((v, i) => i > close && v < 0.25 && gap[i] > 0.05)
      expect(close).toBeGreaterThan(0)
      expect(open).toBeGreaterThan(close)
      const high = Math.max(...gap.slice(open))
      expect(high).toBeGreaterThan(0.35)
      errors.push(
        Math.abs(close * 5 - seal),
        Math.abs(open * 5 - release),
        Math.abs(gap.indexOf(high, open) * 5 - peak),
      )
      runtime.dispose()
    }
    errors.sort((a, b) => a - b)
    expect(errors).toHaveLength(60)
    expect(errors[29]).toBeLessThanOrEqual(50)
    expect(errors[56]).toBeLessThanOrEqual(100)
    console.log("Labelled synthetic motion", { rate, median: errors[29], p95: errors[56] })
  }
})
