import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { serve } from "../scripts/web"

// A browser can reuse three.js across restarts. Rebuild independently from
// two launch directories and check the URL it imports on a warm start.
const root = resolve(import.meta.dir, "..")
const originalDirectory = process.cwd()
const cache = await mkdtemp(join(tmpdir(), "av-launch-"))
async function load(cacheDir: string) {
  const server = await serve(false, 0, true, cacheDir)
  try {
    const url = server.resolvedUrls!.local[0]
    async function get(path: string) {
      const response = await fetch(new URL(path, url))
      assert.equal(response.status, 200, path)
      return response.text()
    }
    const renderer = await get("/@fs" + root + "/packages/renderer/index.ts")
    const entry = renderer.match(/from "([^"]+\/three\.js\?v=\w+)"/)?.[1]
    assert.ok(entry, "Expected Vite's optimized Three.js entry")
    const chunk = (await get(entry)).match(/from "([^"]+\/three\.module-[^"]+)"/)?.[1]
    assert.ok(chunk, "Expected the shared Three.js module")
    await get(chunk)
    return chunk.slice(chunk.lastIndexOf("/") + 1)
  } finally {
    await server.close()
  }
}

try {
  async function rebuild(directory: string, name: string) {
    process.chdir(directory)
    const dir = join(cache, name)
    await load(dir)
    return load(dir)
  }
  const first = await rebuild(root, "project")
  const second = await rebuild(cache, "external")
  assert.equal(second, first, "A cached Three.js import must survive a change of launch directory")
} finally {
  process.chdir(originalDirectory)
  await rm(cache, { recursive: true, force: true })
}
