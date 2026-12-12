// Manual only. No human microphone, recording or retry. Project spend controls
// must be configured by the operator before granting this opt-in.
import { mkdtemp, writeFile, rm } from "node:fs/promises"
import { chromium } from "playwright"
import { loadConfig } from "../../packages/config"
import { parsePacket, reportBody, reportSources } from "../../packages/protocol"
import { broker } from "../../apps/server/broker"
import { adapter } from "../../apps/server/agent/openai"

if (
  process.env.AV_PAID_AGENT_SMOKE !== "accept-one-agent-call" ||
  process.env.AV_AGENT_BUDGET_CONFIRMED !== "yes"
)
  throw Error("Set a project budget and explicitly authorize the paid agent test. See README.")
const cfg = loadConfig()
if (!cfg.values.OPENAI_API_KEY || !cfg.values.ASSEMBLAVATAR_AGENT_PROFILES)
  throw Error("Requires an enabled agent and a configured key")
const voice = Bun.spawnSync(["/usr/bin/python3", "-I", "tests/agent/speech.py"], {
  env: { PATH: "/usr/bin:/bin" },
})
if (!voice.success || !voice.stdout.length) throw Error("Requires libespeak-ng.so.1")
const signal = AbortSignal.timeout(60000)
let requests = 0,
  runs = 0,
  calls = 0
const prepare = adapter(cfg.values, async (url, init) => {
  if (++requests > 3 || signal.aborted) throw Error("Request limit")
  return fetch(url, { ...init, signal: AbortSignal.any([signal, init.signal!]) })
})
const root = await mkdtemp("/tmp/av-agent-smoke-")
cfg.values.ASSEMBLAVATAR_CHAT_HISTORY_DAYS = 0
cfg.values.ASSEMBLAVATAR_WORKSPACE_ROOT = root
const handle = broker(
  cfg,
  async (url: string, init: RequestInit) => {
    if (++calls > 1 || signal.aborted) throw Error("Voice limit")
    return fetch(url, { ...init, signal: AbortSignal.any([signal, init.signal!]) })
  },
  undefined,
  {
    prepare: async (p, s) => {
      const h = await prepare(p, s)
      return {
        ...h,
        run: (job) => {
          if (++runs > 1) throw Error("Question limit")
          return h.run(job)
        },
      }
    },
  },
)
const origin = cfg.values.ASSEMBLAVATAR_CHAT_ORIGIN
let token = "",
  prefix = ""
async function post(path: string, body: unknown) {
  const response = await handle(
    new Request(origin + "/api/v1/agent/" + prefix + path, {
      method: "POST",
      signal,
      headers: { origin, authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  )
  if (!response.ok) throw Error("Broker returned " + response.status)
  return response
}
const env = { ...process.env }
delete env.OPENAI_API_KEY
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, env })
signal.addEventListener("abort", () => {
  handle.close()
  void browser.close()
})
try {
  const page = await browser.newPage()
  const offerSdp = await page.evaluate(async (wav) => {
    const pc = new RTCPeerConnection(),
      context = new AudioContext(),
      source = context.createBufferSource(),
      output = context.createMediaStreamDestination()
    source.buffer = await context.decodeAudioData(
      Uint8Array.from(atob(wav), (c) => c.charCodeAt(0)).buffer,
    )
    source.connect(output)
    pc.addTrack(output.stream.getAudioTracks()[0], output.stream)
    const channel = pc.createDataChannel("oai-events")
    const started = new Promise<void>((resolve, reject) => {
      channel.onmessage = (e) => {
        const type = JSON.parse(e.data).type
        if (type === "session.started") resolve()
        if (type === "error") reject(Error("Provider rejected negotiation"))
      }
    })
    Object.assign(window, {
      pc,
      started,
      speak: async () => {
        await started
        await context.resume()
        source.start(context.currentTime + 0.5)
      },
    })
    await pc.setLocalDescription(await pc.createOffer())
    if (pc.iceGatheringState !== "complete")
      await new Promise<void>((resolve) => {
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") resolve()
        }
      })
    return pc.localDescription!.sdp
  }, voice.stdout.toString("base64"))
  await writeFile(
    root + "/README.md",
    "To launch both web apps from the project directory, run ./start.sh --web.",
  )
  const { directory } = await (await post("directories", { path: "." })).json()
  const session = await (
    await post("sessions", {
      profileId: "agent",
      prompt: "Check the provided readme for launch instructions.",
      directory,
      mode: "live",
      requestId: crypto.randomUUID(),
    })
  ).json()
  token = session.token
  prefix = "sessions/" + session.id + "/"
  const events = (await post("events", { generation: 1, after: 0 })).body!.getReader()
  let verified = false
  for (;;) {
    const { done, value } = await events.read()
    if (done) throw Error("Session closed before completion")
    const e = parsePacket(new TextDecoder().decode(value))
    if (e.type === "session.ready") {
      const { answerSdp } = await (
        await post("live", { offerSdp, requestId: crypto.randomUUID() })
      ).json()
      await page.evaluate(
        (sdp) =>
          (window as unknown as { pc: RTCPeerConnection }).pc.setRemoteDescription({
            sdp,
            type: "answer",
          }),
        answerSdp,
      )
    }
    if (e.type === "live.attached")
      await page.evaluate(() => (window as unknown as { speak: () => Promise<void> }).speak())
    if (e.type === "task.failed" || e.type === "session.closed") throw Error(e.payload.code)
    if (e.type === "result.ready") {
      const q = { resultId: e.payload.resultId }
      const { panelMarkdown } = reportBody.parse(await (await post("result", q)).json())
      const { sources } = reportSources.parse(await (await post("sources", q)).json())
      if (
        verified ||
        !sources.some((s) => s.label === "README.md") ||
        !panelMarkdown.includes("--web") ||
        !e.payload.spokenSummary ||
        e.payload.spokenSummary.includes("--web")
      )
        throw Error("Evidence or speech check failed")
      verified = true
      await post("commands", {
        commandId: crypto.randomUUID(),
        type: "result.received",
        taskId: e.taskId,
        revision: e.revision,
        resultId: e.payload.resultId,
      })
    }
    if (e.type === "speech.skipped") throw Error("Summary not delivered")
    if (e.type === "speech.contextAccepted" && verified) {
      console.log(
        "One synthetic question and verified answer accepted by Live.",
        requests,
        "model requests.",
      )
      break
    }
  }
} finally {
  handle.close()
  await browser.close()
  await rm(root, { recursive: true, force: true })
}
