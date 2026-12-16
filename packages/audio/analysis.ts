import { SpeechAnalysis, type ReplyFrames } from "./speech"
const analysis = new SpeechAnalysis()
self.onmessage = ({ data }: MessageEvent<ReplyFrames>) => {
  const poses = analysis.process(data)
  postMessage({ poses, frames: data.frames }, { transfer: [data.frames.buffer] })
}
