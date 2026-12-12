import { test, expect } from "bun:test"
import { decode, encode, inspect } from "../../packages/avatar-format"
import { unpack, pack, parse, enc } from "../../packages/avatar-format/binary"
import { makeHead } from "../../apps/studio/rig"
const bytes = new Uint8Array(await Bun.file("apps/chat/public/mira.avatar").arrayBuffer())
const rig = await decode(bytes)
test("three bounded entries reproduce the reviewed fixture", async () => {
  expect(unpack(bytes)).toHaveLength(3)
  expect(inspect(rig.glb).vertices).toBeGreaterThan(5000)
  expect(Buffer.compare(bytes, await encode(makeHead()))).toBe(0)
  expect(Buffer.compare(bytes, await encode(rig))).toBe(0)
})
test("reject noncanonical archive headers, extra data and corrupt content", async () => {
  for (const index of [0, 6, 8, 18, 30, 51, bytes.length - 23, bytes.length - 1]) {
    const corrupt = bytes.slice()
    corrupt[index] ^= 1
    await expect(decode(corrupt)).rejects.toThrow()
  }
  await expect(decode(bytes.subarray(0, -2))).rejects.toThrow()
  const extra = new Uint8Array(bytes.length + 1)
  extra.set(bytes)
  await expect(decode(extra)).rejects.toThrow()
})
test("integrity, version, duplicate and binding checks", async () => {
  const [m, c, g] = unpack(bytes)
  const mod = g.slice()
  mod[mod.length - 1] ^= 1
  await expect(decode(pack([m, c, mod]))).rejects.toThrow("BAD_DIGEST")
  const unsupported = enc.encode(
    JSON.stringify({ ...JSON.parse(new TextDecoder().decode(m)), version: "2.0" }),
  )
  await expect(decode(pack([unsupported, c, g]))).rejects.toThrow("UNSUPPORTED_VERSION")
  expect(() => parse(enc.encode('{"key":1,"k\\u0065y":2}'))).toThrow()
  for (const s of ["1e400", "[".repeat(18) + "]".repeat(18), '{"__proto__":{}}'])
    expect(() => parse(enc.encode(s))).toThrow()
  const bad = structuredClone(rig)
  bad.controls.channels[0].targets[0][1] = 100
  await expect(encode(bad)).rejects.toThrow("INVALID_TARGET")
  bad.controls.channels[0].targets[0][1] = 0
  bad.controls.speech.rest[0] = 1
  await expect(encode(bad)).rejects.toThrow("INVALID_REST")
})
test("invalid GLB members are stopped before Three.js", () => {
  const text = new TextDecoder().decode(
    rig.glb.slice(20, 20 + new DataView(rig.glb.buffer, rig.glb.byteOffset).getUint32(12, true)),
  )
  for (const [from, to] of [
    ['"generator"', '"remoteURL"'],
    ['"buffer":0', '"buffer":1'],
    ['"mesh":1', '"mesh":0'],
    ['"POSITION":0', '"POSITION":9'],
  ]) {
    const bad = rig.glb.slice()
    const changed = text.replace(from, to)
    expect(text).not.toEqual(changed)
    bad.set(enc.encode(changed), 20)
    expect(() => inspect(bad)).toThrow()
  }
})
import { lipContact } from "../../apps/studio/contact"
import { clean } from "../../apps/studio/clean"
test("measure sealed lip contact on generated geometry", () => {
  expect(lipContact(rig)?.passed).toBe(true)
  const broken = structuredClone(rig)
  broken.controls.channels[1].targets[0][2] = 0.05
  expect(lipContact(broken)?.passed).toBe(false)
})
test("rebuild authoring buffers and remove nonessential source metadata", async () => {
  const rebuilt = await clean(rig.glb)
  const inspected = inspect(rebuilt)
  expect(inspected.json.nodes.some((n) => !!n.name)).toBe(false)
  expect(inspected.counts).toEqual(rig.counts)
  expect(lipContact({ ...rig, glb: rebuilt })).toBeNull()
})
