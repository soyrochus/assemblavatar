// Consecutive worklet reports may be coalesced only if they belong to the same
// affine time segment. Device gaps, fresh starts and cuts never map to old PCM.
export class OutputClock {
  private segments: { start: number; end: number; base: number }[] = []
  private epoch = -1
  update(epoch: number, end: number, sample: number, rate: number) {
    if (epoch < this.epoch) return
    if (epoch > this.epoch) {
      this.segments = []
      this.epoch = epoch
    }
    const last = this.segments.at(-1),
      base = end - sample
    if (last && end <= last.end) return
    if (last && last.base === base) last.end = end
    else this.segments.push({ start: Math.max(base, last?.end ?? 0), end, base })
    while (this.segments.length > 1 && this.segments[0].end < end - rate * 2) this.segments.shift()
  }
  at(epoch: number, frame: number, rate: number) {
    if (epoch !== this.epoch) return null
    for (let i = this.segments.length - 1; i >= 0; i--) {
      const s = this.segments[i]
      if (frame < s.start) continue
      if (frame > s.end && (i !== this.segments.length - 1 || frame - s.end > rate * 0.075)) return null
      const cursor = Math.min(frame, s.end) - s.base
      return cursor < 0 ? null : cursor
    }
    return null
  }
}
