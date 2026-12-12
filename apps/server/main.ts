import { loadConfig } from "@av/config"
import { broker } from "./broker"
const config = loadConfig()
const handle = broker(config)
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: config.values.ASSEMBLAVATAR_PORT,
  maxRequestBodySize: 65536,
  fetch(req, s) {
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
