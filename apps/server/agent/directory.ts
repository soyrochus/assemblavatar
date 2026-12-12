import { directoryPath, relativeEntry, type DirectoryPage } from "@av/protocol"
import { createHash, createHmac, randomBytes } from "node:crypto"
import { constants as flags } from "node:fs"
import { open, opendir, type FileHandle } from "node:fs/promises"
import { basename } from "node:path"
import type { Workspace } from "./profiles"

const key = randomBytes(32)
const dirFlags = flags.O_RDONLY | flags.O_DIRECTORY | flags.O_NOFOLLOW
const fdPath = (handle: FileHandle) => "/proc/self/fd/" + handle.fd
const denied = () => {
  throw Error("Workspace unavailable")
}

export function validRoot(path: string) {
  return (
    path.startsWith("/") &&
    !/^\/(?:dev|proc|sys)(?:\/|$)/.test(path) &&
    path
      .slice(1)
      .split("/")
      .every((part) => relativeEntry.safeParse(part).success)
  )
}
function readable(path: string) {
  return (
    relativeEntry.safeParse(path).success &&
    !/(?:^|\/)(?:[^/]*(?:secret|credential|password|token|private)|config\.local|auth\.json|id_(?:rsa|ed25519)|keys?\.)|\.(?:pem|p12|pfx|key|crt|kdbx|avatar|zip|gz|tar|bin|so|wasm|db|sqlite(?:-journal|-wal|-shm)?|png|jpe?g|gif|webp|heic|mp[34]|wav|pdf|woff2?|ttf)$/i.test(
      path,
    )
  )
}

// Open exactly one child at a time, keeping its parent alive until the open
// finishes. A rename or symlink swap cannot redirect a later component.
async function descend(parent: FileHandle, parts: string[], file = false) {
  let current = parent
  try {
    for (const [i, name] of parts.entries()) {
      const mode =
        file && i === parts.length - 1 ? flags.O_RDONLY | flags.O_NONBLOCK | flags.O_NOFOLLOW : dirFlags
      const next = await open(fdPath(current) + "/" + name, mode)
      if (current !== parent) await current.close()
      current = next
    }
    return current
  } catch (error) {
    if (current !== parent) await current.close()
    throw error
  }
}
async function pin(root: string, path: string, expected?: string) {
  if (!validRoot(root) || !directoryPath.safeParse(path).success) return denied()
  const base = await open("/", dirFlags)
  try {
    const handle = await descend(base, [
      ...root.slice(1).split("/"),
      ...(path === "." ? [] : path.split("/")),
    ])
    try {
      const stat = await handle.stat({ bigint: true })
      // Bind the UI selection to this server and directory identity, not just its name.
      const id = createHmac("sha256", key)
        .update([root, path, stat.dev, stat.ino].join("\0"))
        .digest("base64url")
      if (expected !== undefined && expected !== id) return denied()
      return { handle, id }
    } catch (error) {
      await handle.close()
      throw error
    }
  } finally {
    await base.close()
  }
}

type DirectoryEntry = DirectoryPage["entries"][number]
async function entries(dir: FileHandle, path: string, signal: AbortSignal, files?: string[]) {
  const result: DirectoryEntry[] = []
  const prefix = path === "." ? "" : path + "/"
  const stream = await opendir(fdPath(dir))
  for await (const item of stream) {
    signal.throwIfAborted()
    const name = item.name,
      folder = item.isDirectory()
    if (!folder && !item.isFile()) continue
    const relative = prefix + name
    if (folder ? !relativeEntry.safeParse(relative).success : !readable(relative)) continue
    if (files && !files.some((f) => (folder ? f.startsWith(relative + "/") : f === relative))) continue
    result.push({ name, folder })
    if (result.length > 50000) return denied()
  }
  return result.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
}

export async function browse(
  root: string,
  path: string,
  offset: number,
  signal: AbortSignal,
): Promise<DirectoryPage> {
  const { handle, id } = await pin(root, path)
  try {
    const all = await entries(handle, path, signal)
    return {
      root: basename(root),
      directory: { path, id },
      entries: all.slice(offset, offset + 100),
      total: all.length,
    }
  } finally {
    await handle.close()
  }
}

const fileLimit = 4 * 1024 * 1024
export async function openDirectory(w: Extract<Workspace, { kind: "local" }>, signal: AbortSignal) {
  signal.throwIfAborted()
  const { handle } = await pin(w.root, w.directory?.path ?? ".", w.directory?.id)
  // Do not release the pinned descriptor during an in-flight child open.
  let closed = false
  const pending = new Set<Promise<unknown>>()
  async function use<T>(work: () => Promise<T>) {
    if (closed) return denied()
    const task = work()
    pending.add(task)
    try {
      return await task
    } finally {
      pending.delete(task)
    }
  }
  return {
    revision: "Live · read-only",
    async close() {
      closed = true
      await Promise.allSettled([...pending])
      await handle.close()
    },
    async list(path: string, signal: AbortSignal) {
      if (!directoryPath.safeParse(path).success) return denied()
      if (path !== "." && w.files && !w.files.some((f) => f.startsWith(path + "/"))) return denied()
      return use(async () => {
        const dir = path === "." ? handle : await descend(handle, path.split("/"))
        try {
          return await entries(dir, path, signal, w.files)
        } finally {
          if (dir !== handle) await dir.close()
        }
      })
    },
    async read(path: string, budget?: { bytes: number }) {
      if (!readable(path) || (w.files && !w.files.includes(path))) return denied()
      return use(async () => {
        const file = await descend(handle, path.split("/"), true)
        try {
          const a = await file.stat({ bigint: true })
          if (!a.isFile() || a.nlink !== 1n || a.size > fileLimit) return denied()
          if (budget) {
            // Charge the scan even if validation later skips the data.
            if (a.size > budget.bytes) {
              budget.bytes = 0
              return denied()
            }
            budget.bytes -= Number(a.size)
          }
          const bytes = Buffer.alloc(Number(a.size) + 1)
          const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
          const b = await file.stat({ bigint: true })
          if (
            a.size !== BigInt(bytesRead) ||
            a.ctimeNs !== b.ctimeNs ||
            a.mtimeNs !== b.mtimeNs ||
            a.ino !== b.ino ||
            b.nlink !== 1n
          )
            return denied()
          const data = bytes.subarray(0, bytesRead)
          if (data.includes(0)) return denied()
          const text = new TextDecoder("utf8", { fatal: true }).decode(data)
          if (
            /\bsk-[a-zA-Z0-9_-]{16,}|-----BEGIN .*PRIVATE KEY-----|Bearer\s+[a-z0-9_.-]{16,}/i.test(text)
          )
            return denied()
          return { text, revision: createHash("sha256").update(data).digest("hex") }
        } finally {
          await file.close()
        }
      })
    },
  }
}
