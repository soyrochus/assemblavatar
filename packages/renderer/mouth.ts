import { Color, Vector3 as V } from "three"
import { Surface } from "./surface"
import { innerTop, innerBottom } from "./lips"

// Keep the rim coincident with the actual inner lip edges, including each
// morph delta. Any weighted combination of poses then has the same boundary.
export function portraitMouth(position: ArrayLike<number>, morphs: ArrayLike<number>[]) {
  const mouth = new Surface(true)
  const point = (index: number, pose = -1) => {
    const p = new V().fromArray(position, 3 * index)
    return pose < 0 ? p : p.add(new V().fromArray(morphs[pose], 3 * index))
  }
  const seam = innerTop.map((id, i) => point(id).lerp(point(innerBottom[i]), 0.5))
  const width = seam[0].distanceTo(seam[10])
  const shadow = new Color("#240f15")
  const tongue = new Color("#8f454a")
  const bell = (x: number) => Math.exp(-x * x)
  mouth.grid(
    innerTop.length - 1,
    16,
    "#240f15",
    (u, v, pose) => {
      const i = Math.round(u * (innerTop.length - 1))
      const top = point(innerTop[i], pose),
        bottom = point(innerBottom[i], pose)
      if (v === 0) return top
      if (v === 1) return bottom
      const p = top.lerp(bottom, v)
      // Recess the lining behind the lip. Taper to zero at both corners.
      const depth = Math.min(1, 12 * v, 12 * (1 - v)) * Math.sqrt(4 * u * (1 - u))
      p.z -= width * 0.24 * depth
      return p
    },
    (_, u, v) =>
      shadow
        .clone()
        .lerp(
          tongue,
          bell((u - 0.5) / 0.245) * bell((v - 0.82 + 0.11 * bell((u - 0.5) / 0.19)) / 0.19) * 0.55,
        ),
  )
  // The upper arch stays with the skull. Fit it to this person's lip curve
  // and let the moving lips and lining occlude it as the mouth closes.
  const enamel = new Color("#f6e9dc")
  // Tooth boundaries and lengths are fractions of the inner mouth width.
  const edges = [0, 0.122, 0.216, 0.295, 0.37, 0.45]
  const lengths = [0.039, 0.032, 0.034, 0.025, 0.023]
  for (const side of [-1, 1]) {
    const corner = seam[side < 0 ? 0 : 10]
    const span = corner.x - seam[5].x
    for (let tooth = 0; tooth < edges.length - 1; tooth++) {
      const lateral = (u: number) => edges[tooth] + u * (edges[tooth + 1] - edges[tooth])
      mouth.grid(
        12,
        8,
        "#f6e9dc",
        (u, v) => {
          const t = 2 * lateral(u)
          const p = seam[5].clone().lerp(corner, t * t)
          p.x = seam[5].x + span * t
          const ridge = (2 * u - 1) ** 4
          const tip = tooth === 2 ? 0.022 * (2 * u - 1) ** 2 : 0.013 * ridge
          p.y += width * (0.15 * (1 - v) - lengths[tooth] + tip + side * 0.002 * (u - 0.5))
          p.z -= width * (0.092 + 0.009 * ridge + 0.018 * (1 - v))
          return p
        },
        (_, u, v) => {
          const edge = (2 * u - 1) ** 6
          const light = bell((v - 0.86) / 0.28) * bell((lateral(u) / 0.278) ** 2)
          return shadow.clone().lerp(enamel, light * (0.59 - 0.28 * edge))
        },
      )
    }
  }
  return mouth
}
