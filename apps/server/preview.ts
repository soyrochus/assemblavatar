import { maxPreviewBytes, previewRate, voiceInfo, type LiveVoice } from "@av/protocol"

// Bun supports HTTP headers on its server-side WebSocket constructor.
const Client = WebSocket as typeof WebSocket & {
  new (url: string, options: Bun.WebSocketOptions): WebSocket
}
export function connectPreview(key: string) {
  return new Client("wss://api.openai.com/v1/live/sessions", {
    headers: { Authorization: "Bearer " + key },
  })
}

// A primary Live WebSocket needs continuous audio input, even for an opening
// greeting. Send 40 ms of generated silence at a time, never browser audio.
const silence = JSON.stringify({
  type: "session.input_audio.append",
  audio: Buffer.alloc((previewRate * 2 * 40) / 1000).toString("base64"),
})

export function renderPreview(ws: WebSocket, model: string, voice: LiveVoice, signal: AbortSignal) {
  const { language } = voiceInfo(voice)
  const session = {
    model,
    store: false,
    delegation: { type: "client" },
    audio: { format: { type: "audio/pcm", rate: previewRate }, output: { voice } },
    input: [
      {
        role: "developer",
        type: "message",
        content: [
          {
            type: "input_text",
            text: `Greet the listener immediately in ${language}. Say the equivalent of “Hello! It's great to meet you. How are you today?” in that language, then pause and listen. No other speech.`,
          },
        ],
      },
    ],
  }
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const samples = new Uint8Array(maxPreviewBytes)
    let length = 0,
      lastSound = 0,
      finished = false
    let input: ReturnType<typeof setInterval> | undefined
    let quiet: ReturnType<typeof setTimeout> | undefined
    function finish(success = false) {
      if (finished) return
      finished = true
      clearInterval(input)
      clearTimeout(quiet)
      signal.removeEventListener("abort", cancel)
      if (success && lastSound >= previewRate * 2 * 0.25)
        resolve(samples.slice(0, Math.min(length, lastSound + previewRate * 2 * 0.12)))
      else reject(Error("NO_PREVIEW"))
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "session.close" }))
      ws.close()
    }
    const cancel = () => finish()
    if (signal.aborted) return cancel()
    signal.addEventListener("abort", cancel, { once: true })
    ws.onerror = cancel
    ws.onclose = cancel
    ws.onopen = () => {
      if (!finished) ws.send(JSON.stringify({ type: "session.start", session }))
    }
    ws.onmessage = ({ data }) => {
      if (finished) return
      try {
        const event = JSON.parse(data)
        if (event.type === "error" || event.type === "session.closed") return cancel()
        if (event.type === "session.started" && !input) {
          ws.send(silence)
          input = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send(silence)
          }, 40)
        }
        if (!input || event.type !== "session.output_audio.delta") return
        if (typeof event.delta !== "string" || event.delta.length > maxPreviewBytes * 2) return cancel()
        const chunk = Buffer.from(event.delta, "base64")
        if (chunk.length % 2 !== 0) return cancel()
        // Live has no end-of-utterance event. Trim leading silence and finish
        // after 650 ms of quiet, a gap in delivery, or six seconds of audio.
        for (let i = 0; i < chunk.length; i += 2) {
          if (Math.abs(chunk.readInt16LE(i)) > 180) lastSound = length + 2
          if (!lastSound) continue
          samples[length++] = chunk[i]
          samples[length++] = chunk[i + 1]
          if (length === maxPreviewBytes || length - lastSound > previewRate * 2 * 0.65)
            return finish(true)
        }
        if (lastSound) {
          clearTimeout(quiet)
          quiet = setTimeout(() => finish(true), 1000)
        }
      } catch {
        cancel()
      }
    }
  })
}
