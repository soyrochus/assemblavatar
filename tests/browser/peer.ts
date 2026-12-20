import type { Page } from "playwright"
import { strict as assert } from "node:assert"
declare global {
  interface Window {
    testPeer: {
      voice?: AudioBufferSourceNode
      destination: MediaStreamAudioDestinationNode
      stream: MediaStream
      remote: GainNode
      mic: GainNode
      pc: RTCPeerConnection
      data?: RTCDataChannel
      updates: { event_id: string; delegation_id: null; content: string }[]
      rejectUpdate?: boolean
    }
  }
}
export async function voiceTest(page: Page) {
  // Both ends are synthesized locally. No system microphone or provider is involved.
  const voices: (string | undefined)[] = []
  const previews: string[] = []
  await page.route("**/api/v1/capabilities?live=2", (route) =>
    route.fulfill({
      json: { lookaheadMs: 80, liveAvailable: true, defaultVoice: "echo", voicePreview: true },
    }),
  )
  await page.route("**/api/v1/live/voice-preview", async (route) => {
    const body = route.request().postDataJSON()
    assert.deepEqual(Object.keys(body), ["voice"])
    previews.push(body.voice)
    if (body.voice === "ash") return route.fulfill({ status: 429 })
    if (body.voice === "halo") await page.waitForTimeout(500)
    const samples = Int16Array.from({ length: 24000 }, (_, i) => 4800 * Math.sin(i * 0.1))
    await route.fulfill({ contentType: "audio/pcm", body: Buffer.from(samples.buffer) })
  })
  await page.route("**/api/v1/live/sessions", async (route) => {
    const { offerSdp, voice } = route.request().postDataJSON()
    voices.push(voice)
    const answerSdp = await answerPeer(page, offerSdp)
    await route.fulfill({ json: { sessionId: "in-process", answerSdp } })
  })
  await page.context().grantPermissions(["microphone"])
  await setupPeer(page)
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
  const status = async (name: string) => {
    try {
      await page.locator(".badge").filter({ hasText: name }).waitFor()
    } catch (error) {
      console.error(
        "Local peer status",
        await page.evaluate(() => ({
          badge: document.querySelector(".badge")?.textContent,
          error: document.querySelector(".alert")?.textContent,
          connection: window.testPeer?.pc.connectionState,
          ice: window.testPeer?.pc.iceConnectionState,
          channel: window.testPeer?.data?.readyState,
        })),
      )
      throw error
    }
  }
  await click("Demo")
  await click("Live call")
  const picker = page.getByRole("combobox", { name: "Live call voice" })
  await picker.getByText("Default · Echo").waitFor({ state: "attached" })
  assert.equal(await picker.inputValue(), "")
  assert.equal(await picker.locator("option[value=vesper]").innerText(), "Vesper · British · Masculine")
  assert.equal(await picker.locator("option[value=halo]").innerText(), "Halo · British · Feminine")
  await click("Preview voice")
  await page.getByRole("button", { name: "Stop preview" }).waitFor()
  await page.getByRole("button", { name: "Preview voice" }).waitFor()
  assert.deepEqual(previews, ["echo"])
  await picker.selectOption("ash")
  await click("Preview voice")
  await page.getByText(/Preview limit reached/).waitFor()
  await picker.selectOption("halo")
  const loading = page.waitForRequest("**/api/v1/live/voice-preview")
  await click("Preview voice")
  await loading
  await click("Cancel preview")
  await picker.selectOption("")
  await click("Settings")
  await page.getByRole("dialog").getByRole("button", { name: "Preview voice" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Stop preview" }).waitFor()
  await page.getByRole("dialog").getByRole("combobox").selectOption("cedar")
  await page.getByRole("dialog").getByRole("button", { name: "Preview voice" }).waitFor()
  await click("Close")
  assert.deepEqual(previews, ["echo", "ash", "halo"])
  assert.deepEqual(voices, [])
  assert(await page.evaluate(() => !window.testPeer))
  assert.equal(await picker.inputValue(), "cedar")
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await page.evaluate(() => {
    const accept = navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia = async () => {
      navigator.mediaDevices.getUserMedia = accept
      throw new DOMException("Denied by test", "NotAllowedError")
    }
  })
  await click("Start call")
  await page.getByText(/Allow microphone access/).waitFor()
  await status("Preview")
  await click("Start call")
  await status("Listening")
  assert.deepEqual(voices, ["cedar"])
  assert.equal(await page.getByRole("button", { name: "Preview voice" }).count(), 0)
  await page.getByRole("combobox", { name: "Voice for next call" }).selectOption("")
  await page.getByText("This call uses Cedar.").waitFor()
  await status("Listening")
  await page.evaluate(() => {
    window.testPeer.remote.gain.value = 0.18
  })
  await status("Speaking")
  await page.evaluate(() =>
    window.testPeer.data?.send(
      JSON.stringify({
        type: "session.output_transcript.delta",
        delta: "First reply",
        start_ms: 0,
        end_ms: 400,
      }),
    ),
  )
  await page.locator(".transcript").getByText("First reply", { exact: false }).waitFor()
  await page.evaluate(() => {
    window.testPeer.mic.gain.value = 0.23
  })
  // A loud pure tone is not a caller. Check the real worker and diagnostics,
  // then inject the licensed rehearsal speech into the simulated microphone.
  await page.waitForTimeout(380)
  assert.equal(await page.locator(".badge").innerText(), "Speaking")
  await click("Settings")
  await page.getByText("Microphone diagnostics").press("Enter")
  await page.locator(".mic-details").getByText("Ready", { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await click("Close")
  await page.evaluate(
    async (encoded) => {
      const p = window.testPeer
      p.mic.gain.value = 0
      const context = p.mic.context
      const voice = context.createBufferSource()
      voice.buffer = await context.decodeAudioData(
        Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)).buffer,
      )
      voice.connect(p.destination)
      voice.start()
      p.voice = voice
    },
    Buffer.from(await Bun.file("packages/audio/clip3.wav").arrayBuffer()).toString("base64"),
  )
  await status("Listening")
  await click("Mute")
  await page.waitForFunction(() => !window.testPeer.stream.getAudioTracks()[0].enabled)
  await status("Thinking")
  await click("Settings")
  await page.getByText("Microphone diagnostics").click()
  await page.locator(".mic-details").getByText("Muted", { exact: true }).waitFor()
  await page.locator(".mic-details li").filter({ hasText: "Speech confirmed" }).waitFor()
  await click("Close")
  await page.evaluate(() => {
    window.testPeer.mic.gain.value = 0
    window.testPeer.voice?.stop()
  })
  await click("Unmute")
  await page.waitForFunction(() => window.testPeer.stream.getAudioTracks()[0].enabled)
  await page.evaluate(() => {
    const p = window.testPeer
    p.data?.send(
      JSON.stringify({
        type: "session.output_transcript.delta",
        delta: "STALE",
        start_ms: 100,
        end_ms: 300,
      }),
    )
    p.remote.gain.value = 0
  })
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    window.testPeer.remote.gain.value = 0.19
  })
  await status("Speaking")
  assert(!(await page.locator(".transcript").innerText()).includes("STALE"))
  await click("Mute")
  await page.waitForFunction(() => !window.testPeer.stream.getAudioTracks()[0].enabled)
  await click("Unmute")
  await page.waitForFunction(() => window.testPeer.stream.getAudioTracks()[0].enabled)
  await click("End call")
  await page.waitForFunction(() => window.testPeer.stream.getAudioTracks()[0].readyState === "ended")
  await status("Preview")
  assert.equal(await picker.inputValue(), "")
  // Simulate a missing local detector. Playback and manual stop must survive.
  await page.evaluate(() => {
    const WorkerImpl = window.Worker
    window.Worker = class extends WorkerImpl {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (String(url).includes("detection-")) throw Error("Offline detector test")
        super(url, options)
      }
    }
  })
  await click("Start call")
  await status("Listening")
  await page.getByText(/Automatic interruption unavailable/).waitFor()
  await page.evaluate(() => {
    window.testPeer.remote.gain.value = 0.2
  })
  await status("Speaking")
  await click("Stop speaking")
  await status("Interrupted")
  assert.deepEqual(voices, ["cedar", undefined])
  await page.getByText("This call uses Echo.").waitFor()
  await page.evaluate(() => {
    window.testPeer.stream.getAudioTracks()[0].dispatchEvent(new Event("ended"))
  })
  await page.getByText(/microphone disconnected/).waitFor()
  await status("Preview")
  await page.waitForFunction(() => window.testPeer.stream.getAudioTracks()[0].readyState === "ended")
  await picker.selectOption("luciernaga")
  await page.reload()
  await click("Settings")
  assert.equal(await picker.inputValue(), "luciernaga")
  await picker.selectOption("")
  await page.reload()
  await click("Settings")
  assert.equal(await picker.inputValue(), "")
  console.log(
    "Voice selection, persistence, reset, WebRTC retry, interruption, stale captions, mute and device loss passed",
  )
}
export function answerPeer(page: Page, offerSdp: string, declineVideo = false) {
  return page.evaluate(
    async ({ sdp, declineVideo }) => {
      const pc = window.testPeer.pc
      await pc.setRemoteDescription({ type: "offer", sdp })
      const video = pc.getTransceivers().find((t) => t.receiver.track.kind === "video")
      if (video && declineVideo) video.direction = "inactive"
      else if (video) {
        const codecs = RTCRtpReceiver.getCapabilities("video")!.codecs
        video.setCodecPreferences(codecs.filter((c) => c.mimeType === "video/H264"))
      }
      await pc.setLocalDescription(await pc.createAnswer())
      if (pc.iceGatheringState !== "complete")
        await new Promise<void>((r) => {
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === "complete") r()
          }
        })
      return pc.localDescription?.sdp
    },
    { sdp: offerSdp, declineVideo },
  )
}
export async function setupPeer(page: Page) {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext()
      await context.resume()
      const makeTone = (freq: number) => {
        const destination = context.createMediaStreamDestination(),
          osc = context.createOscillator(),
          gain = context.createGain()
        gain.gain.value = 0
        osc.frequency.value = freq
        osc.connect(gain)
        gain.connect(destination)
        osc.start()
        return { gain, stream: destination.stream, destination }
      }
      const local = makeTone(230),
        reply = makeTone(550)
      const pc = new RTCPeerConnection()
      pc.addTrack(reply.stream.getAudioTracks()[0], reply.stream)
      window.testPeer = {
        updates: [],
        pc,
        destination: local.destination,
        mic: local.gain,
        remote: reply.gain,
        stream: local.stream,
      }
      pc.ondatachannel = ({ channel }) => {
        window.testPeer.data = channel
        const send = (type: string, client_event_id?: string) =>
          channel.send(JSON.stringify({ type, client_event_id }))
        const start = () => send("session.started")
        if (channel.readyState === "open") start()
        else channel.onopen = start
        channel.onmessage = ({ data }) => {
          const msg = JSON.parse(data)
          if (msg.type === "session.close") send("session.closed")
          else if (msg.type === "session.thinking.append") {
            window.testPeer.updates.push(msg)
            if (window.testPeer.rejectUpdate)
              channel.send(JSON.stringify({ type: "error", error: { client_event_id: msg.event_id } }))
            else send("session.thinking.appended", msg.event_id)
            window.testPeer.rejectUpdate = false
          } else send(msg.type + "d", msg.event_id)
        }
        channel.onclose = () => {
          pc.close()
          void context.close()
        }
      }
      return local.stream
    }
  })
}
