import assert from "node:assert/strict"
import type { Page } from "playwright"
import { liveVoice, offer, type LiveOffer } from "../../packages/protocol"
import { answerPeer, setupPeer } from "./peer"

declare global {
  interface Window {
    capture: {
      tracks: MediaStreamTrack[]
      requests: string[]
      caller?: RTCPeerConnection
      mode?: "deny" | "delay" | "fail"
      grant?: () => void
      frames: () => Promise<number>
    }
  }
}

export async function syntheticCapture(page: Page) {
  await setupPeer(page)
  await page.evaluate(() => {
    const devices = navigator.mediaDevices
    const mic = devices.getUserMedia.bind(devices)
    const capture: Window["capture"] = (window.capture = {
      tracks: [],
      requests: [],
      async frames() {
        const stats = await window.testPeer.pc.getStats()
        for (const row of stats.values())
          if (row.type === "inbound-rtp" && row.kind === "video") return row.framesDecoded ?? 0
        return 0
      },
    })
    const stream = async (kind: string, options?: MediaStreamConstraints) => {
      capture.requests.push(kind)
      if (options?.audio !== false || options.video !== true) throw Error("Unexpected media request")
      if (capture.mode === "deny") throw new DOMException("Cancelled", "NotAllowedError")
      if (capture.mode === "delay")
        await new Promise<void>((r) => {
          capture.grant = r
        })
      const canvas = document.createElement("canvas")
      canvas.width = 160
      canvas.height = 90
      const ctx = canvas.getContext("2d")!
      const media = canvas.captureStream(12)
      const track = media.getVideoTracks()[0]
      capture.tracks.push(track)
      const timer = setInterval(() => {
        if (track.readyState === "ended") return clearInterval(timer)
        ctx.fillStyle = kind === "camera" ? "#3475ad" : "#9d5732"
        ctx.fillRect(0, 0, 160, 90)
        ctx.fillStyle = "#fff"
        ctx.fillRect((performance.now() / 10) % 155, 12, 5, 60)
      }, 80)
      return media
    }
    devices.getUserMedia = (constraints) => {
      if (constraints?.video) return stream("camera", constraints)
      capture.requests.push("mic")
      return mic(constraints)
    }
    devices.getDisplayMedia = (constraints) => stream("screen", constraints)
    const add = RTCPeerConnection.prototype.addTransceiver
    RTCPeerConnection.prototype.addTransceiver = function (kind, init) {
      if (kind === "video") capture.caller = this
      return add.call(this, kind, init)
    }
    const replace = RTCRtpSender.prototype.replaceTrack
    RTCRtpSender.prototype.replaceTrack = function (track) {
      if (capture.mode === "fail" && track?.kind === "video") return Promise.reject(Error("Rejected"))
      return replace.call(this, track)
    }
  })
}

// Measure receipt independently of local playback. A manual cut should
// suppress playback and stale captions even while packets keep arriving.
async function sampleCall(page: Page, sharing: boolean) {
  const sample = await page.evaluate(async () => {
    const audio = async () => {
      const stats = await window.capture.caller!.getStats()
      for (const row of stats.values()) {
        if (row.type === "inbound-rtp" && row.kind === "audio")
          return {
            received: Number(row.packetsReceived),
            lost: Number(row.packetsLost),
            concealed: Number(row.concealedSamples),
          }
      }
      throw Error("No inbound audio")
    }
    const start = await audio()
    const initial = await window.capture.frames()
    const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
    const at = await frame()
    let prev = at
    const intervals: number[] = []
    while (prev - at < 3000) {
      const next = await frame()
      intervals.push(next - prev)
      prev = next
    }
    const end = await audio()
    intervals.sort((a, b) => a - b)
    const percentile = (q: number) => +intervals[Math.ceil(intervals.length * q) - 1].toFixed(1)
    return {
      videoFrames: (await window.capture.frames()) - initial,
      audioPackets: end.received - start.received,
      lostPackets: end.lost - start.lost,
      concealedSamples: end.concealed - start.concealed,
      frameP95ms: percentile(0.95),
      frameP99ms: percentile(0.99),
    }
  })
  console.log("Three seconds of incoming audio", { sharing, ...sample })
  assert(sample.audioPackets > 0)
  assert(sharing ? sample.videoFrames > 0 : sample.videoFrames === 0)
}

export async function visualTest(page: Page, url: string) {
  const calls: LiveOffer[] = []
  let reject = false
  let declineVideo = false
  let legacy = false
  await page.route("**/api/v1/capabilities?live=2", (r) =>
    r.fulfill({
      json: {
        liveAvailable: true,
        lookaheadMs: 80,
        defaultVoice: "echo",
        voicePreview: true,
        ...(!legacy && { videoInput: true, speechEagerness: true, voiceIds: liveVoice.options }),
      },
    }),
  )
  await page.route("**/api/v1/live/sessions", async (r) => {
    const call = offer.parse(r.request().postDataJSON())
    calls.push(call)
    if (reject) return r.fulfill({ status: 502, body: "" })
    const answerSdp = await answerPeer(page, call.offerSdp, declineVideo)
    await r.fulfill({ json: { sessionId: "in-process-" + calls.length, answerSdp } })
  })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const click = (name: string) => button(name).click()
  const camera = button("Share camera")
  const stop = button("Stop sharing")
  const ready = () => page.locator(".badge").filter({ hasText: "Listening" }).waitFor()
  const ended = () =>
    page.waitForFunction(() => window.capture.tracks.every((t) => t.readyState === "ended"))
  await page.goto(url)
  await syntheticCapture(page)
  await click("Live call")
  const picker = page.getByLabel("Live call voice")
  await picker.selectOption("senda")
  await page.getByLabel("Reply timing").selectOption("low")
  assert.equal(await camera.count(), 0)
  await click("Start call")
  await ready()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].voice, "senda")
  assert.equal(calls[0].speechEagerness, "low")
  assert.deepEqual(await page.evaluate(() => window.capture.requests), ["mic"])
  const h264 = await page.evaluate(() =>
    RTCRtpSender.getCapabilities("video")?.codecs.some((c) => c.mimeType === "video/H264"),
  )
  if (!h264) {
    assert(!calls[0].offerSdp.includes("m=video"))
    assert.equal(await camera.count(), 0)
    await click("End call")
    console.log("H.264 unavailable, verified audio-only negotiation")
    return
  }
  assert(calls[0].offerSdp.includes("m=video"))
  await page.getByLabel("Reply timing for next call").selectOption("high")
  await page.getByText(/This call uses Patient/).waitFor()
  await page.evaluate(() => {
    window.testPeer.remote.gain.value = 0.15
  })
  await page.locator(".badge").filter({ hasText: "Speaking" }).waitFor()
  assert.equal(await page.evaluate(() => window.capture.frames()), 0)
  await camera.press("Enter")
  await page.getByText("Sharing camera", { exact: true }).waitFor()
  await page.waitForFunction(async () => (await window.capture.frames()) >= 2)
  await page.waitForFunction(() => document.querySelector("video")?.videoWidth === 160)
  await click("Captions")
  await page.evaluate(() =>
    window.testPeer.data!.send(
      JSON.stringify({
        type: "session.output_transcript.delta",
        delta: "Look at the page",
        start_ms: 0,
        end_ms: 100,
      }),
    ),
  )
  const transcript = page.locator(".transcript")
  await transcript.getByText("Look at the page").waitFor()
  await click("Mute")
  await page.getByText("Microphone muted").waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await stop.press("Enter")
  await ended()
  await page.waitForTimeout(500)
  const count = await page.evaluate(() => window.capture.frames())
  await page.waitForTimeout(350)
  assert.equal(await page.evaluate(() => window.capture.frames()), count)
  await click("Unmute")
  await page.setViewportSize({ width: 1250, height: 840 })
  await sampleCall(page, false)
  await click("Share screen")
  await page.waitForFunction(async (n) => (await window.capture.frames()) >= n + 2, count)
  await page.waitForFunction(() => document.querySelector("video")?.readyState === 4)
  assert.equal(await page.locator(".badge").innerText(), "Speaking")
  assert.equal(calls.length, 1)
  await sampleCall(page, true)
  await click("Stop speaking")
  await page.locator(".badge").filter({ hasText: "Interrupted" }).waitFor()
  await page.evaluate(() => {
    window.testPeer.data!.send(
      JSON.stringify({
        type: "session.output_transcript.delta",
        delta: "STALE",
        start_ms: 100,
        end_ms: 300,
      }),
    )
    window.testPeer.remote.gain.value = 0
  })
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    window.testPeer.remote.gain.value = 0.15
  })
  await page.locator(".badge").filter({ hasText: "Speaking" }).waitFor()
  assert((await transcript.innerText()).includes("Look at the page"))
  assert(!(await transcript.innerText()).includes("STALE"))
  assert.equal(await page.locator(".share-bar video").count(), 1)
  await page.evaluate(() => {
    window.testPeer.rejectUpdate = true
    window.capture.tracks.at(-1)!.dispatchEvent(new Event("ended"))
  })
  await ended()
  await page.getByText(/may refer to an earlier view/).waitFor()
  const updates = await page.evaluate(() => window.testPeer.updates)
  assert.equal(new Set(updates.map((e) => e.event_id)).size, 4)
  assert(updates.every((e) => e.delegation_id === null))
  assert(updates[0].content.includes("camera") && updates[2].content.includes("screen"))
  assert(updates[1].content.includes("history") && updates[3].content.includes("history"))
  for (const mode of ["deny", "fail"] as const) {
    await page.evaluate((m) => {
      window.capture.mode = m
    }, mode)
    await click(mode === "deny" ? "Share screen" : "Share camera")
    await page.getByText(/Could not share/).waitFor()
    await ended()
  }
  await page.evaluate(() => {
    window.capture.mode = undefined
  })
  for (let i = 0; i < 10; i++) {
    await click("Share camera")
    await stop.click()
    await ended()
  }
  await page.evaluate(() => {
    window.capture.mode = "delay"
  })
  await click("Share screen")
  await page.waitForFunction(() => !!window.capture.grant)
  await click("End call")
  assert.equal(calls.length, 1)
  reject = true
  await click("Start call")
  await button("Retry with audio only").waitFor()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].speechEagerness, "high")
  reject = false
  await click("Retry with audio only")
  await ready()
  assert.equal(calls.length, 3)
  assert(!calls[2].offerSdp.includes("m=video"))
  assert.equal(await camera.count(), 0)
  // The old call's picker resolves after another call is already online.
  await page.evaluate(() => window.capture.grant!())
  await ended()
  assert.equal(await page.locator(".share-bar").count(), 0)
  await click("End call")
  declineVideo = true
  await page.getByLabel("Reply timing").selectOption("medium")
  await click("Start call")
  await ready()
  assert(calls[3].offerSdp.includes("m=video"))
  assert(!("speechEagerness" in calls[3]))
  assert.equal(await camera.count(), 0)
  await click("End call")
  declineVideo = false
  await page.evaluate(() => {
    const capabilities = RTCRtpSender.getCapabilities.bind(RTCRtpSender)
    RTCRtpSender.getCapabilities = (kind) => {
      const caps = capabilities(kind)
      if (caps) caps.codecs = caps.codecs.filter((c) => c.mimeType !== "video/H264")
      return caps
    }
  })
  await click("Start call")
  await ready()
  assert(!calls[4].offerSdp.includes("m=video"))
  assert.equal(await camera.count(), 0)
  await click("End call")
  legacy = true
  await click("Live call")
  await page.getByText(/saved voice is unavailable/).waitFor()
  assert.equal(await picker.inputValue(), "")
  assert.equal(await page.getByLabel("Reply timing").count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem("assemblavatar.liveVoice")), "senda")
  console.log(
    "H.264 camera and screen, privacy, readiness, timing, teardown and audio-only retry passed",
  )
}
