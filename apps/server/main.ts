import { loadConfig } from "@av/config"
import { broker } from "./broker"
const config = loadConfig()
const handle = broker(config)
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: config.values.ASSEMBLAVATAR_PORT,
  maxRequestBodySize: 65536,
  fetch(req, s) {
    if (new URL(req.url).pathname.endsWith("/events")) s.timeout(req, 0)
    return handle(req, s.requestIP(req)?.address)
  },
  error() {
    return new Response(null, { status: 500 })
  },
})
console.log(
  "Broker on loopback port",
  server.port,
  config.values.OPENAI_API_KEY ? "(live enabled)" : "(offline)",
)
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.once(sig, () => {
    handle.close()
    server.stop(true)
    // The launcher can also own Vite listeners. Allow workspace disposal, then exit.
    setTimeout(() => process.exit(0), 1500).unref()
  })
