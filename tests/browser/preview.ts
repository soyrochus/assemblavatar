import { chromium } from "playwright"
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
})
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 840 } })
  page.on("pageerror", (err) => console.error(err.message))
  page.on("console", (m) => {
    if (m.type() !== "debug") console.log(m.text().slice(0, 200))
  })
  const app = process.argv[2] || "chat"
  await page.goto("http://localhost:" + (app === "chat" ? 5173 : 5174))
  await page.waitForTimeout(2100)
  await page.screenshot({ path: "/tmp/av-" + app + ".png" })
  if (app === "chat") {
    await page.getByText("Play demo").click({ timeout: 4000 })
    await page.waitForTimeout(1500)
    console.log(await page.locator("body").innerText())
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: "/tmp/av-mobile.png" })
  }
} finally {
  await browser.close()
}
