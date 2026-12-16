// Only the reply enters the animation pipeline. The microphone and a copy
// of the audible reply travel over a private port to the speech detector.
class Gate extends AudioWorkletProcessor {
  constructor({ processorOptions: { delay, epoch, call } }) {
    super()
    this.hop = Math.round(sampleRate * 0.01)
    this.delay = Math.round((sampleRate * delay) / 1000)
    this.ring = new Float32Array(Math.max(1, this.delay))
    this.onset = new Float32Array(Math.min(this.delay, this.hop))
    this.pool = Array.from({ length: 6 }, () => new Float32Array(this.hop * 2))
    this.writing = this.pool.pop()
    this.epoch = epoch
    this.call = call
    this.generation = 0
    this.last = 0
    this.fade = 0
    this.muted = false
    this.user = false
    this.sent = 0
    this.gain = 1
    this.dip = -1
    this.retry = 0
    this.nextMeter = 0
    this.status = "Starting"
    this.cut(false)
    this.port.onmessage = ({ data: m }) => {
      if (m.recycle) this.pool.push(m.recycle)
      if (m.detector) {
        this.detector?.close()
        const port = (this.detector = m.detector)
        this.buffers = Array.from({ length: 10 }, () => new Float32Array(2 * this.hop))
        this.captureBuffer = null
        port.onmessage = ({ data }) => {
          if (port !== this.detector) return
          if (data.samples) this.buffers.push(data.samples)
          this.decision(data)
        }
        this.reset()
      }
      if (m.failed) {
        this.detector?.close()
        this.detector = null
        this.reset()
      }
      if (m.mute !== undefined) {
        this.muted = m.mute
        this.reset()
      }
      if (m.interrupt && !this.block) this.cut(true, "Manual stop")
    }
  }
  reset() {
    this.generation++
    this.micN = 0
    this.captureBuffer?.fill(0)
    if (this.muted) this.detector?.postMessage("reset")
    this.until = currentFrame
    this.lastResult = currentFrame
    this.retry = 0
    this.release("Input reset")
    if (this.muted || !this.block) this.listen(false)
    this.availability(this.muted ? "Muted" : this.detector ? "Starting" : "Unavailable")
  }
  availability(status) {
    if (this.status === status) return
    this.status = status
    this.port.postMessage({ status })
  }
  listen(active) {
    if (active === this.user) return
    this.user = active
    this.port.postMessage({ user: active, epoch: this.epoch })
  }
  release(reason) {
    this.history = 0
    this.quiet = 0
    if (this.dip < 0) return
    this.event(reason)
    this.dip = -1
    this.retry = currentFrame + 30 * this.hop
  }
  event(reason) {
    this.port.postMessage({
      reason,
      time: currentFrame / sampleRate,
      duration: this.dip < 0 ? 0 : Math.round(((currentFrame - this.dip) * 1000) / sampleRate),
    })
  }
  decision(m) {
    if (
      this.muted ||
      m.call !== this.call ||
      m.generation !== this.generation ||
      m.epoch !== this.epoch ||
      m.start < this.until ||
      m.end !== m.start + this.hop ||
      m.end > currentFrame ||
      currentFrame - m.end > 6 * this.hop
    )
      return
    if (m.start !== this.until) this.release("Detector gap")
    this.until = m.end
    this.lastResult = currentFrame
    this.availability("Ready")
    if (currentFrame >= this.nextMeter) {
      this.port.postMessage({
        meter: true,
        level: m.level,
        floor: m.floor,
        score: m.score,
        reflected: m.reflected,
      })
      this.nextMeter = currentFrame + sampleRate / 5
    }
    if (this.user) {
      this.quiet = m.score < 0.32 ? this.quiet + 1 : 0
      if (this.quiet >= 23) {
        this.listen(false)
        this.release("Speech ended")
      }
      return
    }
    // Require four confident hops in six. Suspicion alone never signals a turn.
    this.history = ((this.history << 1) | Number(m.score >= 0.62)) & 63
    let count = 0
    for (let bits = this.history; bits; bits &= bits - 1) count++
    if (count >= 4 && this.history & 1) {
      if (!this.block && (this.speaking || this.loud > 0)) this.cut(true, "Speech confirmed")
      else this.release("Speech confirmed")
      this.listen(true)
    } else if (this.dip >= 0 && !(this.history & 3)) {
      this.release("Volume restored")
    } else if (this.dip < 0 && currentFrame >= this.retry && (this.history & 3) === 3 && this.speaking) {
      this.dip = currentFrame
      this.event("Checking speech")
    }
  }
  capture(mic, output) {
    if (!this.detector || this.muted) return
    if (currentFrame - this.lastResult > 10 * this.hop && this.status !== "Unavailable") {
      this.release("Detector timeout")
      if (!this.block) this.listen(false)
      this.availability("Unavailable")
    }
    const hop = this.hop
    for (let i = 0; i < output.length; i++) {
      const samples = (this.captureBuffer ??= this.buffers.pop())
      if (!samples) return
      samples[this.micN] = mic?.[i] ?? 0
      samples[hop + this.micN] = output[i]
      if (++this.micN === hop) {
        this.micN = 0
        this.captureBuffer = null
        const end = currentFrame + i + 1
        this.detector.postMessage(
          {
            call: this.call,
            generation: this.generation,
            epoch: this.epoch,
            start: end - hop,
            end,
            samples,
          },
          [samples.buffer],
        )
      }
    }
  }
  cut(block, reason) {
    this.n = 0
    this.k = 0
    this.ring.fill(0)
    this.block = block
    this.silence = 0
    this.ready = false
    this.leading = 0
    this.speaking = false
    this.tail = 0
    this.loud = 0
    if (block) {
      this.event(reason)
      this.dip = -1
      this.history = this.quiet = this.micN = 0
      this.until = currentFrame
      this.gain = 1
      this.fade = (sampleRate * 0.003) | 0
      this.port.postMessage({ cut: ++this.epoch })
    }
  }
  process(inputs, outputs) {
    const output = outputs[0][0]
    if (!output) return true
    if (this.dip >= 0 && currentFrame - this.dip >= 8 * this.hop) this.release("Volume restored")
    this.render(inputs[0]?.[0], output)
    this.capture(inputs[1]?.[0], output)
    return true
  }
  render(source, output) {
    if (!source && !this.n) return
    let energy = 0
    if (source) for (let i = 0; i < output.length; i++) energy += source[i] * source[i]
    const voiced = energy > 0.000032 * output.length
    if (this.block) {
      for (let i = 0; i < output.length && this.fade > 0; i++)
        output[i] = (this.last * --this.fade) / (sampleRate * 0.003)
      this.silence = voiced ? 0 : this.silence + output.length
      if (this.silence >= sampleRate * 0.2) this.ready = true
      if (this.user) {
        this.leading = 0
        if (voiced) this.ready = false
        return
      }
      if (!this.ready) return
      // Only retain quiet samples after the old turn has ended. A soft
      // consonant can precede the first voiced block of the new reply.
      if (!voiced) {
        if (this.onset.length) {
          for (let i = 0; i < output.length; i++)
            this.onset[this.leading++ % this.onset.length] = source?.[i] ?? 0
        }
        return
      }
      const count = Math.min(this.leading, this.onset.length)
      for (let i = 0; i < count; i++) {
        const x = this.onset[(this.leading - count + i) % this.onset.length]
        this.ring[this.n++] = x
        if (this.writing) this.writing[this.k++] = x
      }
      this.block = false
      this.port.postMessage({ resumed: true })
    }
    if (this.user && voiced) {
      this.cut(true, "Reply during speech")
      return
    }
    if (voiced) this.loud = this.delay + sampleRate * 0.075
    else this.loud = Math.max(0, this.loud - output.length)
    let peak = 0
    for (let i = 0; i < output.length; i++) {
      const x = source?.[i] || 0,
        p = this.n % this.ring.length
      const delayed = this.delay ? this.ring[p] : x
      this.ring[p] = x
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
      peak = Math.max(peak, Math.abs(delayed))
      if (this.dip >= 0) this.gain = Math.max(0.502, this.gain - 0.498 / this.hop)
      else if (this.gain < 1) this.gain = Math.min(1, this.gain + 0.498 / (3 * this.hop))
      output[i] = delayed * this.gain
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
  }
}
registerProcessor("av-gate", Gate)
