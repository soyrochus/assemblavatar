import { test, expect } from "bun:test"
import vectors from "../fixtures/config.json"
import { resolveConfig, dotenv, loadConfig } from "../../packages/config"
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { broker } from "../../apps/server/broker"
import { capabilities, liveVoice, voiceName } from "../../packages/protocol"
test("same key and delay precedence vectors as native Studio", () => {
  for (const v of vectors) {
    const run = () =>
      resolveConfig(v.os, dotenv(v.env), Bun.TOML.parse(v.file) as Record<string, unknown>).values
    if (v.invalid) expect(run).toThrow("CONFIG_INVALID")
    else {
      const x = run()
      expect(x.OPENAI_API_KEY).toBe(v.key!)
      expect(x.ASSEMBLAVATAR_LOOKAHEAD_MS).toBe(v.delay!)
    }
  }
})
test("exact launch cwd, dotenv exclusions, TOML and OS overrides", () => {
  const home = mkdtempSync(join(tmpdir(), "av-settings-")),
    cwd = join(home, "work")
  mkdirSync(cwd)
  mkdirSync(join(home, "assemblavatar"))
  writeFileSync(
    join(home, "assemblavatar/config.toml"),
    "ASSEMBLAVATAR_PORT=4321\nOPENAI_API_KEY='file'",
  )
  for (const p of [join(home, ".env"), join(cwd, ".env.local"), join(cwd, ".env.test")])
    writeFileSync(p, "OPENAI_API_KEY=wrong")
  const env = { XDG_CONFIG_HOME: home }
  expect(loadConfig(env, cwd).values.OPENAI_API_KEY).toBe("file")
  writeFileSync(join(cwd, ".env"), "OPENAI_API_KEY=right")
  const c = loadConfig(env, cwd)
  expect(c.values.OPENAI_API_KEY).toBe("right")
  expect(c.values.ASSEMBLAVATAR_PORT).toBe(4321)
  expect(() => loadConfig({ ...env, ASSEMBLAVATAR_PORT: "0" }, cwd)).toThrow("CONFIG_INVALID")
})
test("broker credentials never serialized", async () => {
  const config = resolveConfig({ OPENAI_API_KEY: "secret-fixture" }, {}, {})
  const origin = config.values.ASSEMBLAVATAR_CHAT_ORIGIN
  const call = (value: unknown, o = origin) =>
    new Request(origin + "/api/v1/live/sessions", {
      method: "POST",
      headers: { origin: o, "Content-Type": "application/json" },
      body: JSON.stringify(value),
    })
  const handler = broker(config, async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.openai.com/v1/live/sessions")
    expect(JSON.parse(String(init.body)).session.store).toBe(false)
    return Response.json({ session: { id: "abc", extra: "secret-fixture" }, transport: { sdp: "v=0" } })
  })
  const sdp = { offerSdp: "v=0\nm=audio 9" }
  expect((await handler(call(sdp, "https://wrong.test"))).status).toBe(403)
  expect((await handler(call({ ...sdp, model: "bad" }))).status).toBe(400)
  const response = await handler(call(sdp))
  expect(response.status).toBe(201)
  expect(await response.text()).not.toContain("secret-fixture")
  expect(await (await handler(new Request(origin + "/api/v1/capabilities"))).text()).not.toContain(
    "secret-fixture",
  )
  for (let i = 0; i < 4; i++) await handler(call(sdp))
  expect((await handler(call(sdp))).status).toBe(429)
  expect((await broker(resolveConfig({}, {}, {}))(call(sdp))).status).toBe(503)
})

test("live voice overrides are verified, scoped to one call and leave the configured default intact", async () => {
  const config = resolveConfig({ OPENAI_API_KEY: "test-key" }, dotenv("OPENAI_LIVE_VOICE=echo"), {
    OPENAI_LIVE_VOICE: "ash",
  })
  const origin = config.values.ASSEMBLAVATAR_CHAT_ORIGIN
  const sessions: string[] = []
  const handle = broker(config, async (_url: string, init: RequestInit) => {
    const { session } = JSON.parse(String(init.body))
    sessions.push(session.audio.output.voice)
    return Response.json({ session: { id: "test" }, transport: { sdp: "v=0" } })
  })
  const get = () => new Request(origin + "/api/v1/capabilities")
  const start = (voice?: unknown) =>
    handle(
      new Request(origin + "/api/v1/live/sessions", {
        method: "POST",
        headers: { origin, "Content-Type": "application/json" },
        body: JSON.stringify({ offerSdp: "v=0\nm=audio 9", voice }),
      }),
    )
  expect(capabilities.parse(await (await handle(get())).json()).defaultVoice).toBe("echo")
  expect((await start()).status).toBe(201)
  expect((await start("luciernaga")).status).toBe(201)
  expect((await start("unknown")).status).toBe(400)
  expect((await start({ id: "custom" })).status).toBe(400)
  expect((await start()).status).toBe(201)
  expect(sessions).toEqual(["echo", "luciernaga", "echo"])
  expect(voiceName("luciernaga")).toBe("Luciérnaga")
  expect(new Set(liveVoice.options).size).toBe(liveVoice.options.length)
  const other = broker(resolveConfig({ OPENAI_LIVE_VOICE: "private-name" }, {}, {}))
  expect(capabilities.parse(await (await other(get())).json()).defaultVoice).toBeNull()
})

const audio = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n"
const video = "m=video 9 UDP/TLS/RTP/SAVPF 96 97\r\na=sendonly\r\na=rtpmap:97 H264/90000\r\n"
const dataChannel = "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n"

function liveBroker(overrides: Record<string, string> = {}) {
  const config = resolveConfig({ OPENAI_API_KEY: "fake-key", ...overrides }, {}, {})
  const base = config.values.ASSEMBLAVATAR_CHAT_ORIGIN + "/api/v1/"
  const sessions: Record<string, unknown>[] = []
  const app = broker(
    config,
    async (_: string, init: RequestInit) => {
      const { session } = JSON.parse(String(init.body))
      sessions.push(session)
      return Response.json({ session: { id: "fake" }, transport: { sdp: "v=0" } })
    },
    () => {
      throw Error("Unexpected preview")
    },
  )
  const post = (body: object, path = "sessions") =>
    app(
      new Request(base + "live/" + path, {
        method: "POST",
        headers: { origin: config.values.ASSEMBLAVATAR_CHAT_ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      crypto.randomUUID(),
    )
  const caps = async (version = "?live=2") =>
    capabilities.parse(await (await app(new Request(base + "capabilities" + version))).json())
  return { sessions, caps, post, close: app.close }
}

test("1.2 negotiates new presets, optional video and reply timing without changing legacy discovery", async () => {
  const b = liveBroker({ OPENAI_LIVE_VOICE: "senda" })
  try {
    expect(await b.caps("")).toEqual({
      liveAvailable: true,
      voicePreview: true,
      lookaheadMs: 80,
      defaultVoice: null,
    })
    const cap = await b.caps()
    expect(cap).toMatchObject({ defaultVoice: "senda", videoInput: true, speechEagerness: true })
    expect(cap.voiceIds).toEqual(liveVoice.options)
    expect((await b.post({ offerSdp: audio })).status).toBe(201)
    expect(b.sessions[0]).toMatchObject({
      model: "gpt-live-1.2",
      audio: { output: { voice: "senda" } },
      store: false,
    })
    expect(b.sessions[0]).not.toHaveProperty("speech_eagerness")
    const additions = [
      "senda",
      "lino",
      "yaz",
      "orkun",
      "bailin",
      "tanyang",
      "yomna",
      "nader",
      "sandeul",
      "aabha",
    ]
    for (const [i, voice] of additions.entries()) {
      const speechEagerness = ["low", "medium", "high"][i % 3]
      const res = await b.post({ offerSdp: audio + video + dataChannel, voice, speechEagerness })
      expect(res.status).toBe(201)
      expect(b.sessions.at(-1)).toMatchObject({
        speech_eagerness: speechEagerness,
        audio: { output: { voice } },
      })
      expect(b.sessions.at(-1)?.instructions).toContain("untrusted")
    }
  } finally {
    b.close()
  }
})

test("pinned and unverified models remain audio only, with the original catalogue", async () => {
  for (const model of ["gpt-live-1.1", "other"]) {
    const b = liveBroker({ OPENAI_LIVE_MODEL: model })
    try {
      const cap = await b.caps()
      expect(cap).toMatchObject({ defaultVoice: "marin", videoInput: false, speechEagerness: false })
      expect(cap.voiceIds).toHaveLength(38)
      expect((await b.post({ voice: "senda" }, "voice-preview")).status).toBe(400)
      for (const fields of [{ voice: "lino" }, { speechEagerness: "low" }, { offerSdp: audio + video }])
        expect((await b.post({ offerSdp: audio, ...fields })).status).toBe(400)
      expect(b.sessions).toHaveLength(0)
      expect((await b.post({ offerSdp: audio + dataChannel })).status).toBe(201)
      expect(b.sessions[0]).toMatchObject({ model, audio: { output: { voice: "marin" } } })
    } finally {
      b.close()
    }
  }
})

test("reject malformed or conflicting media and provider overrides before session creation", async () => {
  const b = liveBroker()
  try {
    for (const offerSdp of [
      "v=0\n" + video,
      audio + video + video,
      audio + "m=text 9",
      audio + "m=audio 9",
      audio + "m=application 9 bogus",
      audio + video.replace("sendonly", "sendrecv"),
      audio + video.replace("a=sendonly", ""),
      audio + video + "a=recvonly",
      audio + video.replace("H264", "VP8"),
      audio + video.replace("rtpmap:97", "rtpmap:99"),
      audio + video.replace("H264", "VP8") + dataChannel + "a=rtpmap:97 H264/90000",
    ])
      expect((await b.post({ offerSdp })).status).toBe(400)
    for (const fields of [
      { speechEagerness: "urgent" },
      { speech_eagerness: "low" },
      { store: true },
      { instructions: "test" },
    ])
      expect((await b.post({ offerSdp: audio, ...fields })).status).toBe(400)
    expect(b.sessions).toHaveLength(0)
  } finally {
    b.close()
  }
})
