import { z } from "zod"
import { parse, view } from "./binary"
import { check } from "./schema"
const idx = z.number().int().nonnegative()
const base = { name: z.string().max(128).optional() }
const vec = (n: number) => z.array(z.number()).length(n)
const tex = z.strictObject({ index: idx })
const attrs = z.strictObject({
  POSITION: idx,
  NORMAL: idx,
  TEXCOORD_0: idx.optional(),
  COLOR_0: idx.optional(),
})
const schema = z.strictObject({
  asset: z.strictObject({
    version: z.literal("2.0"),
    generator: z.string().optional(),
    copyright: z.string().optional(),
  }),
  scene: z.literal(0),
  scenes: z.array(z.strictObject({ ...base, nodes: z.array(idx) })).length(1),
  nodes: z
    .array(
      z.strictObject({
        ...base,
        mesh: idx.optional(),
        translation: vec(3).optional(),
        scale: vec(3).optional(),
        rotation: vec(4).optional(),
        matrix: vec(16).optional(),
        children: z.array(idx).optional(),
      }),
    )
    .min(1)
    .max(64),
  meshes: z
    .array(
      z.strictObject({
        ...base,
        weights: z.array(z.literal(0)).max(32).optional(),
        extras: z.strictObject({ targetNames: z.array(z.string()) }).optional(),
        primitives: z
          .array(
            z.strictObject({
              mode: z.literal(4).optional(),
              attributes: attrs,
              indices: idx,
              material: idx.optional(),
              targets: z
                .array(z.strictObject({ POSITION: idx, NORMAL: idx.optional() }))
                .max(32)
                .optional(),
            }),
          )
          .min(1)
          .max(32),
      }),
    )
    .min(1)
    .max(16),
  buffers: z.array(z.strictObject({ byteLength: idx })).length(1),
  bufferViews: z
    .array(
      z.strictObject({
        ...base,
        buffer: z.literal(0),
        byteOffset: idx.optional(),
        byteLength: idx,
        byteStride: idx.optional(),
        target: z.union([z.literal(34962), z.literal(34963)]).optional(),
      }),
    )
    .max(2500),
  accessors: z
    .array(
      z.strictObject({
        ...base,
        bufferView: idx,
        byteOffset: idx.optional(),
        componentType: idx,
        count: idx,
        type: z.enum(["VEC2", "VEC3", "VEC4", "SCALAR"]),
        min: z.array(z.number()).optional(),
        max: z.array(z.number()).optional(),
      }),
    )
    .max(2500),
  materials: z
    .array(
      z.strictObject({
        ...base,
        doubleSided: z.boolean().optional(),
        alphaMode: z.literal("MASK").optional(),
        pbrMetallicRoughness: z
          .strictObject({
            baseColorFactor: vec(4).optional(),
            baseColorTexture: tex.optional(),
            roughnessFactor: z.number().min(0).max(1).optional(),
            metallicFactor: z.number().min(0).max(1).optional(),
          })
          .optional(),
      }),
    )
    .max(32)
    .optional(),
  images: z
    .array(z.strictObject({ ...base, bufferView: idx, mimeType: z.enum(["image/png", "image/jpeg"]) }))
    .max(8)
    .optional(),
  textures: z
    .array(z.strictObject({ ...base, source: idx }))
    .max(8)
    .optional(),
})
export function pixels(b: Uint8Array, mime: string) {
  const d = view(b)
  if (mime === "image/png") {
    check(
      d.getUint32(0) === 0x89504e47 && d.getUint32(4) === 0x0d0a1a0a && d.getUint32(12) === 0x49484452,
    )
    return [d.getUint32(16), d.getUint32(20)]
  }
  check(d.getUint16(0) === 0xffd8)
  for (let pos = 2; pos + 9 < b.length;) {
    check(b[pos] === 255)
    if ([192, 193, 194].includes(b[pos + 1])) return [d.getUint16(pos + 7), d.getUint16(pos + 5)]
    const n = d.getUint16(pos + 2)
    check(n >= 2)
    pos += 2 + n
  }
  throw Error("BAD_TEXTURE")
}
export function inspect(glb: Uint8Array) {
  check(glb.length > 32 && glb.length <= 33554432, "GLB_SIZE")
  const d = view(glb),
    u = (i: number) => d.getUint32(i, true)
  check(u(0) === 0x46546c67 && u(4) === 2 && u(8) === glb.length && u(16) === 0x4e4f534a, "GLB_HEADER")
  const end = 20 + u(12),
    bin = end + 8
  check(
    end <= 1024 * 1024 &&
      end % 4 === 0 &&
      bin < glb.length &&
      u(end + 4) === 0x004e4942 &&
      bin + u(end) === glb.length &&
      glb.length % 4 === 0,
  )
  const g = schema.parse(parse(glb.subarray(20, end)))
  const len = g.buffers[0].byteLength
  check(len <= u(end) && u(end) - len < 4)
  const seen = new Set<number>(),
    meshes = new Set<number>()
  function visit(id: number) {
    const node = g.nodes[id]
    check(node && !seen.has(id), "GRAPH")
    seen.add(id)
    if (node.mesh !== undefined) {
      check(g.meshes[node.mesh] && !meshes.has(node.mesh))
      meshes.add(node.mesh)
    }
    node.children?.forEach(visit)
  }
  g.scenes[0].nodes.forEach(visit)
  check(seen.size === g.nodes.length && meshes.size === g.meshes.length)
  const usedViews = new Set<number>(),
    usedAccessors = new Set<number>()
  for (const b of g.bufferViews)
    check(b.byteLength > 0 && (b.byteOffset ?? 0) + b.byteLength <= len, "BOUNDS")
  let memory = 0,
    vertices = 0,
    triangles = 0,
    prims = 0,
    totalPixels = 0
  const charge = (n: number) => {
    memory += n
    check(memory <= 192 * 1024 * 1024, "MEMORY")
  }
  const access = (id: number, type: string, n?: number, limit?: number) => {
    const a = g.accessors[id]
    check(a && a.type === type && a.count > 0 && (!n || a.count === n), "ACCESSOR")
    usedAccessors.add(id)
    usedViews.add(a.bufferView)
    const b = g.bufferViews[a.bufferView],
      offset = a.byteOffset ?? 0
    const f = type !== "SCALAR",
      size = a.componentType === 5123 ? 2 : 4
    check(b && (f ? a.componentType === 5126 : [5123, 5125].includes(a.componentType)))
    const N = f ? Number(type.at(-1)) : 1,
      w = size * N,
      stride = b.byteStride ?? w,
      start = (b.byteOffset ?? 0) + offset + bin
    check(
      offset % size === 0 &&
        start % size === 0 &&
        stride >= w &&
        stride % size === 0 &&
        stride <= 252 &&
        offset + (a.count - 1) * stride + w <= b.byteLength,
      "BOUNDS",
    )
    charge(a.count * w)
    for (let j = 0, p = start; j < a.count; j++, p += stride) {
      if (f) {
        for (let k = 0; k < N; k++) check(Number.isFinite(d.getFloat32(p + 4 * k, true)), "NON_FINITE")
      } else check((size === 2 ? d.getUint16(p, true) : u(p)) < limit!, "INDEX")
    }
    return a.count
  }
  for (const im of g.images ?? []) {
    const b = g.bufferViews[im.bufferView]
    check(b)
    usedViews.add(im.bufferView)
    const start = bin + (b.byteOffset ?? 0)
    const [w, h] = pixels(glb.subarray(start, start + b.byteLength), im.mimeType)
    totalPixels += w * h
    check(w && h && w <= 4096 && h <= 4096 && totalPixels <= 16000000, "TEXTURE_SIZE")
    charge(w * h * 4)
  }
  for (const t of g.textures ?? []) check(g.images?.[t.source])
  const counts = g.meshes.map((m) => {
    const count = m.primitives[0].targets?.length ?? 0
    check((m.weights?.length ?? count) === count && (m.extras?.targetNames.length ?? count) === count)
    for (const p of m.primitives) {
      const a = p.attributes
      const n = access(a.POSITION, "VEC3")
      vertices += n
      check(++prims <= 32 && vertices <= 100000, "VERTICES")
      access(a.NORMAL, "VEC3", n)
      if (a.COLOR_0 !== undefined) access(a.COLOR_0, "VEC3", n)
      if (a.TEXCOORD_0 !== undefined) access(a.TEXCOORD_0, "VEC2", n)
      if (p.material !== undefined) {
        const mat = g.materials?.[p.material]
        check(mat)
        const tex = mat.pbrMetallicRoughness?.baseColorTexture
        if (tex) check(a.TEXCOORD_0 !== undefined && g.textures?.[tex.index])
      }
      const size = access(p.indices, "SCALAR", undefined, n)
      triangles += size / 3
      check(size % 3 === 0 && triangles <= 200000, "TRIANGLES")
      check((p.targets?.length ?? 0) === count)
      for (const t of p.targets ?? []) {
        access(t.POSITION, "VEC3", n)
        if (t.NORMAL !== undefined) access(t.NORMAL, "VEC3", n)
      }
    }
    return count
  })
  check(
    usedAccessors.size === g.accessors.length && usedViews.size === g.bufferViews.length,
    "UNUSED_DATA",
  )
  return { counts, vertices, triangles, json: g }
}
