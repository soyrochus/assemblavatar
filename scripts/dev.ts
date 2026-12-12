import { serve } from "./web"
// Broker modules never enter the Vite dependency graph.
let offline = false
try {
  await import("../apps/server/main")
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("CONFIG_INVALID"))) throw error
  console.warn("CONFIG_INVALID. Check local settings and restart to enable the broker.")
  offline = true
}
await serve(false, 5173, offline)
