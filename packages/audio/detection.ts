import { SpeechDetector, type Hop } from "./detector"

// A private channel per microphone connects this worker directly to the gate.
// No microphone samples traverse the application or its diagnostics.
self.onmessage = ({ data: port }: MessageEvent<MessagePort>) => {
  let detector = new SpeechDetector()
  port.onmessage = ({ data }: MessageEvent<Hop | "reset">) => {
    if (data === "reset") {
      detector = new SpeechDetector()
      return
    }
    const decision = detector.analyze(data)
    data.samples.fill(0)
    port.postMessage({ ...data, ...decision }, [data.samples.buffer])
  }
}
