import vm from "node:vm"
import type { Hop } from "../../packages/audio/detector"
import { strict as assert } from "node:assert"
import { OutputClock } from "../../packages/audio/clock"
// Exercise the actual worklet using synthetic input. No sound device or provider.
type Event = { epoch: number; end: number; sample: number; cut?: number; frames?: Float32Array }
type Gate = {
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
  port: { onmessage: (e: unknown) => void }
}
const code = await Bun.file("packages/audio/worklet.js").text()
const results = []
for (const sampleRate of [44100, 48000])
  for (const delay of [0, 40, 80, 100, 120]) {
    const clock = new OutputClock()
    let gate: Gate,
      epoch = 1,
      cuts = 0,
      stale = 0,
      first = -1,
      frames = 0
    const costs: number[] = []
    const context = vm.createContext({
      sampleRate,
      currentFrame: 0,
      Float32Array,
      AudioWorkletProcessor: class {
        port = {
          postMessage: (event: Event) => {
            if (event.frames) {
              gate.port.onmessage({ data: { recycle: event.frames } })
              return
            }
            if (event.cut) {
              epoch = event.cut
              cuts++
              return
            }
            if (event.end) clock.update(epoch, event.end, event.sample, sampleRate)
          },
        }
      },
      registerProcessor: (_: string, klass: new (opts: unknown) => Gate) => {
        gate = new klass({ processorOptions: { delay, epoch } })
      },
    })
    vm.runInContext(code, context)
    // Inject labelled decisions so timing tests do not train the detector to
    // regard a constant level as speech. Return each hop on the next block.
    const queued: Hop[] = []
    const detector = {
      postMessage: (frame: Hop) => queued.push(frame),
      onmessage(_message: { data: Hop & { score: number } }) {},
    }
    gate!.port.onmessage({ data: { detector } })
    const sizes = [64, 128, 256, 128].map((n) => ({
      remote: new Float32Array(n),
      mic: new Float32Array(n),
      out: new Float32Array(n),
    }))
    // Five minutes of audio per setting, in three-second cycles. Continuous old
    // output after local onset, followed by a quiet boundary and a different reply.
    for (let i = 0; frames < sampleRate * 300; i++) {
      const { remote, mic, out } = sizes[i % 4],
        phase = (frames % (sampleRate * 3)) / sampleRate
      remote.fill(phase < 1.6 ? 0.12 : phase > 2.2 ? -0.18 : 0)
      out.fill(0)
      context.currentFrame = frames
      const before = performance.now()
      while (queued.length) {
        const data = queued.shift()!
        const onset = (data.start % (sampleRate * 3)) / sampleRate
        detector.onmessage({ data: { ...data, score: Number(onset >= 1 && onset < 1.45) } })
      }
      gate!.process([[remote], [mic]], [[out]])
      costs.push(((performance.now() - before) * sampleRate) / out.length / 1000)
      if (first < 0 && out.some((x) => x !== 0)) first = frames + out.findIndex((x) => x !== 0)
      if (phase > 1.06 && phase < 2.1 && out.some((x) => x !== 0)) stale++
      frames += remote.length
    }
    assert.equal(cuts, 100)
    assert.equal(stale, 0)
    assert.equal(first, Math.round((sampleRate * delay) / 1000))
    costs.sort((a, b) => a - b)
    const pct = (p: number) => +(costs[Math.floor(costs.length * p)] * 100).toFixed(3)
    assert(pct(0.99) < 50)
    results.push({
      sampleRate,
      delay,
      cuts,
      stale,
      first,
      processingPercent: { median: pct(0.5), p95: pct(0.95), p99: pct(0.99), max: pct(0.999999) },
    })
  }
await Bun.write("reports/replay.json", JSON.stringify(results, null, 2))
console.log("Synthetic worklet, 300 s per configuration. Processing as a percentage of block duration.")
console.table(
  results.map(({ sampleRate, delay, cuts, stale, processingPercent }) => ({
    sampleRate,
    delay,
    cuts,
    stale,
    ...processingPercent,
  })),
)

// Simulate out-of-order task completions on the control thread while a busy
// console opens each large answer in turn. No audio samples enter that parser.
import { blocks, parsePacket } from "../../packages/protocol"
const panel = "### Launch\n\n1. Run the launcher.\n2. Choose a voice.\n\n".repeat(300)
const pending: string[] = []
const retained: ReturnType<typeof blocks>[] = []
const costs: number[] = []
let revision = 0,
  stale = 0
for (let n = 1; n <= 64; n++) {
  const packet = JSON.stringify({
    generation: 1,
    seq: n,
    type: "result.ready",
    taskId: "probe",
    revision: n,
    payload: {
      title: "Example",
      outcome: "answered",
      spokenSummary: "Launch both apps.",
      resultId: "result_" + n,
      webCount: 0,
      sourceCount: 0,
    },
  })
  if (n % 2) pending.push(packet)
  else
    for (const current of [packet, pending.shift()!]) {
      const begin = performance.now()
      const e = parsePacket(current)
      if (e.type !== "result.ready") throw Error()
      if (e.revision < revision) {
        stale++
        continue
      }
      revision = e.revision
      retained.push(blocks(panel))
      if (retained.length > 1) retained.shift()
      costs.push(performance.now() - begin)
    }
}
assert.equal(stale, 32)
assert.equal(retained.length, 1)
console.log(
  "Synthetic console parsing in Bun",
  Bun.version,
  process.platform,
  "· 32 results · 32 stale completions dropped · p95 ms",
  costs.sort((a, b) => a - b)[30].toFixed(2),
)

import { roomReplay } from "./room"
await roomReplay()
