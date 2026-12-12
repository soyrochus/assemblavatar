import type { Browser, Page } from "playwright"
import { strict as assert } from "node:assert"
import { decode, inspect } from "../../packages/avatar-format"

export async function testPortrait(
  browser: Browser,
  observe: (page: Page) => void,
  studio: string,
  chat: string,
) {
  const page = await browser.newPage()
  observe(page)
  const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click()
  // The blueprint identifies this contact sheet as fictional. Only its first
  // square is used for testing. It never enters the app distribution.
  const source = (await Bun.file("specs/docs/Assemblavatar.html").text()).match(
    /data:image\/png;base64,[a-zA-Z0-9+/=]+/,
  )![0]
  const portrait = await page.evaluate(async (src) => {
    const i = new Image()
    i.src = src
    await i.decode()
    const c = document.createElement("canvas")
    c.width = c.height = 512
    c.getContext("2d")!.drawImage(i, 0, 0)
    return c.toDataURL().split(",")[1]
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
  await mock.addInitScript(() => {
    const requests: unknown[] = []
    Object.assign(window, {
      requests,
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args: { images: string[]; kind: string; changes: string }) => {
          if (cmd === "capabilities")
            return { imageModel: "test", editing: true, valid: true, smoke: false, lookaheadMs: 80 }
          if (cmd === "prepare_portrait") {
            requests.push({ count: args.images.length, kind: args.kind, changes: args.changes })
            return args.images[0]
          }
          throw Error("Unexpected native action")
        },
      },
    })
  })
  await mock.goto(studio)
  await mock.getByLabel("Import photos").setInputFiles([file, { ...file, name: "side.png" }])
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
  await mock.close()
  console.log(
    "Local portrait reconstruction, export, offline Chat, simulated edit consent and review passed",
  )
}
