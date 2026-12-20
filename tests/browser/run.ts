import { agentTest } from "./agent"
import { testPortrait } from "./portrait"
import { voiceTest } from "./peer"
import { visualTest } from "./sharing"
import { chromium, type Page } from "playwright"
import { strict as assert } from "node:assert"
import { join } from "node:path"
import { existsSync } from "node:fs"
import { decode, encode, inspect } from "../../packages/avatar-format"
const fallback = join(process.env.HOME ?? "", ".cache/ms-playwright")
const executablePath =
  process.env.CHROMIUM_PATH ||
  (!existsSync(chromium.executablePath()) && existsSync(fallback)
    ? Array.from(
        new Bun.Glob("chromium-*/chrome-linux64/chrome").scanSync({ cwd: fallback, absolute: true }),
      )
        .sort()
        .at(-1)
    : undefined)
const errors: string[] = []
function staticServer(root: string) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(r) {
      const path = new URL(r.url).pathname
      if (path === "/api/v1/capabilities")
        return Response.json({ lookaheadMs: 80, liveAvailable: false })
      if (!/^\/[A-Za-z0-9._/-]*$/.test(path) || path.includes(".."))
        return new Response("", { status: 404 })
      const file = Bun.file("apps/" + root + "/dist" + (path === "/" ? "/index.html" : path))
      if (!(await file.exists())) return new Response("", { status: 404 })
      return new Response(file)
    },
  })
}
const studio = staticServer("studio"),
  chat = staticServer("chat")
const browser = await chromium.launch({
  executablePath,
  // Both WebRTC peers live in this browser. Keep ICE functional on hosts
  // where multicast DNS cannot resolve the browser's own local candidates.
  args: [
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--allow-loopback-in-peer-connection",
    "--use-fake-device-for-media-stream",
  ],
})
function observe(p: Page) {
  p.on("console", (m) => {
    if (m.type() !== "debug") console.log(m.text().slice(0, 200))
  })
  p.on("pageerror", (e) => errors.push(e.message))
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== "127.0.0.1")
      errors.push("Network leak")
  })
  p.setDefaultTimeout(15000)
}
try {
  const visual = await browser.newPage({ viewport: { width: 360, height: 800 } })
  observe(visual)
  await visualTest(visual, chat.url.toString())
  await visual.close()
  const s = await browser.newPage({ viewport: { width: 1360, height: 840 } })
  observe(s)
  const click = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click()
  await s.goto(studio.url.toString())
  await click(s, "Try demo")
  await click(s, "Smile")
  assert.equal(await s.getByLabel("smile percentage").inputValue(), "83")
  await s.getByLabel("Public alias").fill("Nora")
  await s.getByLabel("smile percentage").fill("66")
  await click(s, "Preview speech")
  await s.getByRole("button", { name: "Pause speech" }).waitFor()
  await s.waitForTimeout(500)
  await click(s, "Pause speech")
  await click(s, "Export avatar")
  for (const cb of await s.getByRole("dialog").getByRole("checkbox").all()) await cb.check()
  const download = s.waitForEvent("download")
  await click(s, "Save .avatar")
  const file = await download
  const path = await file.path()
  const bytes = Buffer.from(await Bun.file(path).arrayBuffer())
  const rig = await decode(bytes)
  assert.equal(rig.name, "Nora")
  assert.equal(rig.controls.presets.Smile[4], 0.66)
  await s.close()
  console.log("Studio playback, calibration and export passed")
  const c = await browser.newPage({ viewport: { width: 360, height: 800 } })
  observe(c)
  await c.goto(chat.url.toString())
  await c.getByText("Mira", { exact: true }).waitFor()
  await c.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".pill")!.disabled)
  const f = c.locator("input[type=file]")
  await c.context().setOffline(true)
  await f.setInputFiles({ name: "new.avatar", buffer: bytes, mimeType: "application/octet-stream" })
  await c.getByText("Nora", { exact: true }).waitFor()
  await f.setInputFiles({
    name: "bad.avatar",
    buffer: bytes.subarray(0, 200),
    mimeType: "application/octet-stream",
  })
  await c.getByRole("alert").waitFor()
  assert.equal(await c.locator("h1").textContent(), "Nora")
  // Structurally valid archive with degenerate geometry. Rejection happens on
  // scene preparation, after the archive, checksum and binding checks pass.
  const empty = structuredClone(rig)
  empty.name = "Invalid"
  const g = inspect(empty.glb).json
  const start = 28 + new DataView(empty.glb.buffer, empty.glb.byteOffset).getUint32(12, true)
  for (const mesh of g.meshes)
    for (const p of mesh.primitives) {
      const b = g.bufferViews[g.accessors[p.attributes.POSITION].bufferView]
      const off = start + (b.byteOffset ?? 0)
      empty.glb.fill(0, off, off + b.byteLength)
    }
  await c.locator(".alert button").click()
  await f.setInputFiles({
    name: "empty.avatar",
    buffer: Buffer.from(await encode(empty)),
    mimeType: "application/octet-stream",
  })
  await c.getByRole("alert").waitFor()
  assert.equal(await c.locator("h1").textContent(), "Nora")
  assert.equal(await c.locator(".fault").count(), 0)
  assert.equal(await c.evaluate(() => document.documentElement.scrollWidth), 360)
  await c.context().setOffline(false)
  await click(c, "Captions")
  await click(c, "Play demo")
  await c.getByText("Speaking", { exact: true }).waitFor()
  await c.locator(".subtitles").waitFor()
  await c.locator(".question").nth(1).click()
  await c.getByText("Speaking", { exact: true }).waitFor()
  await click(c, "Stop demo")
  await c.waitForTimeout(450)
  assert.equal(await c.locator(".badge").innerText(), "Preview")
  await click(c, "Live call")
  assert(await c.getByRole("button", { name: "Start call" }).isDisabled())
  console.log(
    "Fresh offline import, invalid archive, mobile viewport, demo interruption, captions and teardown passed",
  )
  await voiceTest(c)
  await agentTest(c)
  await testPortrait(browser, observe, studio.url.toString(), chat.url.toString())
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  chat.stop()
  studio.stop()
}
