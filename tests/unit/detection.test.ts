import { test, expect } from "bun:test"
import { clip, noise, createGate } from "../fixtures/audio"

for (const rate of [44100, 48000]) {
  const source = clip(0, rate).slice(0, 4 * rate)
  const delay = rate * 0.08
  const length = source.length
  const silence = new Float32Array(length)
  const expected = new Float32Array(length)
  expected.set(source.subarray(0, length - delay), delay)
  test(`clean and muted replay at ${rate}`, () => {
    for (let i = 0; i < 4; i++) {
      const audio = clip(i, rate)
      const g = createGate(rate)
      const out = g.play(audio)
      expect(out.subarray(delay)).toEqual(audio.subarray(0, audio.length - delay))
      expect(g.events.some((e) => e.reason || e.cut)).toBeFalse()
    }
    const g = createGate(rate)
    g.send({ mute: true })
    expect(g.play(source, clip(1, rate))).toEqual(expected)
    expect(g.events.some((e) => e.reason || e.cut || e.user)).toBeFalse()
  })
  const burst = silence.slice()
  burst.set(noise(rate * 0.04), rate)
  const keyboard = noise(length, -20).map((x, i) => x * Math.exp(-(i % (rate * 0.16)) / (rate * 0.008)))
  const office = noise(length, -36).map(
    (x, i) => x + 0.009 * Math.sin((i * 2 * Math.PI * 100) / rate) + keyboard[i],
  )
  for (const [name, mic] of Object.entries({
    burst,
    keyboard,
    office,
    noise: noise(length),
    dc: silence.slice().fill(0.2),
    ...Object.fromEntries(
      [110, 230, 550, 1000, 2200].map((hz) => [
        "tone " + hz,
        silence.map((_, i) => 0.23 * Math.sin((2 * Math.PI * i * hz) / rate)),
      ]),
    ),
    echo: expected.map((_, i) => 0.36 * (expected[i - rate * 0.05] ?? 0)),
  }) as [string, Float32Array][]) {
    test(`no interruption for ${name} at ${rate}`, () => {
      const g = createGate(rate)
      const out = g.play(source, mic)
      expect(g.events.filter((e) => e.cut || e.user)).toEqual([])
      expect(g.events.filter((e) => e.reason)).toEqual([])
      expect(out).toEqual(expected)
      if (name === "noise") expect(g.events.filter((e) => e.floor).at(-1)?.floor).toBeCloseTo(-28, 0)
    })
  }
  for (const [index, scale, duration] of [
    [0, 0.07, 0.6],
    [1, 1, 0.35],
    [2, 0.5, 0.45],
    [3, 0.9, 0.18],
  ]) {
    test(`caller clip ${index} at ${rate}`, () => {
      const g = createGate(rate)
      const voice = clip(index, rate)
      const start = voice.findIndex((x) => Math.abs(x) > 0.01)
      const mic = silence.slice()
      mic.set(
        voice.subarray(start, start + rate * duration).map((x) => x * scale),
        rate,
      )
      g.play(source, mic)
      const cuts = g.events.filter((e) => e.cut)
      expect(cuts.length).toBe(1)
      expect((cuts[0].at - rate) / rate).toBeLessThan(0.18)
      expect(g.events.filter((e) => e.user !== undefined).map((e) => e.user)).toEqual([true, false])
    })
  }
}

test("rejected suspicion attenuates only the final mix and cannot retime the reply", () => {
  const rate = 48000,
    ones = new Float32Array(rate).fill(1)
  const g = createGate(rate, 80, (f) => Number(f.start >= rate * 0.25 && f.start < rate * 0.27))
  const out = g.play(ones)
  const events = g.events.filter((e) => e.reason)
  expect(events.map((e) => e.reason)).toEqual(["Checking speech", "Volume restored"])
  expect(g.events.some((e) => e.user || e.cut)).toBeFalse()
  const [begin, end] = events.map((e) => e.at)
  let gain = 1
  const expected = ones.map((_, i) => {
    if (i < 3840) return 0
    if (i >= begin && i < end) gain = Math.max(0.502, gain - 0.498 / 480)
    else gain = Math.min(1, gain + 0.498 / 1440)
    return gain
  })
  expect(out).toEqual(expected)
  expect(out[begin + 5760]).toBe(1)
  const clean = createGate(rate)
  clean.play(ones)
  expect(g.events.filter((e) => e.sample !== undefined)).toEqual(
    clean.events.filter((e) => e.sample !== undefined),
  )
})
test("faults, stale, duplicate and reordered results cannot confirm speech or reopen a manual cut", () => {
  const g = createGate(48000, 0, (f) => (f.end <= 2400 ? 1 : null))
  const reply = new Float32Array(1440).fill(0.5)
  g.play(reply)
  const data = g.pending[0]
  expect(data).toBeDefined()
  g.send({ mute: true })
  g.send({ mute: false })
  for (const old of [data, { ...data, generation: 3, call: 99 }, { ...data, generation: 3, epoch: 0 }])
    g.port.onmessage({ data: old })
  g.play(reply)
  expect(g.events.some((e) => e.cut || e.user)).toBeFalse()
  g.play(new Float32Array(9600).fill(0.5))
  expect(g.events.some((e) => e.status === "Unavailable")).toBeTrue()
  g.send({ interrupt: true })
  g.send({ failed: true })
  g.port.onmessage({ data })
  const blocked = g.play(new Float32Array(24000).fill(0.5))
  expect(blocked.subarray(144).every((x) => x === 0)).toBeTrue()
  expect(g.events.filter((e) => e.cut)).toHaveLength(1)
  expect(g.events.some((e) => e.reason === "Manual stop")).toBeTrue()
  g.play(new Float32Array(12000))
  expect(g.play(reply)).toEqual(reply)
})
test("caller before a reply suppresses the arriving reply exactly once", () => {
  const g = createGate(48000, 0, (f) => Number(f.start < 9600))
  const quiet = new Float32Array(12000),
    reply = new Float32Array(24000).fill(0.3)
  g.play(quiet.slice(0, 4800))
  expect(g.events.filter((e) => e.cut)).toHaveLength(0)
  expect(g.events.some((e) => e.user)).toBeTrue()
  expect(g.play(reply).every((x) => x === 0)).toBeTrue()
  expect(g.events.filter((e) => e.cut)).toHaveLength(1)
  g.play(quiet.slice(0, 8000))
  expect(g.play(reply).every((x) => x === 0)).toBeTrue()
  g.play(quiet)
  expect(g.play(reply)).toEqual(reply)
})

test("quiet consonant survives the boundary with the original delay", () => {
  const g = createGate(48000, 80, () => 0)
  const speech = new Float32Array(9600).fill(0.1)
  g.play(speech)
  g.send({ interrupt: true })
  g.play(new Float32Array(14400))
  const start = speech.slice()
  start.fill(0.002, 0, 384)
  const result = g.play(start)
  expect(result.subarray(3840)).toEqual(start.subarray(0, start.length - 3840))
})

test("late answers from a stalled detector expire, fresh evidence restores the gate", () => {
  let stuck = true
  const g = createGate(48000, 0, (f) => (f.start >= 5760 && stuck ? null : Number(f.start >= 4800)))
  const audio = new Float32Array(24000).fill(0.23)
  const out = g.play(audio)
  expect(g.events.some((e) => e.status === "Unavailable")).toBeTrue()
  expect(g.events.filter((e) => e.reason === "Checking speech")).toHaveLength(1)
  expect(g.events.some((e) => e.cut)).toBeFalse()
  expect(out.slice(-4800)).toEqual(audio.slice(-4800))
  stuck = false
  // Return buffers held by the stalled worker with expired timestamps.
  for (let i = 12; i < 22; i++) {
    const data = {
      call: 1,
      generation: 1,
      epoch: 1,
      start: i * 480,
      end: (i + 1) * 480,
      score: 1,
      samples: new Float32Array(960),
    }
    g.port.onmessage({ data })
  }
  expect(g.events.some((e) => e.cut)).toBeFalse()
  g.play(audio)
  expect(g.events.filter((e) => e.cut)).toHaveLength(1)
  expect(g.events.filter((e) => e.status).at(-1)?.status).toBe("Ready")
})

test("speech remains interruptible with noise on the microphone and the reply in progress", () => {
  const stops: number[] = []
  for (const rate of [44100, 48000]) {
    const remote = clip(0, rate).slice(0, rate * 2)
    for (const db of [-40, -34, -28])
      for (let i = 0; i < 4; i++) {
        const voice = clip(i, rate),
          first = voice.findIndex((x) => Math.abs(x) > 0.01)
        const mic = noise(remote.length, db)
        for (let j = 0; j < rate * 0.25; j++) mic[rate + j] += voice[first + j] * 0.8
        const g = createGate(rate)
        const output = g.play(remote, mic)
        const cuts = g.events.filter((e) => e.cut)
        expect(cuts).toHaveLength(1)
        const fade = output.findLastIndex((x) => x !== 0)
        expect(fade - cuts[0].at).toBeLessThan(rate * 0.005)
        stops.push(((fade - rate) * 1000) / rate)
      }
  }
  const p95 = stops.sort((a, b) => a - b)[Math.ceil(stops.length * 0.95) - 1]
  expect(p95).toBeLessThanOrEqual(200)
  console.log("Simulated noisy interruptions", { attempts: stops.length, p95ms: p95.toFixed(1) })
})
