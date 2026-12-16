// Original, fixed-coefficient speech detector. No training data or external weights.
// One 10 ms microphone hop followed by the corresponding mono speaker reference.
export type Hop = {
  call: number
  generation: number
  epoch: number
  start: number
  end: number
  samples: Float32Array
}
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const db = (energy: number) => 10 * Math.log10(Math.max(1e-10, energy))
const hop = 80
const size = hop * 3

// Decimate with a box filter to 8 kHz, keeping both streams exactly aligned.
function append(window: Float32Array, samples: Float32Array, offset: number) {
  window.copyWithin(0, hop)
  const stride = samples.length / (2 * hop)
  let i = offset
  for (let j = 0; j < hop; j++) {
    const end = offset + Math.round((j + 1) * stride)
    let sum = 0
    const n = end - i
    while (i < end) sum += samples[i++]
    window[window.length - hop + j] = sum / n
  }
}

// Residual echo after browser echo cancellation. Search the last 200 ms
// of actual playback. Sparse correlation keeps the search off the audio thread.
function echo(mic: Float32Array, speaker: Float32Array) {
  let power = 0
  for (let i = 0; i < size; i += 4) power += mic[i] ** 2
  for (let delay = 0; delay <= speaker.length - size; delay++) {
    let cross = 0,
      reference = 0
    for (let i = 0; i < size; i += 4) {
      const x = speaker[delay + i]
      cross += x * mic[i]
      reference += x * x
    }
    if (reference > 1e-6 && cross * cross > 0.55 * power * reference) return true
  }
  return false
}

// A voiced segment repeats at the pitch period and contains more than one
// harmonic. A pure sinusoid satisfies x[n-1]+x[n+1] = k*x[n] for constant k.
function voicing(x: Float32Array, detail: Float32Array) {
  let power = 0,
    adjacent = 0,
    sum = 0,
    cross = 0,
    peak = 0
  for (let i = 1; i < size - 1; i++) {
    const s = x[i - 1] + x[i + 1]
    power += x[i] ** 2
    adjacent += x[i] * x[i - 1]
    sum += s * s
    cross += x[i] * s
    peak = Math.max(peak, Math.abs(x[i]))
  }
  if (power < 1e-9 || peak * peak * size > 35 * power) return 0
  const tilt = adjacent / power
  if (tilt < 0.12 || tilt > 0.997) return 0
  const complexity = (sum - (cross * cross) / power) / power
  if (complexity < 0.001) return 0
  // Require periodic structure above the low hum of fans and mains.
  for (let i = 1; i < size; i++) detail[i] = x[i] - 0.9 * x[i - 1]
  let periodicity = 0
  for (let lag = 19; lag <= 114; lag++) {
    let a = 0,
      b = 0,
      ab = 0,
      high = 0,
      total = 0
    for (let i = lag; i < size; i++) {
      a += x[i] ** 2
      b += x[i - lag] ** 2
      ab += x[i] * x[i - lag]
      high += detail[i] * detail[i - lag]
      total += detail[i] ** 2 + detail[i - lag] ** 2
    }
    // Normalise symmetrically so a single attack or decay scores poorly.
    periodicity = Math.max(
      periodicity,
      Math.min((2 * high) / (total + 1e-12) + 0.12, (2 * ab) / (a + b + 1e-12)),
    )
  }
  return clamp((periodicity - 0.26) / 0.37) * clamp(complexity / 0.009)
}

export class SpeechDetector {
  private mic = new Float32Array(size)
  private detail = new Float32Array(size)
  private speaker = new Float32Array(size + 1600)
  private floor = -66
  private background = 0
  private warm = 0
  private generation = -1
  private call = -1
  private end = -1
  private epoch = -1

  analyze(frame: Hop) {
    const { call, generation, epoch, start, end, samples } = frame
    const reset = call !== this.call || generation !== this.generation || start !== this.end
    if (reset) {
      this.floor = -66
      this.background = 0
      this.speaker.fill(0)
    }
    if (reset || epoch !== this.epoch) {
      this.mic.fill(0)
      this.warm = 0
    }
    this.call = call
    this.generation = generation
    this.epoch = epoch
    this.end = end
    const n = samples.length / 2
    append(this.mic, samples, 0)
    append(this.speaker, samples, n)
    let rms = 0
    for (let i = 0; i < n; i++) rms += samples[i] ** 2
    const level = db(rms / n)
    const shape = ++this.warm < 3 || level < -72 ? 0 : voicing(this.mic, this.detail)
    const reflected = shape > 0.1 && echo(this.mic, this.speaker)
    // Prefer a clear level advantage over distant conversation. In a loud
    // room relax the required margin for a foreground voice with strong
    // harmonics. In quiet rooms the threshold follows the floor down.
    const margin = Math.max(4, Math.min(12, -28 - this.floor))
    const score = reflected ? 0 : shape * clamp((level - this.floor - margin + 3) / 5)
    // Never learn an isolated click or the caller as the new room level.
    if (shape < 0.1 && !reflected) {
      if (++this.background >= 8) {
        const delta = Math.max(-80, level) - this.floor
        this.floor += Math.min(0.65, (delta > 0 ? 0.035 : 0.12) * delta)
      }
    } else this.background = 0
    return { level, floor: this.floor, score, reflected }
  }
}
