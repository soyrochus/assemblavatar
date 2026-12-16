import vm from "node:vm"
import { SpeechDetector, type Hop } from "../../packages/audio/detector"
import { readFileSync } from "node:fs"
const source = readFileSync("packages/audio/worklet.js", "utf8")

export function clip(index: number, rate: number) {
  const b = readFileSync("packages/audio/clip" + index + ".wav")
  const data = new Int16Array(b.buffer, b.byteOffset + 44, (b.byteLength - 44) / 2)
  const step = b.readUInt32LE(24) / rate
  return Float32Array.from({ length: Math.floor((data.length - 1) / step) }, (_, i) => {
    const p = i * step,
      j = Math.floor(p)
    return (data[j] + (data[j + 1] - data[j]) * (p - j)) / 32768
  })
}
export function noise(length: number, db = -28) {
  let s = 93
  return Float32Array.from({ length }, () => {
    s = (1664525 * s + 1013904223) >>> 0
    return (s / 2 ** 32 - 0.5) * Math.sqrt(12) * 10 ** (db / 20)
  })
}

type Event = {
  reason?: string
  duration?: number
  time?: number
  epoch?: number
  cut?: number
  user?: boolean
  status?: string
  score?: number
  floor?: number
  speaking?: boolean
  sample?: number
  end?: number
  frames?: Float32Array
  resumed?: boolean
}
type Node = {
  process(inputs: Float32Array[][], outputs: Float32Array[][]): void
  port: { onmessage(e: { data: unknown }): void }
}
type Decision = ReturnType<SpeechDetector["analyze"]>
export function createGate(rate: number, delay = 80, decide?: (frame: Hop) => number | null) {
  let gate!: Node
  const events: (Event & { at: number })[] = []
  const pending: (Hop & Decision)[] = []
  let detector = new SpeechDetector()
  const send = (data: unknown) => gate.port.onmessage({ data })
  const context = vm.createContext({
    currentFrame: 0,
    sampleRate: rate,
    Float32Array,
    AudioWorkletProcessor: class {
      port = {
        postMessage: (event: Event) => {
          if (event.frames) send({ recycle: event.frames })
          else events.push({ ...event, at: context.currentFrame })
        },
      }
    },
    registerProcessor(_: string, Klass: new (options: unknown) => Node) {
      gate = new Klass({ processorOptions: { call: 1, delay, epoch: 1 } })
    },
  })
  vm.runInContext(source, context)
  const port = {
    close() {},
    postMessage(frame: Hop | "reset") {
      if (frame === "reset") {
        detector = new SpeechDetector()
        return
      }
      const score = decide?.(frame)
      if (score === null) return
      const result =
        score === undefined
          ? detector.analyze(frame)
          : { level: -24, floor: -62, score, reflected: false }
      pending.push({ ...frame, ...result })
    },
    onmessage(_e: { data: unknown }) {},
  }
  send({ detector: port })
  function play(remote: Float32Array, mic?: Float32Array) {
    const out = new Float32Array(remote.length)
    for (let i = 0; i < out.length; i += 128) {
      for (const data of pending.splice(0)) port.onmessage({ data })
      const block = out.subarray(i, i + 128)
      gate.process([[remote.subarray(i, i + 128)], mic ? [mic.subarray(i, i + 128)] : []], [[block]])
      context.currentFrame += block.length
    }
    return out
  }
  return { play, events, send, port, pending }
}
