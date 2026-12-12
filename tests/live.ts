import { loadConfig } from "../packages/config"
import { chromium } from "playwright"
import { broker } from "../apps/server/broker"
// Deliberately separate from CI. This checks negotiation with silent synthetic
// input only. Run the human call protocol separately with informed consent.
const config = loadConfig()
if (process.env.AV_PAID_SMOKE !== "accept-one-session" || !config.values.OPENAI_API_KEY)
  throw Error("Set a project budget and AV_PAID_SMOKE=accept-one-session to run one paid session")
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const watchdog = setTimeout(() => void browser.close(), 30000)
try {
  const page = await browser.newPage()
  const offerSdp = await page.evaluate(async () => {
    const pc = new RTCPeerConnection()
    pc.addTransceiver("audio", { direction: "sendrecv" })
    const dc = pc.createDataChannel("oai-events")
    Object.assign(window, { peer: pc, events: dc })
    await pc.setLocalDescription(await pc.createOffer())
    if (pc.iceGatheringState !== "complete")
      await new Promise<void>((r) => {
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") r()
        }
      })
    return pc.localDescription!.sdp
  })
  const origin = config.values.ASSEMBLAVATAR_CHAT_ORIGIN
  const res = await broker(config)(
    new Request(origin + "/api/v1/live/sessions", {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        "sec-fetch-site": "same-origin",
        "x-verified-subject": "live-smoke",
      },
      body: JSON.stringify({ offerSdp }),
    }),
  )
  if (!res.ok) throw Error("Session creation failed with HTTP " + res.status)
  const { answerSdp } = (await res.json()) as { answerSdp: string }
  await page.evaluate(async (sdp) => {
    const { peer, events } = window as unknown as { peer: RTCPeerConnection; events: RTCDataChannel }
    const done = new Promise<void>((resolve, reject) => {
      events.onmessage = (e) => {
        const event = JSON.parse(e.data)
        if (event.type === "session.started") events.send(JSON.stringify({ type: "session.close" }))
        if (event.type === "session.closed") resolve()
        if (event.type === "error") reject(Error("Provider error"))
      }
    })
    await peer.setRemoteDescription({ type: "answer", sdp })
    await done
    peer.close()
  }, answerSdp)
  console.log("One live session established and closed")
} finally {
  clearTimeout(watchdog)
  await browser.close()
}
