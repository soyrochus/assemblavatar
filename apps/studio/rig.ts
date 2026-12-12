import { Color, Vector3 as V, CubicBezierCurve3 } from "three"
import { Surface, assemble } from "./mesh"
const { sin, cos, sqrt, abs, exp, PI } = Math
const tau = 2 * PI
export type Fit = {
  width: number
  length: number
  depth: number
  eyes: number
  mouth: number
  nose: number
  skin: string
  hair: string
  iris: string
  atlas?: number[]
}
export const neutral: Fit = {
  width: 1,
  length: 1,
  depth: 1,
  eyes: 1,
  mouth: 1,
  nose: 1,
  skin: "#db8964",
  hair: "#372335",
  iris: "#6a4930",
}
export function makeHead(f: Fit = neutral) {
  const a = new Surface(false),
    b = new Surface(true)
  const hair = f.hair,
    skin = f.skin,
    lip = "#ad3e46",
    eyeliner = "#371c29"
  const shade = (c: string, factor: number) => "#" + new Color(c).multiplyScalar(factor).getHexString()
  const darker = shade(hair, 0.63),
    lighter = shade(hair, 1.52)
  const point = (x: number, y: number, z: number) => new V(x * f.width, y * f.length, z * f.depth)
  function oval(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tint: string,
    angle = 0,
    n = 20,
  ) {
    a.grid(n, n / 2, tint, (u, v) => {
      const th = tau * u,
        ph = (v - 0.5) * PI,
        dx = w * sin(th) * cos(ph),
        dy = h * sin(ph)
      return point(
        x + dx * cos(angle) - dy * sin(angle),
        y + dx * sin(angle) + dy * cos(angle),
        z + d * cos(th) * cos(ph),
      )
    })
  }
  function tube(path: V[], radius: number, tint: string, taper = false) {
    const curve = new CubicBezierCurve3(...path)
    a.grid(32, 10, tint, (u, v) => {
      const mid = curve.getPoint(u),
        dir = curve.getTangent(u)
      const normal = new V(0, 0, 1).cross(dir).normalize(),
        other = normal.clone().cross(dir)
      const r = radius * (taper ? 0.09 + 0.91 * sin(PI * u) ** 0.52 : 1)
      return mid
        .addScaledVector(normal, r * cos(tau * v))
        .addScaledVector(other, r * sin(tau * v))
        .multiply(new V(f.width, f.length, f.depth))
    })
  }
  const g = (v: number) => exp(-v * v)
  function width(y: number) {
    return 0.84 * sqrt(Math.max(0, 1 - ((y - 0.09) / 1.08) ** 2)) * (1 - 0.12 * Math.max(0, -y))
  }
  function ridge(x: number, y: number) {
    return (
      f.nose *
        (0.155 * g(x / 0.102) * g((y + 0.175) / 0.119) +
          0.073 * g(x / 0.075) * g((y + 0.012) / 0.246) +
          0.05 * g(x / 0.157) * g((y + 0.206) / 0.055)) +
      0.047 * g((abs(x) - 0.39) / 0.22) * g((y + 0.23) / 0.17) -
      0.026 * g((abs(x) - 0.31) / 0.19) * g((y - 0.022) / 0.16)
    )
  }
  function depth(x: number, y: number) {
    return (
      0.797 *
        sqrt(Math.max(0, (1 - ((y - 0.09) / 1.08) ** 2) * (1 - (x / Math.max(0.0001, width(y))) ** 2))) +
      0.095 * Math.max(0, -y) +
      ridge(x, y)
    )
  }
  const front = (x: number, y: number, d = 0) => point(x, y, depth(x, y) + d)
  const faceColor = new Color(skin)
  b.grid(
    116,
    84,
    skin,
    (u, v, p) => {
      const ph = (v - 0.5) * PI,
        y = 0.09 + 1.08 * sin(ph),
        x = width(y) * sin((u - 0.5) * tau),
        c = cos((u - 0.5) * tau)
      const jaw = p === 0 ? Math.max(0, Math.min(1, (-y - 0.47) * 2.1)) * Math.max(0, c) : 0
      return point(
        x,
        y - 0.106 * jaw,
        0.797 * cos(ph) * c -
          0.051 * jaw +
          0.095 * Math.max(0, -y) +
          ridge(x, y) * Math.min(1, Math.max(0, c * 3)),
      )
    },
    (pt) => {
      const x = pt.x / f.width,
        y = pt.y / f.length
      const base = faceColor.clone()
      if (pt.z <= 0) return base
      if (f.atlas) {
        const i = 3 * (Math.round((y + 1) * 20) * 33 + Math.round((x + 0.8) * 20))
        if (f.atlas[i] > 0)
          base.lerp(
            new Color().setRGB(f.atlas[i] / 255, f.atlas[i + 1] / 255, f.atlas[i + 2] / 255, "srgb"),
            0.65,
          )
      }
      return base
        .lerp(
          new Color("#e36462"),
          0.48 * g((abs(x) - 0.455) / 0.18) * g((y + 0.21) / 0.128) +
            0.24 * g(x / 0.13) * g((y + 0.215) / 0.075),
        )
        .multiplyScalar(1 - 0.17 * g((abs(x) - 0.32) / 0.19) * g((y - 0.104) / 0.12))
    },
  )
  oval(0, -1.03, -0.05, 0.334, 0.62, 0.34, shade(skin, 0.81))
  oval(0, -1.985, -0.16, 1.392, 0.736, 0.665, "#4d44bc", 0, 56)
  oval(0, -1.347, 0, 0.555, 0.183, 0.504, "#7063e4", 0, 40)
  oval(0, -1.24, 0, 0.499, 0.16, 0.431, "#6b61df", 0, 44)
  for (let i = -9; i <= 9; i++) {
    const x = i * 0.047
    oval(x, -1.26, 0.42 * sqrt(1 - (x / 0.5) ** 2), 0.012, 0.118, 0.016, "#7f70e7", x * 0.28, 10)
  }
  // Crown, swept locks and a loose high bun
  oval(0.065, 0.302, -0.36, 0.98, 1.13, 0.77, darker, 0, 48)
  oval(0.22, 1.265, -0.47, 0.56, 0.487, 0.535, hair, 0.21, 40)
  for (let i = 0; i < 8; i++) {
    const t = (i - 3.5) * 0.094
    oval(0.22 + t, 1.33, -0.46, 0.22, 0.44 - abs(t) * 0.32, 0.52, i % 2 ? hair : lighter, -0.55 + t, 22)
  }
  a.grid(76, 36, hair, (u, v) => {
    const t = u * tau,
      c = cos(t),
      q = sin(t),
      ph = (1 - v) * (1.43 - 0.669 * c + 0.22 * q * c) + v * 0.0001
    return point(0.951 * q * sin(ph), 0.148 + 1.23 * cos(ph), 0.914 * c * sin(ph) - 0.075)
  })
  for (const s of [-1, 1]) {
    const root = new V(-0.23, 0.923, 0.396),
      temple = new V(0.83 * s, 0.012, 0.02)
    for (let k = 0; k < 6; k++) {
      const h = k * 0.067
      tube(
        [
          root.clone().add(new V(0, h * 0.53, -h * 0.5)),
          new V((s === 1 ? 0.12 : -0.61) + h * s, 0.57 + h * 1.6, 0.978 - h * 0.46),
          new V(s * (0.87 + h * 0.42), 0.72 + h * 0.7, 0.58 - h),
          temple.clone().add(new V(0.098 * s, -0.08, -h)),
        ],
        0.175 - k * 0.008,
        [hair, lighter, hair, hair, lighter, hair][k],
      )
    }
    tube(
      [
        new V(s * 0.71, 0.65, 0.44),
        new V(0.923 * s, 0.15, 0.46),
        new V(0.635 * s, -0.113, 0.395),
        new V(0.774 * s, -0.399, 0.269),
      ],
      0.066,
      hair,
      true,
    )
    oval(s * 0.818, -0.153, -0.026, 0.156, 0.237, 0.117, skin, -s * 0.31)
    oval(s * 0.864, -0.142, 0.059, 0.089, 0.147, 0.05, shade(skin, 0.7), -s * 0.31)
    oval(s * 0.866, -0.328, 0.12, 0.038, 0.046, 0.039, "#ffd585")
    a.grid(32, 8, "#ffc453", (u, v) => {
      const r = 0.121 + 0.018 * cos(tau * v)
      return point(
        s * (0.87 + r * 0.79 * cos(tau * u)),
        -0.445 + r * sin(tau * u),
        0.125 + 0.018 * sin(tau * v),
      )
    })
    for (let i = 0; i < 7; i++) {
      const x = s * (0.257 + i * 0.041),
        y = -0.18 - 0.078 * (0.5 + 0.5 * sin(i * 27 + s))
      oval(x, y, depth(x, y) + 0.003, 0.009, 0.009, 0.006, shade(skin, 0.58), 0, 8)
    }
    const x = s * 0.084
    oval(x, -0.226, depth(x, -0.226) + 0.002, 0.032, 0.011, 0.007, "#904337", s * 0.22, 12)
    const cx = 0.309 * f.eyes * s
    const eye = (u: number, v: number, p: number) =>
      front(cx + s * u, 0.021 + 0.071 * u + (p === (s === 1 ? 5 : 6) ? 0.045 : 1) * v, -0.001)
    const dot = (u: number, v: number, w: number, h: number, d: number, tint: string) => {
      b.grid(28, 6, tint, (i, j, p) => {
        const x = u + cos(i * tau) * w * j,
          y = v + sin(i * tau) * h * j
        const pt = eye(x, y, p)
        pt.z += f.depth * (0.018 + d + 0.034 * (1 - (x / 0.22) ** 2 - (y / 0.14) ** 2))
        if (p === (s === 1 ? 5 : 6)) pt.z -= 0.015
        return pt
      })
    }
    dot(0, 0, 0.198, 0.104, 0, "#fff8ea")
    dot(-0.016, 0.005, 0.093, 0.101, 0.006, "#301c2c")
    dot(-0.016, 0.003, 0.081, 0.088, 0.011, f.iris)
    dot(-0.017, 0.012, 0.055, 0.069, 0.016, "#150f1a")
    dot(-0.018 - s * 0.03, 0.047, 0.021, 0.021, 0.022, "#ffffff")
    dot(-0.015 + s * 0.031, -0.018, 0.009, 0.009, 0.022, "#ffefdf")
    b.grid(32, 3, eyeliner, (i, j, p) => {
      const x = i * 2.15 - 1
      const y = 0.098 * sqrt(Math.max(0, 1 - x * x)) + (x > 1 ? 0.25 * (x - 1) : 0)
      const pt = eye(0.198 * x, y, p)
      pt.y += 0.023 * f.length * (j - 0.5) * (1 + 0.3 * x)
      pt.z += f.depth * (p === (s === 1 ? 5 : 6) ? 0.066 : 0.025)
      return pt
    })
    b.grid(24, 3, "#75392e", (i, j, p) => {
      const x = i * 2 - 1,
        pt = eye(0.192 * x, -0.104 * sqrt(1 - x * x), p)
      pt.y += 0.006 * (j - 0.5)
      pt.z += 0.021
      return pt
    })
    a.grid(30, 4, darker, (u, v) => {
      const x = cx + s * (u - 0.5) * 0.392,
        y =
          0.24 +
          0.075 * sin(u * PI) -
          0.015 * u +
          (0.027 * (1 - u) + 0.04 * sin(PI * u) ** 0.45 + 0.002) * (v - 0.5)
      return front(x, y, 0.025)
    })
  }
  // A curved mouth aperture with separate lip, tooth and tongue surfaces.
  function mouth(u: number, v: number, p: number, layer: number) {
    const t = u * 2 - 1,
      arc = 1 - t * t
    const jaw = +(p === 0),
      seal = +(p === 1),
      round = +(p === 2),
      spread = +(p === 3),
      smile = +(p === 4)
    const x = t * (0.259 + 0.105 * smile + 0.076 * spread - 0.137 * round) * f.mouth
    const center = -0.486 + (0.035 + 0.107 * smile - 0.034 * round) * t * t - 0.085 * jaw
    const gap = (0.004 + 0.147 * jaw + 0.03 * round + 0.025 * smile - 0.004 * seal) * arc ** 0.72
    let y = center + gap * (2 * v - 1)
    if (layer === 1)
      y = center + gap + (0.03 + 0.019 * sin(abs(t) * 6)) * (0.2 + 0.8 * arc) * arc ** 0.35 * v
    if (layer === 2) y = center - gap - 0.055 * arc ** 0.71 * v
    if (layer === 3) y = center + gap * (0.33 + 0.67 * v)
    if (layer === 4) y = center - gap * (0.63 + 0.37 * v)
    return front(
      x,
      y,
      0.015 +
        round * 0.043 +
        (layer === 1 || layer === 2 ? 0.016 * sin(v * PI) + 0.012 : layer > 2 ? 0.005 : 0),
    )
  }
  ;["#481929", lip, "#d45156", "#fff2df", "#bd464f"].forEach((col, k) =>
    b.grid(40, 6, col, (u, v, p) => mouth(u, v, p, k)),
  )
  return assemble(a, b)
}
