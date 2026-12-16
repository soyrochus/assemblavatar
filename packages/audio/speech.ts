import { Estimator } from "./estimator"
export type ReplyFrames = { epoch: number; start: number; rate: number; frames: Float32Array }
export class SpeechAnalysis {
  private estimator = new Estimator()
  private id = -1
  private expected = -1
  private window = new Float32Array(400)
  process({ epoch, start, rate, frames }: ReplyFrames) {
    if (epoch !== this.id || start !== this.expected) {
      this.estimator = new Estimator()
      this.window = new Float32Array(400)
      this.id = epoch
    }
    const poses = []
    const hop = Math.round(rate * 0.01)
    for (let pos = 0; pos + hop <= frames.length; pos += hop) {
      this.window.copyWithin(0, 160)
      for (let i = 0; i < 160; i++) this.window[240 + i] = frames[pos + Math.floor((i * hop) / 160)]
      poses.push(
        this.estimator.estimate(
          this.window,
          16000,
          Math.max(0, start + pos + hop - Math.round(0.0125 * rate)),
          epoch,
        ),
      )
    }
    this.expected = start + frames.length
    return poses
  }
}
