import { resolve } from "node:path"
import { serve } from "./web"

const [app, web, open] = process.argv.slice(2)
const desktop = resolve(import.meta.dir, "../target/release/assemblavatar")

async function browserApp(studio: boolean) {
  const name = studio ? "Studio" : "Chat"
  const url = "http://localhost:" + (studio ? 5174 : 5173)
  const existing = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(1500),
  }).catch(() => null)
  if (existing) {
    if (
      !existing.ok ||
      !(await existing.text()).includes(`<title>Avatar ${name} · Assemblavatar</title>`)
    )
      throw Error(`Another service is using ${url}. Stop it before launching ${name}.`)
    console.log(`Reusing ${name} at ${url} with its existing settings.`)
  } else {
    if (studio) await serve(true)
    else await import("./dev")
    console.log(`${name} is ready at ${url}. Press Ctrl+C to stop.`)
  }

  if (open !== "true") return
  const opener = Bun.which(process.platform === "darwin" ? "open" : "xdg-open")
  if (!opener || (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY))
    return
  const env = { ...process.env }
  delete env.OPENAI_API_KEY
  delete env.OPENAI_AGENT_MODEL
  delete env.ASSEMBLAVATAR_AGENT_PROMPT
  delete env.ASSEMBLAVATAR_WORKSPACE_ROOT
  delete env.ASSEMBLAVATAR_CHAT_HISTORY_DAYS
  delete env.ASSEMBLAVATAR_AGENT_ALLOW_WEB
  delete env.ASSEMBLAVATAR_AGENT_PROFILES
  delete env.ASSEMBLAVATAR_DEFAULT_AGENT
  const tab = Bun.spawn([opener, url], { env, stdout: "ignore", stderr: "ignore" })
  void tab.exited.then((code) => {
    if (code) console.warn(`Open ${url} in your browser.`)
  })
}

if (app !== "studio") await browserApp(false)
if (app !== "chat" && web === "true") await browserApp(true)
if (app === "both" && web === "false") {
  const child = Bun.spawn([desktop], { stdout: "inherit", stderr: "inherit" })
  const stop = () => child.kill()
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
  process.exit(await child.exited)
}
