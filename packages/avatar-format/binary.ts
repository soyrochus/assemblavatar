import { check } from "./schema"
export const enc = new TextEncoder()
export const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const dec = new TextDecoder("utf-8", { fatal: true })
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]"
  if (v && typeof v === "object") {
    const data = v as Record<string, unknown>
    return (
      "{" +
      Object.keys(data)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(data[k]))
        .join(",") +
      "}"
    )
  }
  return JSON.stringify(v)
}
export function parse(bytes: Uint8Array): unknown {
  const s = dec.decode(bytes)
  // Check duplicate keys (including escaped equivalents) before JSON.parse loses them.
  const stack: Set<string>[] = []
  const tokens = /"(?:[^"\\]|\\.)*"\s*:?|[\[\]{}]/gy
  for (let i = 0; i < s.length;) {
    const c = s[i]
    if (c !== '"') {
      if (c === "[" || c === "{") stack.push(new Set())
      if (c === "}" || c === "]") stack.pop()
      check(stack.length <= 16, "DEPTH")
      i++
      continue
    }
    tokens.lastIndex = i
    const token = tokens.exec(s)?.[0]
    check(token, "BAD_JSON")
    if (token.endsWith(":")) {
      const k = JSON.parse(token.slice(0, -1)),
        keys = stack.at(-1)
      check(
        keys && !keys.has(k) && !["__proto__", "constructor", "prototype"].includes(k),
        "DUPLICATE_KEY",
      )
      keys.add(k)
    }
    i = tokens.lastIndex
  }
  return JSON.parse(s, (_, value) => {
    check(typeof value !== "number" || Number.isFinite(value))
    return value
  })
}
export async function hash(bytes: Uint8Array) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("")
}
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1
  return i
})
function crc(b: Uint8Array) {
  let n = -1
  for (let i = 0; i < b.length; i++) n = (n >>> 8) ^ crcTable[(n ^ b[i]) & 255]
  return ~n >>> 0
}
const names = ["manifest.json", "controls.json", "model.glb"].map((n) => enc.encode(n))
export const MAX_ARCHIVE = 33 * 1024 * 1024
// Canonical, stored ZIP. Validate by comparing every header against the exact
// allowed bytes. This also excludes path aliases, extras and overlapping entries.
function headers(i: number, data: Uint8Array, offset: number) {
  check(data.length > 0 && data.length <= (i === 2 ? 32 * 1024 * 1024 : 262144), "SIZE")
  const name = names[i],
    local = new Uint8Array(30 + name.length),
    central = new Uint8Array(46 + name.length)
  const l = view(local),
    d = view(central)
  l.setUint32(0, 0x04034b50, true)
  l.setUint16(4, 20, true)
  l.setUint16(12, 33, true)
  l.setUint32(14, crc(data), true)
  l.setUint32(18, data.length, true)
  l.setUint32(22, data.length, true)
  l.setUint16(26, name.length, true)
  local.set(name, 30)
  d.setUint32(0, 0x02014b50, true)
  d.setUint16(4, 20, true)
  central.set(local.subarray(4, 30), 6)
  d.setUint32(42, offset, true)
  central.set(name, 46)
  return { local, central }
}
function end(offset: number, length: number) {
  const a = new Uint8Array(22),
    d = view(a)
  d.setUint32(0, 0x06054b50, true)
  d.setUint16(8, 3, true)
  d.setUint16(10, 3, true)
  d.setUint32(12, length, true)
  d.setUint32(16, offset, true)
  return a
}
export function pack(entries: Uint8Array[]) {
  const chunks: Uint8Array[] = [],
    directory: Uint8Array[] = []
  let pos = 0,
    cd = 0
  entries.forEach((data, i) => {
    const { local, central } = headers(i, data, pos)
    chunks.push(local, data)
    directory.push(central)
    pos += local.length + data.length
    cd += central.length
  })
  const bytes = new Uint8Array(pos + cd + 22)
  let start = 0
  for (const chunk of [...chunks, ...directory, end(pos, cd)]) {
    bytes.set(chunk, start)
    start += chunk.length
  }
  return bytes
}
export function unpack(bytes: Uint8Array) {
  check(bytes.length <= MAX_ARCHIVE && bytes.length > 300, "SIZE")
  let pos = 0
  const match = (a: Uint8Array) => {
    check(
      a.every((x, i) => bytes[pos + i] === x),
      "BAD_ARCHIVE",
    )
    pos += a.length
  }
  const directory: Uint8Array[] = [],
    entries: Uint8Array[] = []
  for (let i = 0; i < 3; i++) {
    check(pos + 30 <= bytes.length)
    const n = view(bytes).getUint32(pos + 18, true),
      start = pos + 30 + names[i].length
    check(start + n <= bytes.length)
    const data = bytes.subarray(start, start + n)
    const { local, central } = headers(i, data, pos)
    match(local)
    pos += n
    directory.push(central)
    entries.push(data)
  }
  const offset = pos
  directory.forEach(match)
  match(end(offset, pos - offset))
  check(pos === bytes.length)
  return entries
}
