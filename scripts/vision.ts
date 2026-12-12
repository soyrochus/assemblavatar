import { resolve } from "node:path"
import { writeFile } from "node:fs/promises"
import { hash } from "../packages/avatar-format"
import models from "../models/vision.json"

// Keep weights out of the checkout. Only source builds need the model host.
export async function ensureVision() {
  for (const model of models) {
    const path = resolve(import.meta.dir, "..", model.path)
    const file = Bun.file(path)
    const existing = await file.exists()
    let data: Uint8Array
    if (existing) data = new Uint8Array(await file.arrayBuffer())
    else {
      console.log("Fetching Studio model " + model.id)
      const response = await fetch(model.source, {
        redirect: "error",
        signal: AbortSignal.timeout(60000),
      })
      if (!response.ok) throw Error("Cannot download " + model.id + " (HTTP " + response.status + ")")
      data = new Uint8Array(await response.arrayBuffer())
    }
    if ((await hash(data)) !== model.sha256) throw Error("Model checksum failed for " + model.path)
    if (!existing) await writeFile(path, data, { flag: "wx" })
  }
}
if (import.meta.main) await ensureVision()
