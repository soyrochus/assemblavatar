import { expect, test } from "bun:test"
import { broker } from "../../apps/server/broker"
import { renderPreview } from "../../apps/server/preview"
import { resolveConfig } from "../../packages/config"
import { liveVoice, maxPreviewBytes, previewRate, voiceInfo } from "../../packages/protocol"

test("the documented voice presentations are distinct from unspecified presets", () => {
  const voices = liveVoice.options.map(voiceInfo)
  expect(voices.filter((v) => v.presentation === "Feminine")).toHaveLength(21)
  expect(voices.filter((v) => v.presentation === "Masculine")).toHaveLength(17)
  expect(voices.filter((v) => !v.presentation)).toHaveLength(10)
  expect(voiceInfo("marin").label).toBe("Marin")
  expect(voiceInfo("vesper").label).toBe("Vesper · British · Masculine")
  expect(voiceInfo("luciernaga").label).toBe("Luciérnaga · Mexican · Feminine")
})

function fakeSocket() {
  const sent: string[] = []
  let closed = false
  const socket = {
    readyState: WebSocket.OPEN,
    send: (msg: string) => sent.push(msg),
    close: () => {
      closed = true
    },
  } as unknown as WebSocket
  const event = (type: string, pcm?: Buffer) =>
    socket.onmessage?.(
      new MessageEvent("message", {
        data: JSON.stringify({ type, delta: pcm?.toString("base64") }),
      }),
    )
  return {
    socket,
    sent,
    event,
    closed: () => closed,
    start() {
      socket.onopen?.(new Event("open"))
      event("session.started")
    },
  }
}

test("a preview accepts only a preset, sends silence, trims the greeting and closes", async () => {
  const config = resolveConfig({ OPENAI_API_KEY: "fake-key" }, {}, {})
  const origin = config.values.ASSEMBLAVATAR_CHAT_ORIGIN
  const fake = fakeSocket()
  let connections = 0
  const handle = broker(config, undefined, () => {
    connections++
    queueMicrotask(() => {
      fake.start()
      fake.event("session.output_audio.delta", Buffer.alloc(8000))
      fake.event("session.output_audio.delta", Buffer.alloc(previewRate, 7))
      fake.event("session.output_audio.delta", Buffer.alloc(2 * previewRate))
    })
    return fake.socket
  })
  const request = (value: unknown, from = origin) =>
    new Request(origin + "/api/v1/live/voice-preview", {
      method: "POST",
      headers: { origin: from, "Content-Type": "application/json" },
      body: JSON.stringify(value),
    })
  const data = { voice: "senda" }
  expect((await handle(request(data, "https://wrong.test"))).status).toBe(403)
  expect((await handle(request({ ...data, text: "override" }))).status).toBe(400)
  expect((await handle(request({ voice: "unknown" }))).status).toBe(400)
  expect((await broker(resolveConfig({}, {}, {}))(request(data))).status).toBe(503)
  expect(connections).toBe(0)
  const result = await handle(request(data))
  expect(result.status).toBe(200)
  expect(result.headers.get("content-type")).toBe("audio/pcm")
  expect(result.headers.get("cache-control")).toBe("no-store")
  const pcm = new Uint8Array(await result.arrayBuffer())
  expect(pcm.length).toBe(previewRate + 5760)
  expect(pcm[0]).toBe(7)
  expect(connections).toBe(1)
  const [start, silence, close] = fake.sent.map((s) => JSON.parse(s))
  expect(start.type).toBe("session.start")
  expect(start.session.model).toBe("gpt-live-1.2")
  expect(start.session.audio.output.voice).toBe("senda")
  expect(start.session.input[0].content[0].text).toContain("Spanish")
  expect(start.session.store).toBe(false)
  expect(silence.type).toBe("session.input_audio.append")
  expect(Buffer.from(silence.audio, "base64")).toEqual(Buffer.alloc(1920))
  expect(close.type).toBe("session.close")
  expect(fake.closed()).toBe(true)
})

test("voice preview closes on cancellation, bad audio and the sample limit", async () => {
  for (const reason of ["cancel", "odd", "limit"]) {
    const fake = fakeSocket()
    const controller = new AbortController()
    const result = renderPreview(fake.socket, "test", "echo", controller.signal)
    fake.start()
    if (reason === "cancel") controller.abort()
    else
      fake.event("session.output_audio.delta", Buffer.alloc(reason === "odd" ? 5 : maxPreviewBytes, 7))
    if (reason === "limit") expect(await result).toHaveLength(maxPreviewBytes)
    else await expect(result).rejects.toThrow("NO_PREVIEW")
    expect(fake.closed()).toBe(true)
  }
})
