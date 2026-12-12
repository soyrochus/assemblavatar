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
