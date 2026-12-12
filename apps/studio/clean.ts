import { inspect } from "@av/avatar-format"
// Repack attributes on import. Do not copy padding, arbitrary names, image metadata
// or unused binary payloads from artist-provided source files into public exports.
export async function clean(source: Uint8Array) {
  const { json: g } = inspect(source)
  const src = 28 + new DataView(source.buffer, source.byteOffset).getUint32(12, true)
  const views: typeof g.bufferViews = [],
    parts: Uint8Array[] = []
  let offset = 0
  function append(bytes: Uint8Array) {
    views.push({ buffer: 0, byteLength: bytes.length, byteOffset: offset })
    parts.push(bytes)
    offset += (bytes.length + 3) & ~3
    return views.length - 1
  }
  for (const a of g.accessors) {
    const b = g.bufferViews[a.bufferView],
      width = (a.type === "SCALAR" ? 1 : Number(a.type.at(-1))) * (a.componentType === 5123 ? 2 : 4)
    const bytes = new Uint8Array(a.count * width),
      start = src + (b.byteOffset ?? 0) + (a.byteOffset ?? 0)
    for (let i = 0; i < a.count; i++) {
      const j = start + i * (b.byteStride ?? width)
      bytes.set(source.subarray(j, j + width), i * width)
    }
    a.bufferView = append(bytes)
    delete a.byteOffset
    delete a.name
  }
  for (const [i, image] of (g.images ?? []).entries()) {
    if (
      !g.textures?.some(
        (t, j) =>
          t.source === i &&
          g.materials?.some(
            (m, k) =>
              m.pbrMetallicRoughness?.baseColorTexture?.index === j &&
              g.meshes.some((mesh) => mesh.primitives.some((p) => p.material === k)),
          ),
      )
    )
      throw Error("UNUSED_TEXTURE")
    const b = g.bufferViews[image.bufferView],
      start = src + (b.byteOffset ?? 0)
    const bitmap = await createImageBitmap(
      new Blob([source.slice(start, start + b.byteLength)], { type: image.mimeType }),
    )
    try {
      const canvas = document.createElement("canvas")
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0)
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(Error("TEXTURE"))), "image/png"),
      )
      image.bufferView = append(new Uint8Array(await blob.arrayBuffer()))
      image.mimeType = "image/png"
      delete image.name
    } finally {
      bitmap.close()
    }
  }
  for (const x of [...g.scenes, ...g.nodes, ...g.meshes, ...(g.materials ?? []), ...(g.textures ?? [])])
    delete x.name
  for (const m of g.meshes) delete m.extras
  g.asset = { version: "2.0", generator: "Assemblavatar" }
  g.buffers[0].byteLength = offset
  g.bufferViews = views
  const json = new TextEncoder().encode(JSON.stringify(g)),
    n = (json.length + 3) & ~3
  if (offset + n + 28 > 33554432) throw Error("SIZE")
  const bytes = new Uint8Array(offset + n + 28)
  const d = new DataView(bytes.buffer)
  ;[0x46546c67, 2, bytes.length, n, 0x4e4f534a].forEach((v, i) => d.setUint32(4 * i, v, true))
  bytes.fill(32, 20, 20 + n)
  bytes.set(json, 20)
  d.setUint32(20 + n, offset, true)
  d.setUint32(24 + n, 0x004e4942, true)
  parts.forEach((v, i) => bytes.set(v, 28 + n + views[i].byteOffset!))
  inspect(bytes)
  return bytes
}
