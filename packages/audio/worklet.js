// Audio render thread. A two-input node keeps VAD and the output gate on one clock.
class Gate extends AudioWorkletProcessor {
  constructor({ processorOptions: { delay, epoch } }) {
    super()
    this.delay = Math.round((sampleRate * delay) / 1000)
    this.ring = new Float32Array(Math.max(1, this.delay))
    this.pool = Array.from({ length: 6 }, () => new Float32Array(Math.round(sampleRate * 0.01) * 2))
    this.writing = this.pool.pop()
    this.epoch = epoch
    this.last = 0
    this.fade = 0
    this.muted = false
    this.hop = Math.round(sampleRate * 0.01)
    this.voiced = 0
    this.quiet = 0
    this.user = false
    this.micEnergy = 0
    this.micN = 0
    this.sent = 0
    this.cut(false)
    this.port.onmessage = ({ data: m }) => {
      if (m.recycle) this.pool.push(m.recycle)
      if (m.mute !== undefined) {
        this.muted = m.mute
        if (this.user) this.port.postMessage({ user: false, epoch: this.epoch })
        this.user = false
        this.voiced = 0
        this.micEnergy = 0
        this.micN = 0
        this.quiet = 0
      }
      if (m.interrupt) this.cut(true)
    }
  }
  cut(block) {
    this.n = 0
    this.k = 0
    this.ring.fill(0)
    this.block = block
    this.silence = 0
    this.ready = false
    this.speaking = false
    this.tail = 0
    this.loud = 0
    if (block) {
      this.fade = (sampleRate * 0.003) | 0
      this.port.postMessage({ cut: ++this.epoch })
    }
  }
  process(inputs, outputs) {
    const output = outputs[0][0],
      mic = inputs[1]?.[0],
      source = inputs[0]?.[0]
    if (!output) return true
    if (mic && !this.muted)
      for (let i = 0; i < mic.length; i++) {
        this.micEnergy += mic[i] * mic[i]
        if (++this.micN >= this.hop) {
          const loud = this.micEnergy > this.hop * 0.0008
          this.micEnergy = 0
          this.micN = 0
          this.voiced = ((this.voiced << 1) | Number(loud)) & 15
          this.quiet = loud ? 0 : this.quiet + 1
          // Bit mask of the 4-bit histories with at least three active hops.
          if (!this.user && (1 << this.voiced) & 0xe880) {
            this.user = true
            if (this.speaking || this.loud > 0) this.cut(true)
            this.port.postMessage({ user: true, epoch: this.epoch })
          }
          if (this.user && this.quiet > 22) {
            this.user = false
            this.port.postMessage({ user: false, epoch: this.epoch })
          }
        }
      }
    if (!source && !this.n) return true
    let energy = 0
    if (source) for (let i = 0; i < output.length; i++) energy += source[i] * source[i]
    const voiced = energy > 0.000032 * output.length
    if (this.block) {
      for (let i = 0; i < output.length && this.fade > 0; i++)
        output[i] = (this.last * --this.fade) / (sampleRate * 0.003)
      if (voiced && this.user) this.ready = false
      this.silence = voiced ? 0 : this.silence + output.length
      if (this.silence > sampleRate * 0.2) this.ready = true
      if (this.user || !this.ready || !voiced) return true
      this.block = false
    }
    if (this.user && voiced) {
      this.cut(true)
      return true
    }
    if (voiced) {
      this.loud = sampleRate * 0.075
    } else this.loud = Math.max(0, this.loud - output.length)
    let peak = 0
    for (let i = 0; i < output.length; i++) {
      const x = source?.[i] || 0,
        p = this.n % this.ring.length
      output[i] = this.delay ? this.ring[p] : x
      this.ring[p] = x
      peak = Math.max(peak, Math.abs(output[i]))
      if (this.writing) {
        this.writing[this.k++] = x
        if (this.k === this.writing.length) {
          this.port.postMessage(
            { frames: this.writing, start: this.n + 1 - this.k, epoch: this.epoch },
            [this.writing.buffer],
          )
          this.writing = this.pool.pop()
          this.k = 0
        }
      } else this.writing = this.pool.pop()
      this.n++
    }
    this.last = output[output.length - 1]
    this.tail = peak > 0.012 ? sampleRate * 0.28 : Math.max(0, this.tail - output.length)
    const active = this.tail > 0
    if (active !== this.speaking || this.sent <= 0) {
      this.sent = sampleRate * 0.02
      this.speaking = active
      this.port.postMessage({
        epoch: this.epoch,
        end: currentFrame + output.length,
        sample: this.n - this.delay,
        speaking: active,
        peak,
      })
    }
    this.sent -= output.length
    return true
  }
}
registerProcessor("av-gate", Gate)
