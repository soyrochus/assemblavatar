import { poses, type Avatar, type Channel } from "@av/avatar-format"
export type Speech = {
  epoch: number
  sample: number
  pose: readonly [number, number, number, number, number]
}
export type FrameInput = {
  epoch: number
  audibleSample: number | null
  sceneTimeMs: number
  expression: Float32Array
  reducedMotion: boolean
}
const clamp = (x: number, max = 1) => (Number.isFinite(x) ? Math.max(0, Math.min(x, max)) : 0)
export class AvatarRuntime {
  private frames: Speech[] = []
  private seed = 0
  private rate = 48000
  private ended = false
  private readonly values: Float32Array
  private readonly weights: Float32Array[]
  private readonly index: Partial<Record<Channel, number>> = {}
  private readonly rotation: [number, number, number, number] = [0, 0, 0, 1]
  epoch = -1
  gaps = 0
  constructor(public avatar: Avatar) {
    this.weights = avatar.counts.map((n) => new Float32Array(n))
    this.values = new Float32Array(avatar.controls.channels.length)
    avatar.controls.channels.forEach(({ id }, i) => {
      this.index[id] = i
    })
  }
  begin(epoch: number, sampleRateHz: number, seed = 1) {
    if (this.ended || epoch <= this.epoch) return
    this.epoch = epoch
    this.rate = sampleRateHz
    this.seed = seed
    this.frames = []
  }
  interrupt(epoch: number) {
    this.begin(epoch, this.rate, this.seed)
  }
  enqueue(samples: readonly Speech[]) {
    if (this.ended) return
    for (const item of samples) {
      if (
        item.epoch !== this.epoch ||
        !Number.isSafeInteger(item.sample) ||
        item.sample < 0 ||
        item.sample <= (this.frames.at(-1)?.sample ?? -1)
      )
        continue
      const sum = item.pose.reduce((a, b) => a + b, 0)
      const valid =
        sum > 0 && Number.isFinite(sum) && item.pose.length === 5 && item.pose.every((v) => v >= 0)
      if (!valid) this.gaps++
      this.frames.push({
        ...item,
        pose: valid ? (item.pose.map((v) => v / sum) as unknown as Speech["pose"]) : [1, 0, 0, 0, 0],
      })
      if (this.frames.length > 300) this.frames.shift()
    }
  }
  sample(input: FrameInput) {
    const { expression, sceneTimeMs: t } = input
    const { channels, speech } = this.avatar.controls
    const values = this.values,
      ids = this.index
    for (let i = 0; i < values.length; i++) values[i] = clamp(expression[i])
    const cursor = input.audibleSample
    if (!this.ended && input.epoch === this.epoch && cursor !== null) {
      let i = this.frames.length - 1
      while (i >= 0 && this.frames[i].sample > cursor) i--
      const a = this.frames[i],
        b = this.frames[i + 1]
      if (a) {
        const mix = b ? clamp((cursor - a.sample) / (b.sample - a.sample)) : 0
        const fade = b ? 1 : clamp(1 - (cursor - a.sample) / (0.06 * this.rate))
        const activity = (1 - a.pose[0] - (b ? mix * (b.pose[0] - a.pose[0]) : 0)) * fade
        for (const id of ["jawOpen", "lipClose", "lipRound", "lipSpread"] as const) {
          const index = ids[id]!
          let sum = 0
          for (let j = 1; j < 5; j++)
            sum += (a.pose[j] + (b ? mix * (b.pose[j] - a.pose[j]) : 0)) * speech[poses[j]][index]
          values[index] = values[index] * (1 - activity) + sum * fade
        }
      }
    }
    const closed = clamp(values[ids.lipClose!] / channels[ids.lipClose!].max)
    for (const id of ["jawOpen", "lipSpread", "lipRound", "smile"] as const)
      values[ids[id]!] *= 1 - closed
    const motion = input.reducedMotion ? 0 : 1
    const blink = clamp(1 - Math.abs(((t + 17 * this.seed) % 3980) - 2750) / 95) * motion
    for (const id of ["blinkL", "blinkR"] as const) values[ids[id]!] = Math.max(values[ids[id]!], blink)
    const gaze = Math.sin(t * 0.00078 + this.seed) * 0.21 * motion
    if (ids.gazeLeft !== undefined && ids.gazeRight !== undefined)
      values[ids[gaze > 0 ? "gazeLeft" : "gazeRight"]!] = Math.abs(gaze)
    for (const w of this.weights) w.fill(0)
    for (let i = 0; i < channels.length; i++) {
      const c = channels[i]
      for (const [mesh, idx, gain] of c.targets)
        this.weights[mesh][idx] = clamp(this.weights[mesh][idx] + clamp(values[i], c.max) * gain)
    }
    const r = this.rotation
    r[0] = motion * 0.009 * Math.cos(0.0019 * t)
    r[1] = motion * 0.024 * Math.sin(0.00087 * t + this.seed)
    r[2] = motion * 0.014 * Math.cos(0.00063 * t)
    r[3] = Math.sqrt(1 - r[0] ** 2 - r[1] ** 2 - r[2] ** 2)
    return { weights: this.weights, headRotation: r, values }
  }
  dispose() {
    this.ended = true
    this.frames = []
    this.epoch++
  }
}
