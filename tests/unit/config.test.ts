import { test, expect } from "bun:test"
import vectors from "../fixtures/config.json"
import { resolveConfig, dotenv, loadConfig } from "../../packages/config"
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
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
  const { broker } = await import("../../apps/server/broker")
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
