import type { AvatarRuntime, Speech } from "@av/runtime"
import gateUrl from "./worklet.js?url"
import Analyzer from "./analysis.ts?worker"
import Detector from "./detection.ts?worker"
import a from "./clip0.wav"
import b from "./clip1.wav"
import c from "./clip2.wav"
import d from "./clip3.wav"
export { default as clips } from "./clips.json"
export type Cue = "Speaking" | "Listening" | "Thinking" | "Interrupted" | "Idle"
import { OutputClock } from "./clock"
let nextCall = 0
type Decision = { time: number; duration: number; reason: string }
type Meter = { level: number; floor: number; score: number; reflected: boolean }
export class Player {
  private receiver?: HTMLAudioElement
  private worker?: Worker
  private detector?: Worker
  private microphone?: MediaStreamAudioSourceNode
  private detectorStatus = "Starting"
  private meter?: Meter
  private decisions: Decision[] = []
  private action = "Normal volume"
  private blocked = false
  private gate?: AudioWorkletNode
  private ctx = new AudioContext()
  private clock = new OutputClock()
  private src?: AudioBufferSourceNode
  private volume: GainNode
  private epoch: number
  private speaking = false
  private start = 0
  private rate = 1
  private stopTimer?: ReturnType<typeof setTimeout>
  private done = false
  private activeUser = false
  private abort = new AbortController()
  constructor(
    private runtime: AvatarRuntime,
    private delay: number,
    private cue: (s: Cue) => void,
    private finish: () => void,
    private degraded?: (unavailable: boolean) => void,
  ) {
    this.epoch = runtime.epoch + 1
    this.volume = this.ctx.createGain()
    this.volume.connect(this.ctx.destination)
    runtime.begin(this.epoch, this.ctx.sampleRate)
  }
  get closed() {
    return this.done
  }
  get diagnostics() {
    return {
      status: this.detectorStatus,
      meter: this.meter,
      events: this.decisions,
      action: this.action,
    }
  }
  get duration() {
    return this.src?.buffer?.duration ?? 0
  }
  get elapsed() {
    return Math.max(0, (this.ctx.currentTime - this.start - this.delay / 1000) * this.rate)
  }
  get currentEpoch() {
    return this.epoch
  }
  get cursor() {
    const ts = this.ctx.getOutputTimestamp?.()
    const seconds =
      ts?.performanceTime && ts.contextTime !== undefined
        ? ts.contextTime + (performance.now() - ts.performanceTime) / 1000
        : Math.max(0, this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0.03))
    return this.clock.at(this.epoch, Math.round(seconds * this.ctx.sampleRate), this.ctx.sampleRate)
  }
  async init() {
    const ctx = this.ctx
    await ctx.resume()
    if (this.done) return
    await ctx.audioWorklet.addModule(gateUrl)
    if (this.done) return
    const worker = (this.worker = new Analyzer())
    const gate = (this.gate = new AudioWorkletNode(ctx, "av-gate", {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { delay: this.delay, epoch: this.epoch, call: ++nextCall },
    }))
    gate.connect(this.volume)
    gate.port.onmessage = ({ data }) => {
      if (this.done) return
      if (data.status) {
        this.detectorStatus = data.status
        this.degraded?.(data.status === "Unavailable")
        if (data.status !== "Ready") this.meter = undefined
        return
      }
      if (data.meter) {
        this.meter = data
        return
      }
      if (data.reason) {
        this.decisions = [data, ...this.decisions.slice(0, 19)]
        if (!this.blocked)
          this.action = data.reason === "Checking speech" ? "Volume lowered" : "Normal volume"
        return
      }
      if (data.resumed) {
        this.blocked = false
        this.action = "Normal volume"
        return
      }
      if (data.cut) {
        this.blocked = true
        this.action = "Waiting for a new reply"
        this.epoch = data.cut
        this.runtime.interrupt(this.epoch)
        this.speaking = false
        this.cue("Interrupted")
        if (this.activeUser) this.cue("Listening")
        return
      }
      if (data.epoch !== this.epoch) return
      if (data.frames) {
        worker.postMessage({ ...data, rate: ctx.sampleRate }, [data.frames.buffer])
        return
      }
      if (data.user !== undefined) {
        this.activeUser = data.user
        this.cue(data.user ? "Listening" : "Thinking")
        return
      }
      this.clock.update(data.epoch, data.end, data.sample, ctx.sampleRate)
      if (this.speaking !== data.speaking) {
        this.speaking = data.speaking
        if (!this.activeUser) this.cue(this.speaking ? "Speaking" : "Idle")
      }
    }
    worker.onmessage = ({ data }: { data: { poses: Speech[]; frames: Float32Array } }) => {
      if (this.done) return
      this.runtime.enqueue(data.poses)
      gate.port.postMessage({ recycle: data.frames }, [data.frames.buffer])
    }
    ctx.onstatechange = () => {
      if (!this.done && ctx.state === "suspended") this.finish()
    }
  }
  connect(track: MediaStreamTrack, mic = false) {
    if (this.done || !this.gate) return
    const stream = new MediaStream([track])
    if (mic) {
      this.microphone?.disconnect()
      this.detector?.terminate()
      this.microphone = this.ctx.createMediaStreamSource(stream)
      this.microphone.connect(this.gate, 0, 1)
      const failed = () => this.gate?.port.postMessage({ failed: true })
      try {
        const worker = (this.detector = new Detector())
        const { port1, port2 } = new MessageChannel()
        worker.onerror = worker.onmessageerror = () => {
          if (worker === this.detector && !this.done) {
            worker.terminate()
            failed()
          }
        }
        worker.postMessage(port1, [port1])
        this.gate.port.postMessage({ detector: port2 }, [port2])
      } catch {
        this.detector?.terminate()
        failed()
      }
    } else {
      // Chromium issue 40094084. Attach a silent sink to keep remote WebRTC decoding active.
      // Only the worklet path can reach the speakers.
      const sink = (this.receiver = new Audio())
      sink.muted = true
      sink.volume = 0
      sink.srcObject = stream
      void sink.play().catch(() => {})
      this.ctx.createMediaStreamSource(stream).connect(this.gate)
    }
  }
  mute(on: boolean) {
    this.gate?.port.postMessage({ mute: on })
  }
  interrupt() {
    this.gate?.port.postMessage({ interrupt: true })
  }
  setVolume(v: number) {
    this.volume.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01)
  }
  async play(index: number, offset = 0, speed = 1) {
    const req = await fetch([a, b, c, d][index], { signal: this.abort.signal })
    const buffer = await this.ctx.decodeAudioData(await req.arrayBuffer())
    this.playBuffer(buffer, offset, speed)
  }
  playPcm16(bytes: ArrayBuffer, sampleRate: number) {
    const pcm = new DataView(bytes)
    const buffer = this.ctx.createBuffer(1, bytes.byteLength / 2, sampleRate)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = pcm.getInt16(i * 2, true) / 32768
    this.playBuffer(buffer, 0, 1)
  }
  private playBuffer(buffer: AudioBuffer, offset: number, speed: number) {
    if (this.done || !this.gate) return
    const src = (this.src = this.ctx.createBufferSource())
    src.buffer = buffer
    src.playbackRate.value = speed
    this.rate = speed
    src.connect(this.gate)
    this.start = this.ctx.currentTime - offset / speed
    src.onended = () => {
      if (!this.done) this.stopTimer = setTimeout(() => this.finish(), this.delay + 100)
    }
    src.start(0, offset)
  }
  dispose() {
    if (this.done) return
    this.done = true
    clearTimeout(this.stopTimer)
    this.abort.abort()
    this.volume.gain.value = 0
    if (this.receiver) {
      this.receiver.pause()
      this.receiver.srcObject = null
    }
    this.src?.stop()
    this.gate?.disconnect()
    this.microphone?.disconnect()
    this.detector?.terminate()
    this.decisions = []
    this.meter = undefined
    this.worker?.terminate()
    this.runtime.interrupt(this.epoch + 1)
    void this.ctx.close()
  }
}
