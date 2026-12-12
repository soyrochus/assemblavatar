import { Color, Vector3 as V } from "three"
import { assemble, Surface } from "../mesh"
import { mask, outline, triangles, scan, type Scan } from "./detect"
import type { RefPhoto } from "../photos"
import license from "../../../models/Apache-2.0.txt?raw"

type Point = { x: number; y: number; z: number }
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
const bell = (x: number) => Math.exp(-x * x)
const mid = (a: Point, b: Point) => new V().addVectors(a, b).multiplyScalar(0.5)
const innerTop = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
const innerBottom = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]
const eyes = [
  [
    [33, 246, 161, 160, 159, 158, 157, 173, 133],
    [33, 7, 163, 144, 145, 153, 154, 155, 133],
  ],
  [
    [263, 466, 388, 387, 386, 385, 384, 398, 362],
    [263, 249, 390, 373, 374, 380, 381, 382, 362],
  ],
]

// Put different cameras into a common eye-centred frame. Depth from turned
// views is only trusted for real input photos with a useful baseline.
function coordinates(s: Scan) {
  const p = s.points,
    centre = mid(p[33], p[263]),
    dx = p[263].x - p[33].x,
    dy = p[263].y - p[33].y
  const roll = Math.atan2(dy, dx),
    yaw = (s.yaw * Math.PI) / 180
  const scale = 1 / Math.hypot(dx, dy, p[263].z - p[33].z)
  return p.map((point) =>
    new V()
      .copy(point)
      .sub(centre)
      .multiplyScalar(scale)
      .applyAxisAngle(new V(0, 0, 1), -roll)
      .applyAxisAngle(new V(0, 1, 0), -yaw),
  )
}

function shape(front: Scan, sides: Scan[]) {
  const points = coordinates(front)
  const angles = sides.filter((s) => Math.abs(s.yaw) > 10 && Math.abs(s.yaw) < 65).map(coordinates)
  for (const [i, p] of points.entries()) {
    if (angles.length) {
      const offset = angles.reduce((sum, v) => sum + clamp(v[i].z - p.z, -0.18, 0.18), 0)
      p.z += offset / (angles.length + 1)
    }
    p.y *= -1
  }
  return points
}

// Prepare an identifiable, tightly bounded material. Background, metadata,
// the surrounding photograph and source files do not enter the archive.
async function material(photo: RefPhoto, detection: Scan) {
  const m = await mask(photo)
  const p = detection.points
  const centre = mid(p[33], p[263]),
    d = Math.hypot(p[263].x - p[33].x, p[263].y - p[33].y)
  if (d < 40 || Math.abs(detection.yaw) > 25)
    throw Error("Use a larger, front-facing portrait with both eyes clearly visible.")
  // Round the shoulder line inside the available photograph. Avoid a hard
  // rectangular cut where the camera cropped either sleeve.
  const radius = Math.min(d * 1.65, centre.x - 1, photo.w - 1 - centre.x)
  const bottom = Math.min(d * 2.08, photo.h - 1 - centre.y)
  const edge = (x: number, y: number) =>
    x >= 1 &&
    y >= 1 &&
    x < photo.w - 1 &&
    y < photo.h - 1 &&
    ((x - centre.x) / radius) ** 2 + (Math.max(0, y - centre.y) / bottom) ** 4 < 1 &&
    y > centre.y - d * 1.8
  const confidence = (x: number, y: number) =>
    edge(x, y) ? m.data[Math.floor((y * m.h) / photo.h) * m.w + Math.floor((x * m.w) / photo.w)] : 0
  const inside = (x: number, y: number) => confidence(x, y) > 0.28
  const c = document.createElement("canvas")
  c.width = photo.w
  c.height = photo.h
  const ctx = c.getContext("2d")!
  ctx.drawImage(m.image, 0, 0)
  const pixels = ctx.getImageData(0, 0, c.width, c.height)
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const off = 4 * (x + y * c.width)
      const a = clamp((confidence(x, y) - 0.28) / 0.48)
      if (!a) pixels.data.fill(0, off, off + 4)
      else pixels.data[off + 3] *= a
    }
  ctx.putImageData(pixels, 0, 0)
  const blob = await new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(Error("Could not prepare image."))), "image/png"),
  )
  return { inside, png: new Uint8Array(await blob.arrayBuffer()), centre, d }
}

function bridge(surface: Surface, top: number[], bottom: number[]) {
  for (let i = 0; i < top.length - 1; i++) {
    if (i > 0) surface.triangles.push(top[i], bottom[i], top[i + 1])
    if (i < top.length - 2) surface.triangles.push(top[i + 1], bottom[i], bottom[i + 1])
  }
}

function buildFace(p: V[], look: Scan, photo: RefPhoto, texture: Awaited<ReturnType<typeof material>>) {
  const face = new Surface(true),
    mouth = new Surface(false)
  const centre = mid(p[13], p[14]),
    mouthWidth = p[291].distanceTo(p[61])
  const inner = new Map<number, [number, V]>()
  // A tiny landmark error at rest otherwise leaves a bright line of teeth.
  const relaxed = Math.abs(p[13].y - p[14].y) < 0.08 * mouthWidth
  innerTop.forEach((v, i) => {
    const contact = mid(p[v], p[innerBottom[i]])
    if (relaxed) {
      p[v].copy(contact)
      p[innerBottom[i]].copy(contact)
    }
    inner.set(v, [1, contact])
    inner.set(innerBottom[i], [-1, contact])
  })
  const blink = new Map<number, [number, V]>()
  eyes.forEach(([top, bottom], k) =>
    top.forEach((a, i) => {
      const b = bottom[i],
        meet = p[a].clone().lerp(p[b], 0.69)
      blink.set(a, [6 - k, meet])
      blink.set(b, [6 - k, meet])
    }),
  )
  const vertex = (v: V, uv: Point, index: number, follow = 1) => {
    const base = face.position.length / 3,
      edge = inner.get(index)
    const x = (v.x - centre.x) / mouthWidth,
      y = (v.y - centre.y) / mouthWidth
    const lips = bell(x / 0.65) * bell(y / 0.35)
    const side = edge?.[0] ?? (y > 0 ? 1 : -1)
    const arc = edge ? clamp(1 - (2.36 * x) ** 2) : lips * clamp(1.35 - Math.abs(x) * 2)
    const jaw = clamp((-y + 0.04) * 1.25) * follow
    face.position.push(v.x, v.y, v.z)
    face.color.push(1, 1, 1)
    face.uv.push(clamp(uv.x / photo.w), clamp(uv.y / photo.h))
    for (let i = 0; i < 7; i++) {
      const delta = new V()
      if (i === 0) {
        delta.y = -0.14 * jaw + (side < 0 ? -0.165 : 0.026) * arc
        delta.z = -0.048 * jaw
      }
      if (i === 1) {
        if (edge) delta.copy(edge[1]).sub(v)
        else delta.set(0, -0.024 * y * lips, 0.008 * lips)
      }
      if (i === 2) delta.set(-0.31 * x * lips, side * 0.052 * arc, 0.092 * lips)
      if (i === 3) delta.set(0.205 * x * lips, 0, 0)
      if (i === 4) {
        const lift = bell((Math.abs(x) - 0.54) / 0.47) * bell(y / 0.57)
        const corner = clamp(x * x * 3.4) * bell(y / 0.58) * bell(x / 0.96)
        // Jaw opening controls tooth exposure. A resting smile keeps the seam closed.
        delta.set(0.18 * x * lift, 0.104 * corner, 0.018 * lift)
      }
      const eye = blink.get(index)
      if (eye && eye[0] === i) delta.copy(eye[1]).sub(v)
      face.morphs[i].push(...delta.toArray())
    }
    return base
  }
  for (let i = 0; i < 468; i++) vertex(p[i], look.points[i], i)
  face.triangles.push(...triangles)
  eyes.forEach(([top, bottom]) => bridge(face, top, bottom))
  // Connect the perimeter to the segmented hair, ears, neck and shoulders.
  // Extrude the silhouette backwards as it turns away from the face.
  const steps = 48,
    sub = 6,
    n = outline.length * sub,
    start = face.position.length / 3
  const pivot = texture.centre
  for (let i = 0; i < n; i++) {
    const j = Math.floor(i / sub),
      a = outline[j],
      b = outline[(j + 1) % outline.length],
      t = (i % sub) / sub
    const base = p[a].clone().lerp(p[b], t)
    const tex = new V().copy(look.points[a]).lerp(look.points[b], t)
    const dx = tex.x - pivot.x,
      dy = tex.y - pivot.y
    let extent = 0
    // Include the neck and shoulders even where there is a gap below the hair.
    for (let k = 1; k <= 168; k++) {
      const r = k / 84
      if (texture.inside(tex.x + dx * r, tex.y + dy * r)) extent = r
    }
    extent += 0.018
    for (let k = 0; k <= steps; k++) {
      const h = k / steps,
        r = h * extent,
        uv = new V(tex.x + dx * r, tex.y + dy * r)
      const point = base.clone()
      point.x += (dx * r) / texture.d
      point.y -= (dy * r) / texture.d
      point.z -= 0.19 * r + 0.16 * h * h * h
      vertex(point, uv, -1, 1 - clamp(h * 4))
      const q = start + i * (steps + 1) + k,
        next = start + ((i + 1) % n) * (steps + 1) + k
      if (k < steps) {
        face.triangles.push(q, q + 1, next, next, q + 1, next + 1)
      }
    }
  }
  // An inset curved oral cavity with a separate tooth surface. Never stretch
  // a closed-mouth texture across an open jaw.
  const z = centre.z
  const enamel = new Color("#e8dacb")
  const shadow = new Color("#271018")
  mouth.grid(
    36,
    12,
    "#421a20",
    (u, v) => {
      const x = (u - 0.5) * mouthWidth * 1.26
      return new V(centre.x + x, centre.y + 0.06 - v * 0.3, z - 0.18 - 0.91 * x * x)
    },
    (_, u, v) =>
      shadow.clone().lerp(new Color("#763c40"), bell((u - 0.5) / 0.28) * bell((v - 0.64) / 0.2)),
  )
  for (let i = 0; i < 8; i++) {
    mouth.grid(
      8,
      5,
      "#e5d7c8",
      (u, v) => {
        const x = ((i + 0.005 + 0.99 * u) / 8 - 0.5) * mouthWidth
        return new V(
          centre.x + x,
          centre.y + 0.052 - v * (0.074 - 0.006 * Math.pow(2 * u - 1, 4) - 0.22 * x * x),
          z - 0.075 - 0.99 * x * x - 0.012 * (u - 0.5) ** 2,
        )
      },
      (_, u, v) => {
        const shade = (0.26 + 0.58 * bell((v - 0.82) / 0.34)) * bell((i + u - 4) / 3.2)
        return enamel.clone().multiplyScalar(shade * (1 - 0.45 * (2 * u - 1) ** 6))
      },
    )
  }
  const avatar = assemble(mouth, face, texture.png)
  avatar.name = "My avatar"
  avatar.assets = [
    {
      id: "av-portrait-1",
      license: "Private",
      licenseUrl: "",
      credit: "Subject and project owner",
      changes: photo.synthetic
        ? "Appearance from an approved OpenAI edit. Real views supplied facial geometry."
        : "Personalised face geometry and photographic material.",
      notice: "Contains an identifiable likeness. Obtain permission for reuse and distribution.",
      source: "local-portrait",
    },
    {
      id: "mediapipe-topology",
      license: "Apache-2.0",
      licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0",
      credit: "Google MediaPipe contributors",
      changes:
        "Adapted facial connectivity with custom eyelids, oral cavity, contour and expression targets.",
      notice: license,
      source: "@mediapipe/tasks-vision 1.4.0",
    },
  ]
  return avatar
}

export async function reconstruct(
  front: RefPhoto,
  appearance: RefPhoto,
  sides: RefPhoto[],
  expressions: RefPhoto[],
  active: () => boolean,
) {
  if (front.synthetic) throw Error("Select the original front photo first.")
  const main = await scan(front)
  if (Math.abs(main.yaw) > 25)
    throw Error("Choose a front photo facing the camera. Add side views separately.")
  const look = appearance === front ? main : await scan(appearance)
  const realAngles: Scan[] = []
  for (const view of sides) {
    if (!active()) throw Error("Cancelled")
    if (!view.synthetic) realAngles.push(await scan(view))
  }
  if (!active()) throw Error("Cancelled")
  const texture = await material(appearance, look)
  const avatar = buildFace(shape(main, realAngles), look, appearance, texture)
  const c = avatar.controls
  for (const expression of expressions) {
    if (!active()) throw Error("Cancelled")
    const pose = expression.pose
    if (!pose) continue
    const w = (await scan(expression)).weights
    const values = [
      w.jawOpen,
      w.mouthClose,
      w.mouthPucker,
      w.mouthStretchLeft,
      (w.mouthSmileLeft + w.mouthSmileRight) / 2,
      w.eyeBlinkLeft,
      w.eyeBlinkRight,
    ]
    c.presets[pose] = values.map((v) => clamp(v || 0))
  }
  return avatar
}
