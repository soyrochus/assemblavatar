import { Manifest, dir, file } from "@openai/agents/sandbox"
import { UnixLocalSandboxClient } from "@openai/agents/sandbox/local"
import { mkdtemp, rm, readdir, lstat, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import type { Workspace } from "../profiles"
import { openDirectory } from "../directory"
import type { DirectoryPage } from "@av/protocol"
type PublicWorkspace = Extract<Workspace, { kind: "github-public" }>

const fileLimit = 256 * 1024,
  totalLimit = 2 * 1024 * 1024
const cache = new Map<string, { expires: number; data: Buffer }>()
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex")
const unsafe = () => {
  throw Error("Invalid project snapshot")
}

export type Transport = (url: string, init: RequestInit) => Promise<Response>
async function github(w: PublicWorkspace, signal: AbortSignal, get: Transport) {
  const prefix = w.repository + "/" + w.revision + "/"
  const data = new Map<string, Buffer>()
  for (const path of w.files) {
    const entry = cache.get(prefix + path)
    if (entry && entry.expires > Date.now()) data.set(path, entry.data)
  }
  if (data.size === w.files.length) return data
  async function json(path: string, limit = totalLimit) {
    const res = await get("https://api.github.com/repos/" + w.repository + path, {
      redirect: "error",
      credentials: "omit",
      headers: { "User-Agent": "Assemblavatar-project-guide" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
    if (!res.ok || !res.body) throw Error()
    const chunks: Buffer[] = []
    const reader = res.body.getReader()
    for (;;) {
      const { value: chunk, done } = await reader.read()
      if (done) break
      limit -= chunk.byteLength
      if (limit < 0) {
        await reader.cancel()
        unsafe()
      }
      chunks.push(Buffer.from(chunk))
    }
    return JSON.parse(Buffer.concat(chunks).toString())
  }
  const commit = await json("/commits/" + w.revision)
  const treeId = commit.commit.tree.sha
  if (commit.sha !== w.revision || !/^[a-f0-9]{40}$/.test(treeId)) unsafe()
  const tree = await json("/git/trees/" + treeId + "?recursive=1")
  if (tree.sha !== treeId || tree.truncated !== false) unsafe()
  let size = 0
  const pending = w.files.map((path) => {
    const item = tree.tree.find((entry: { path: string }) => entry.path === path)
    if (
      !item ||
      item.type !== "blob" ||
      !["100644", "100755"].includes(item.mode) ||
      !Number.isSafeInteger(item.size) ||
      item.size < 0 ||
      item.size > fileLimit ||
      !/^[a-f0-9]{40}$/.test(item.sha)
    )
      unsafe()
    size += item.size
    return { path, sha: String(item.sha), length: Number(item.size) }
  })
  if (size > totalLimit) unsafe()
  async function worker() {
    for (let next = pending.pop(); next; next = pending.pop()) {
      const { path, sha, length } = next
      if (data.has(path)) continue
      const blob = await json("/git/blobs/" + sha, fileLimit * 2)
      if (blob.sha !== sha || blob.encoding !== "base64" || typeof blob.content !== "string") unsafe()
      const bytes = Buffer.from(blob.content, "base64")
      if (
        bytes.length !== length ||
        createHash("sha1")
          .update("blob " + length + "\0")
          .update(bytes)
          .digest("hex") !== sha
      )
        unsafe()
      data.set(path, bytes)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return data
}
type Tree = { [name: string]: Tree | string }
function entries(tree: Tree): Record<string, ReturnType<typeof file> | ReturnType<typeof dir>> {
  return Object.fromEntries(
    Object.entries(tree).map(([k, v]) => [
      k,
      typeof v === "string" ? file({ content: v }) : dir({ children: entries(v) }),
    ]),
  )
}
async function privateDir() {
  const prefix = "assemblavatar-sdk-" + process.getuid!() + "-"
  for (const name of await readdir("/tmp")) {
    if (!name.startsWith(prefix) || !/^\d+-[a-zA-Z0-9]{6}$/.test(name.slice(prefix.length))) continue
    const path = "/tmp/" + name
    const st = await lstat(path).catch(() => null)
    if (!st?.isDirectory() || st.uid !== process.getuid!() || (st.mode & 0o777) !== 0o700) continue
    const marker = await lstat(path + "/.assemblavatar-owned").catch(() => null)
    if (!marker?.isFile() || marker.uid !== st.uid || marker.nlink !== 1) continue
    try {
      process.kill(Number.parseInt(name.slice(prefix.length)), 0)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") await rm(path, { recursive: true, force: true })
    }
  }
  const base = await mkdtemp("/tmp/" + prefix + process.pid + "-")
  await writeFile(base + "/.assemblavatar-owned", "", { flag: "wx", mode: 0o600 })
  return base
}
// A pinned public GitHub revision is the only workspace that needs staging.
export async function stage(w: PublicWorkspace, signal: AbortSignal, get: Transport = fetch) {
  const blobs = await github(w, signal, get)
  const tree: Tree = Object.create(null)
  const files = new Map<string, string>()
  let size = 0
  for (const path of [...w.files].sort()) {
    signal.throwIfAborted()
    const data = blobs.get(path)!
    size += data.length
    if (size > totalLimit || data.includes(0)) unsafe()
    const text = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(data)
    if (/\bsk-[a-zA-Z0-9_-]{16,}|-----BEGIN .*PRIVATE KEY-----|Bearer\s+[a-z0-9_.-]{16,}/i.test(text))
      unsafe()
    const parts = path.split("/")
    let parent = tree
    for (const part of parts.slice(0, -1)) parent = (parent[part] ??= Object.create(null)) as Tree
    parent[parts.at(-1)!] = text
    files.set(path, hash(data))
    cache.set(w.repository + "/" + w.revision + "/" + path, { data, expires: Date.now() + 3600000 })
    if (cache.size > 64) cache.delete(cache.keys().next().value!)
  }
  const revision = w.revision
  const manifest = new Manifest({ entries: entries(tree) })
  const base = await privateDir()
  const cleanup = () => rm(base, { recursive: true, force: true })
  try {
    const project = await new UnixLocalSandboxClient({
      workspaceBaseDir: base,
      fileIOProtection: "required",
    }).create(manifest)
    return {
      revision,
      sandbox: { project, manifest },
      async list(path: string) {
        const prefix = path === "." ? "" : path + "/"
        const entries = new Map<string, DirectoryPage["entries"][number]>()
        for (const file of files.keys()) {
          if (!file.startsWith(prefix)) continue
          const tail = file.slice(prefix.length)
          const name = tail.split("/")[0]
          entries.set(name, { name, folder: tail.includes("/") })
        }
        if (!entries.size) throw Error()
        return [...entries.values()]
      },
      async read(path: string) {
        const digest = files.get(path)
        if (!digest) throw Error()
        const bytes = Buffer.from(await project.readFile({ path, maxBytes: fileLimit }))
        if (hash(bytes) !== digest) unsafe()
        return { text: bytes.toString(), revision }
      },
      async close() {
        try {
          await project.close()
        } finally {
          await cleanup()
        }
      },
    }
  } catch (e) {
    await cleanup()
    throw e
  }
}
export async function openProject(w: Workspace, signal: AbortSignal, get?: Transport) {
  if (w.kind === "github-public") return stage(w, signal, get)
  const directory = await openDirectory(w, signal)
  return { ...directory, sandbox: undefined }
}
export type Project = Awaited<ReturnType<typeof openProject>>
