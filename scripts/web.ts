import { createServer, type ViteDevServer } from "vite"
import { resolve } from "node:path"
import { loadConfig } from "../packages/config"
import { ensureVision } from "./vision"
const workspace = resolve(import.meta.dir, "..")
export async function serve(studio = false, port = studio ? 5174 : 5173, offline = false) {
  if (studio) await ensureVision()
  let brokerPort = 8787
  try {
    if (!studio && !offline) brokerPort = loadConfig().values.ASSEMBLAVATAR_PORT
  } catch {
    offline = true
    console.warn("Invalid local configuration. Live service unavailable.")
  }
  const server: ViteDevServer = await createServer({
    root: resolve(workspace, studio ? "apps/studio" : "apps/chat"),
    envDir: false,
    server: {
      host: "localhost",
      port,
      strictPort: true,
      fs: {
        allow: [
          resolve(workspace, "node_modules"),
          resolve(workspace, "packages"),
          resolve(workspace, "apps/" + (studio ? "studio" : "chat")),
        ],
        deny: ["**/.env", "**/.env.*", "**/config.toml", "**/*.pem", "**/src-tauri/**"],
      },
      proxy:
        studio || offline
          ? undefined
          : {
              "/api": {
                target: "http://127.0.0.1:" + brokerPort,
                changeOrigin: false,
                configure(proxy) {
                  proxy.on("error", () => {})
                },
              },
            },
    },
    build: { assetsInlineLimit: 0 },
  })
  await server.listen()
  server.printUrls()
  return server
}
if (import.meta.main) await serve(process.argv[2] === "studio")
