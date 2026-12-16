import { Vector3 as V } from "three"
export const innerTop = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
export const innerBottom = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const bell = (x: number) => Math.exp(-x * x)

// Corresponding columns of the three rings surrounding the inner lip seam.
// On a smiling face, parts of the lower lip can be above the mouth centre.
const upper = [
  innerTop,
  [62, 183, 42, 41, 38, 12, 268, 271, 272, 407, 292],
  [76, 184, 74, 73, 72, 11, 302, 303, 304, 408, 306],
  [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291],
]
const lower = [
  innerBottom,
  [62, 96, 89, 179, 86, 15, 316, 403, 319, 325, 292],
  [76, 77, 90, 180, 85, 16, 315, 404, 320, 307, 306],
  [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291],
]
type Lip = { side: number; arc: number; offset: number; ring: number; contact?: V }

export function portraitMotion(p: V[], appearance: { x: number; y: number }[]) {
  const lips = new Map<number, Lip>()
  const distance = (a: number, b: number) =>
    Math.hypot(appearance[a].x - appearance[b].x, appearance[a].y - appearance[b].y)
  // Use only the open/closed state of the texture. All measurements and
  // contact points stay in the real front view's coordinate system.
  const width = p[61].distanceTo(p[291])
  if (width < 1e-6) throw Error("The portrait has no measurable mouth.")
  const relaxed = Math.abs(p[13].y - p[14].y) < 0.08 * width
  const close = relaxed || distance(13, 14) < 0.08 * distance(61, 291)
  const centre = p[13].clone().lerp(p[14], 0.5)
  innerTop.forEach((v, i) => {
    const contact = p[v].clone().lerp(p[innerBottom[i]], 0.5)
    const span = Math.abs(p[i < 5 ? 78 : 308].x - centre.x)
    const arc = Math.max(0, 1 - ((contact.x - centre.x) / Math.max(span, 1e-6)) ** 2)
    for (const rings of [upper, lower]) {
      const side = rings === upper ? 1 : -1
      const shift = contact.y - p[rings[0][i]].y
      rings.forEach((ring, j) => {
        const index = ring[i]
        lips.set(index, {
          side,
          arc,
          ring: j,
          offset: contact.y - centre.y,
          contact: j === 0 ? contact : undefined,
        })
        if (!close) return
        if (!j) p[index].copy(contact)
        // If a real smile is paired with a closed enhanced portrait, move
        // the adjacent rings too, so the lip texture keeps its thickness.
        else if (!relaxed) p[index].y += shift
      })
    }
  })

  // The five mouth targets in baseline order. All distances are expressed
  // in the eye-centred coordinates used by Studio before GLB export.
  function motion(v: V, index: number, follow = 1, calibrated = true) {
    const edge = lips.get(index)
    const x = (v.x - centre.x) / width,
      y = (v.y - centre.y) / width
    const weight = bell(x / 0.65) * bell(y / 0.35)
    const side = edge?.side ?? (y > 0 ? 1 : -1)
    const arc = edge?.arc ?? weight * clamp(1.35 - Math.abs(x) * 2)
    const jaw = clamp((-y + 0.04) * 1.25) * follow
    // Round vowels bring the corners in and lower the upper lip over the teeth.
    // Ease back into the cheek and chin over the outer rings.
    const inset = edge ? 0.5 - 0.06 * edge.ring : (0.31 * weight) / width
    let drop = edge
      ? (edge.offset + width * (0.098 + (side < 0 ? 0.036 : -0.03) * arc)) * (1 - 0.095 * edge.ring)
      : 0.06 * weight
    // Keep the upper lip over the enamel. Recover the old centre excursions
    // (0.191 and 0.104) on the lower side, tapering into the adjacent rings.
    // The previous paired rig is also evaluated when identifying old exports.
    const taper = calibrated && edge ? 1 - 0.095 * edge.ring : 0
    const travel = arc * taper
    const lowerTravel = side < 0 ? travel : 0
    // Let both corners follow the centre of the opening on O and U.
    // Otherwise an open rounded vowel keeps the high corners of a smile.
    drop += 0.078 * width * (1 - arc) * taper
    drop +=
      0.012 * width * travel + Math.min(0.11 * width, Math.max(0, 0.104 - 0.066 * width)) * lowerTravel
    const lift = bell((Math.abs(x) - 0.54) / 0.47) * bell(y / 0.57)
    const corner = clamp(x * x * 3.4) * bell(y / 0.58) * bell(x / 0.96)
    return [
      new V(0, -0.14 * jaw + (side < 0 ? -0.135 : 0.04) * arc - 0.016 * lowerTravel, -0.048 * jaw),
      edge?.contact ? edge.contact.clone().sub(v) : new V(0, -0.024 * y * weight, 0.008 * weight),
      new V(-inset * (v.x - centre.x), -drop, 0.092 * weight),
      new V(0.205 * x * weight, 0, 0),
      new V(0.18 * x * lift, 0.078 * corner + 0.014 * weight, 0.018 * lift),
    ]
  }
  return { motion, lipIndices: [...lips.keys()] }
}
