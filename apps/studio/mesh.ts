import * as T from "three"
import { baseline, type Avatar, type Controls } from "@av/avatar-format"
export const controls: Controls = {
  channels: baseline.map((id, i) => ({ id, max: 1, targets: [[1, i, 1]] })),
  speech: {
    rest: [0, 0, 0, 0, 0, 0, 0],
    closed: [0, 1, 0, 0, 0, 0, 0],
    open: [0.65, 0, 0, 0, 0, 0, 0],
    round: [0.38, 0, 0.86, 0, 0, 0, 0],
    wide: [0.2, 0, 0, 0.7, 0, 0, 0],
  },
  presets: {
    Neutral: [0, 0, 0, 0, 0, 0, 0],
    Smile: [0.18, 0, 0.02, 0, 0.83, 0, 0],
    "Vowel O": [0.38, 0, 0.86, 0, 0.01, 0, 0],
    Listening: [0, 0, 0, 0, 0.04, 0, 0],
  },
}
export class Surface {
  position: number[] = []
  color: number[] = []
  uv: number[] = []
  triangles: number[] = []
  morphs = baseline.map(() => [] as number[])
  constructor(public moving: boolean) {}
  grid(
    cols: number,
    rows: number,
    tint: string,
    fn: (u: number, v: number, pose: number) => T.Vector3,
    shade?: (pt: T.Vector3, u: number, v: number) => T.Color,
  ) {
    const start = this.position.length / 3,
      base = new T.Color(tint)
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const u = i / cols,
          v = j / rows,
          point = fn(u, v, -1)
        this.position.push(...point.toArray())
        this.color.push(...(shade ? shade(point, u, v) : base).toArray())
        if (this.moving) this.morphs.forEach((xs, p) => xs.push(...fn(u, v, p).sub(point).toArray()))
        if (j < rows && i < cols) {
          const a = start + j * (cols + 1) + i,
            b = a + cols + 1
          this.triangles.push(a, a + 1, b, b, a + 1, b + 1)
        }
      }
  }
}
// Only generated attributes can enter the file. Split mobile vertices from still geometry.
export function assemble(still: Surface, moving: Surface, texture?: Uint8Array): Avatar {
  const chunks: Uint8Array[] = [],
    accessors: object[] = [],
    bufferViews: object[] = []
  let offset = 0
  function attr(a: Float32Array | Uint32Array, position = false, dimensions = 3) {
    const index = a instanceof Uint32Array,
      bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
    const bufferView = bufferViews.length
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length })
    chunks.push(bytes)
    offset += bytes.length
    const bounds: { min?: number[]; max?: number[] } = {}
    if (position) {
      const min = [Infinity, Infinity, Infinity],
        max = min.map((x) => -x)
      for (let i = 0; i < a.length; i++) {
        min[i % 3] = Math.min(min[i % 3], a[i])
        max[i % 3] = Math.max(max[i % 3], a[i])
      }
      Object.assign(bounds, { min, max })
    }
    accessors.push({
      bufferView,
      componentType: index ? 5125 : 5126,
      type: index ? "SCALAR" : dimensions === 2 ? "VEC2" : "VEC3",
      count: a.length / (index ? 1 : dimensions),
      ...bounds,
    })
    return accessors.length - 1
  }
  const meshes = [still, moving].map((s) => {
    const pos = new Float32Array(s.position.map((x) => x * 0.1)),
      tri = new Uint32Array(s.triangles)
    const geo = new T.BufferGeometry()
    geo.setIndex(new T.BufferAttribute(tri, 1))
    function normals(verts: Float32Array) {
      geo.setAttribute("position", new T.BufferAttribute(verts, 3))
      geo.computeVertexNormals()
      return Float32Array.from(geo.getAttribute("normal").array)
    }
    const normal = normals(pos)
    const attributes = {
      POSITION: attr(pos, true),
      NORMAL: attr(normal),
      COLOR_0: attr(new Float32Array(s.color)),
      ...(s.uv.length ? { TEXCOORD_0: attr(new Float32Array(s.uv), false, 2) } : {}),
    }
    const targets = s.moving
      ? s.morphs.map((xs) => {
          const a = Float32Array.from(xs, (x) => x * 0.1)
          const n = normals(pos.map((x, i) => x + a[i])).map((x, i) => x - normal[i])
          return { POSITION: attr(a, true), NORMAL: attr(n) }
        })
      : undefined
    geo.dispose()
    return {
      primitives: [{ attributes, indices: attr(tri), targets, material: s.uv.length ? 1 : 0 }],
      extras: s.moving ? { targetNames: baseline } : undefined,
    }
  })
  if (texture) {
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: texture.length })
    chunks.push(texture)
    offset += texture.length
    const pad = (4 - (offset % 4)) % 4
    chunks.push(new Uint8Array(pad))
    offset += pad
  }
  const json = {
    asset: { version: "2.0", generator: texture ? "Assemblavatar Portrait" : "Assemblavatar" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: "Head", mesh: 0 },
      { name: "Expression", mesh: 1 },
    ],
    meshes,
    materials: [
      { doubleSided: true, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.72 } },
      ...(texture
        ? [
            {
              doubleSided: true,
              alphaMode: "MASK",
              pbrMetallicRoughness: {
                metallicFactor: 0,
                roughnessFactor: 1,
                baseColorTexture: { index: 0 },
              },
            },
          ]
        : []),
    ],
    ...(texture
      ? {
          textures: [{ source: 0 }],
          images: [{ bufferView: bufferViews.length - 1, mimeType: "image/png" }],
        }
      : {}),
    buffers: [{ byteLength: offset }],
    bufferViews,
    accessors,
  }
  const head = new TextEncoder().encode(JSON.stringify(json)),
    end = 20 + ((head.length + 3) & ~3)
  const glb = new Uint8Array(end + 8 + offset),
    d = new DataView(glb.buffer)
  ;[0x46546c67, 2, glb.length, end - 20, 0x4e4f534a].forEach((x, i) => d.setUint32(i * 4, x, true))
  glb.fill(32, 20, end)
  glb.set(head, 20)
  d.setUint32(end, offset, true)
  d.setUint32(end + 4, 0x004e4942, true)
  let start = end + 8
  for (const a of chunks) {
    glb.set(a, start)
    start += a.length
  }
  return {
    name: "Mira",
    glb,
    controls: structuredClone(controls),
    counts: [0, 7],
    requiredControls: [...baseline],
    assets: [
      {
        id: "av-mira-1",
        credit: "Assemblavatar contributors",
        license: "MIT",
        licenseUrl: "https://opensource.org/license/mit",
        source: "av-mira-1",
        changes: "Original procedural rig",
        notice:
          'MIT License\n\nCopyright (c) 2026 Assemblavatar contributors\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n',
      },
    ],
  }
}
