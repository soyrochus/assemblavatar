import type { Speech } from "@av/runtime"
// Windowed narrow-band energy. Intended as a compact speech animation baseline.
export class Estimator {
  private floor = 0.002
  private prev = [1, 0, 0, 0, 0]
  private last = 0
  estimate(window: Float32Array, rate: number, sample: number, epoch: number): Speech {
    let rms = 0
    const bands = [180, 350, 525, 700, 950, 1250, 1700, 2200, 2700, 3400].map(
      (f) => 2 * Math.cos((2 * Math.PI * f) / rate),
    )
    const a = bands.map(() => 0),
      b = a.slice()
    for (let n = 0; n < window.length; n++) {
      const x = window[n]
      rms += x * x
      const v = x * (0.5 - 0.5 * Math.cos((Math.PI * 2 * n) / window.length))
      for (let i = 0; i < bands.length; i++) {
        const y = v + bands[i] * a[i] - b[i]
        b[i] = a[i]
        a[i] = y
      }
    }
    rms = Math.sqrt(rms / window.length)
    const e = bands.map((k, i) => Math.sqrt(Math.max(0, a[i] ** 2 + b[i] ** 2 - k * a[i] * b[i])))
    const low = e[0] + e[1],
      mid = e[2] + e[3] + e[4],
      high = e[5] + e[6] + e[7] + e[8] + e[9]
    if (rms < this.floor * 2) this.floor = Math.max(0.001, this.floor * 0.98 + rms * 0.02)
    const gain = Math.max(0, Math.min(1, (rms - this.floor * 1.6) * 17))
    const voiced = rms > 0.006
    const seal = (low > 2 * (mid + high) && rms < 0.05) || (!voiced && this.last > 0.04)
    const pose = [1 - gain, 0, 0, 0, 0]
    if (seal) {
      pose[0] = 0.05
      pose[1] = 0.95
    } else if (voiced) {
      const sum = low + mid + high + 0.00001
      const round = Math.min(0.91, (low + e[4]) / sum)
      const wide = Math.min(0.9, high / sum)
      pose[3] = round * gain
      pose[4] = wide * gain * (1 - round)
      pose[2] = gain - pose[3] - pose[4]
    }
    this.last = rms
    this.prev = this.prev.map((v, i) => v + (pose[i] - v) * (pose[i] > v ? 0.52 : 0.29))
    return { sample, epoch, pose: this.prev as unknown as Speech["pose"] }
  }
}
