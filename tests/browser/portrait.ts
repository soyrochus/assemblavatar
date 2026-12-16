import type { Browser, Page } from "playwright"
import { strict as assert } from "node:assert"
import { decode, inspect, type Avatar } from "../../packages/avatar-format"
import { measureMotion } from "../fixtures/motion"
import { lipContact } from "../../apps/studio/contact"
import { innerTop, innerBottom } from "../../packages/renderer/lips"

// Check the exported geometry. Matching both the base and every target
// guarantees the rim stays attached even between poses during speech.
function checkMouth(avatar: Avatar) {
  const { glb, controls, counts } = avatar
  assert(lipContact(avatar)?.passed, "full closure while smiling")
  const { json: g } = inspect(glb)
  const [mouth, face] = g.meshes.map((m) => m.primitives[0])
  const view = new DataView(glb.buffer, glb.byteOffset)
  const bin = 28 + view.getUint32(12, true)
  function xyz(id: number, i: number) {
    const a = g.accessors[id],
      b = g.bufferViews[a.bufferView]
    const start = bin + (b.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * (b.byteStride ?? 12)
    return [0, 4, 8].map((k) => view.getFloat32(start + k, true))
  }
  assert.deepEqual(counts, [7, 7])
  for (const [i, channel] of controls.channels.entries()) {
    for (const mesh of [0, 1])
      assert(channel.targets.some(([m, target, gain]) => m === mesh && target === i && gain === 1))
  }
  const base = face.attributes.POSITION
  for (const [i, top] of innerTop.entries()) {
    const bottom = innerBottom[i]
    assert.deepEqual(xyz(base, top), xyz(base, bottom), "closed portrait at rest")
    for (let pose = -1; pose < counts[0]; pose++) {
      const m = pose < 0 ? mouth.attributes.POSITION : mouth.targets![pose].POSITION
      const f = pose < 0 ? base : face.targets![pose].POSITION
      for (const [rim, lip] of [
        [i, top],
        [16 * innerTop.length + i, bottom],
      ]) {
        const a = xyz(m, rim),
          b = xyz(f, lip)
        assert(
          a.every((x, k) => Math.abs(x - b[k]) < 1e-7),
          "detached mouth lining",
        )
      }
    }
  }
  function gap(target: number) {
    const id = face.targets![target].POSITION
    return (xyz(id, 13)[1] - xyz(id, 14)[1]) * 10
  }
  for (const [open, , round] of [controls.speech.open, controls.speech.round]) {
    const ref = 0.191 * open + 0.104 * round
    assert(Math.abs(gap(0) * open + gap(2) * round - ref) <= 0.1 * ref)
  }
  measureMotion(avatar, gap(0), gap(2))
}

export async function testPortrait(
  browser: Browser,
  observe: (page: Page) => void,
  studio: string,
  chat: string,
) {
  const page = await browser.newPage()
  observe(page)
  const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click()
  // The fictional contact sheet provides neutral and smiling references.
  // It never enters the app distribution.
  const source = (await Bun.file("specs/docs/Assemblavatar.html").text()).match(
    /data:image\/png;base64,[a-zA-Z0-9+/=]+/,
  )![0]
  const [portrait, smile] = await page.evaluate(async (src) => {
    const i = new Image()
    i.src = src
    await i.decode()
    const c = document.createElement("canvas")
    c.width = c.height = 512
    return [0, 2].map((column) => {
      c.getContext("2d")!.drawImage(i, -column * c.width, 0)
      return c.toDataURL().split(",")[1]
    })
  }, source)
  const file = {
    name: "private-original.png",
    mimeType: "image/png",
    buffer: Buffer.from(portrait, "base64"),
  }
  await page.goto(studio)
  await page.getByLabel("Import photos").setInputFiles(file)
  await click(page, "I have permission · Import")
  await click(page, "Create 3D avatar")
  await click(page, "Smile")
  await page.getByLabel("Public alias").fill("Portrait")
  await click(page, "Export avatar")
  for (const cb of await page.getByRole("dialog").getByRole("checkbox").all()) await cb.check()
  const download = page.waitForEvent("download")
  await click(page, "Save .avatar")
  const data = Buffer.from(await Bun.file(await (await download).path()).arrayBuffer())
  const avatar = await decode(data)
  assert.equal(avatar.assets[0].id, "av-portrait-1")
  assert.equal(avatar.name, "Portrait")
  assert.equal(inspect(avatar.glb).json.images?.length, 1)
  checkMouth(avatar)
  assert(!data.includes(file.buffer))
  assert(!data.includes(file.name))
  await page.goto(chat)
  await page.getByText("Mira", { exact: true }).waitFor()
  await page.context().setOffline(true)
  await page
    .locator("input[type=file]")
    .setInputFiles({ name: "portrait.avatar", mimeType: "application/octet-stream", buffer: data })
  await page.getByText("Portrait", { exact: true }).waitFor()
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".pill")!.disabled)
  await page.close()
  // Mock only native IPC in a separate page. No key, file operation or billable request.
  const mock = await browser.newPage()
  observe(mock)
  await mock.addInitScript((neutral) => {
    const requests: unknown[] = []
    Object.assign(window, {
      requests,
      __TAURI_INTERNALS__: {
        invoke: async (
          cmd: string,
          args: { images: string[]; kind: string; changes: string; data: string },
        ) => {
          if (cmd === "capabilities")
            return { imageModel: "test", editing: true, valid: true, smoke: false, lookaheadMs: 80 }
          if (cmd === "prepare_portrait") {
            requests.push({ count: args.images.length, kind: args.kind, changes: args.changes })
            return neutral
          }
          if (cmd === "save_export") {
            Reflect.set(window, "exported", args.data)
            return true
          }
          throw Error("Unexpected native action")
        },
      },
    })
  }, portrait)
  await mock.goto(studio)
  await mock.getByLabel("Import photos").setInputFiles([
    { ...file, buffer: Buffer.from(smile, "base64") },
    { ...file, name: "side.png" },
  ])
  await click(mock, "I have permission · Import")
  const consent = mock.getByRole("checkbox", { name: /I have permission to send/ })
  const generate = mock.getByRole("button", { name: "Generate preview" })
  await consent.check()
  await click(mock, "Make changes")
  const input = mock.getByRole("textbox")
  await input.fill("Short hair and round glasses")
  assert(await generate.isDisabled())
  await mock.locator(".send-list input").check()
  await consent.check()
  await generate.click()
  await click(mock, "Discard")
  assert(await generate.isDisabled())
  await click(mock, "Keep likeness")
  await mock.locator(".send-list input").uncheck()
  await consent.check()
  await generate.click()
  await click(mock, "Use this appearance")
  await mock.getByText("AI · Enhanced · Appearance", { exact: true }).waitFor()
  assert.deepEqual(await mock.evaluate(() => Reflect.get(window, "requests")), [
    { count: 2, kind: "Custom", changes: "Short hair and round glasses" },
    { count: 1, kind: "Enhance", changes: "" },
  ])
  // An open smile in the geometry reference must not force a closed
  // approved appearance to show teeth at rest.
  await click(mock, "Create 3D avatar")
  await click(mock, "Export avatar")
  for (const cb of await mock.getByRole("dialog").getByRole("checkbox").all()) await cb.check()
  await click(mock, "Save .avatar")
  const saved = await mock.evaluate(() => Reflect.get(window, "exported"))
  checkMouth(await decode(Buffer.from(saved, "base64")))
  await mock.close()
  console.log(
    "Local portrait reconstruction, export, offline Chat, simulated edit consent and review passed",
  )
}
