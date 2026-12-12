import { Estimator } from "./estimator"
let estimator = new Estimator()
let id = -1,
  expected = -1
let window = new Float32Array(400)
self.onmessage = ({
  data: { epoch, start, rate, frames },
}: MessageEvent<{ epoch: number; start: number; rate: number; frames: Float32Array }>) => {
  if (epoch !== id || start !== expected) {
    estimator = new Estimator()
    window = new Float32Array(400)
    id = epoch
  }
  const poses = []
  const hop = Math.round(rate * 0.01)
  for (let pos = 0; pos + hop <= frames.length; pos += hop) {
    window.copyWithin(0, 160)
    for (let i = 0; i < 160; i++) window[240 + i] = frames[pos + Math.floor((i * hop) / 160)]
    poses.push(
      estimator.estimate(
        window,
        16000,
        Math.max(0, start + pos + hop - Math.round(0.0125 * rate)),
        epoch,
      ),
    )
  }
  expected = start + frames.length
  postMessage({ poses, frames }, { transfer: [frames.buffer] })
}
