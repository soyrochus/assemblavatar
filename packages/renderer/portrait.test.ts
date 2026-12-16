import { test, expect } from "bun:test"
import * as T from "three"
import { baseline } from "@av/avatar-format"
import { fitLegacyPortrait } from "./legacy"
import { innerTop, innerBottom, portraitMotion } from "./lips"
import { portraitMouth } from "./mouth"

// Synthetic closed portrait with the Studio vertex layout. Only mouth
// landmarks matter for the fitting pass. Keep personal portraits out of CI.
function fixture(fixed: boolean, calibrated = false) {
  const points = Array.from({ length: 468 }, () => new T.Vector3())
  for (const [i, t] of innerTop.entries()) {
    const x = (i - 5) * 0.064
    points[t].set(x, x * x, 0)
    points[innerBottom[i]].copy(points[t])
  }
  points[61].x = -0.38
  points[291].x = 0.38
  const { motion } = portraitMotion(points, points)
  const count = 468 + 36 * 6 * (fixed ? 49 : 48)
  const position = new Float32Array(count * 3)
  const deltas = baseline.map(() => new Float32Array(count * 3))
  points.forEach((v, i) => {
    v.clone()
      .multiplyScalar(0.1)
      .toArray(position, 3 * i)
    motion(v, i, 1, calibrated).forEach((delta, j) =>
      delta.multiplyScalar(0.1).toArray(deltas[j], i * 3),
    )
  })
  function mesh(name: string, xyz: ArrayLike<number>, poses: ArrayLike<number>[]) {
    const g = new T.BufferGeometry()
    g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3))
    if (poses.length)
      g.morphAttributes.position = poses.map((a, i) => {
        const v = new T.Float32BufferAttribute(a, 3)
        v.name = baseline[i]
        return v
      })
    g.morphTargetsRelative = true
    const m = new T.Mesh(g, new T.MeshBasicMaterial())
    m.name = name
    return m
  }
  const face = mesh("Expression", position, deltas)
  face.geometry.setAttribute("uv", new T.BufferAttribute(new Float32Array(count * 2), 2))
  face.material.map = new T.Texture({ width: 512, height: 512 })
  const mouth = fixed
    ? { position: new Float32Array((37 * 13 + 8 * 9 * 6) * 3), morphs: [] }
    : portraitMouth(position, deltas)
  const head = mesh("Head", mouth.position, mouth.morphs)
  const meshes: [T.Mesh, number][] = [
    [head, 0],
    [face, 1],
  ]
  return { head, face, meshes, targets: face.geometry.morphAttributes.position! }
}

for (const fixed of [true, false])
  test(`calibrate ${fixed ? "fixed" : "paired"} mouth once and keep the lining attached`, () => {
    const { head, meshes, targets } = fixture(fixed)
    const spread = targets[3].array.slice()
    fitLegacyPortrait(meshes)
    expect(meshes[0][1]).toBe(fixed ? 1 : 0)
    expect(targets[0].getY(13) - targets[0].getY(14)).toBeCloseTo(0.0191, 6)
    expect(targets[2].getY(13) - targets[2].getY(14)).toBeCloseTo(0.0104, 6)
    expect(targets[3].array).toEqual(spread)
    const lining = head.geometry.morphAttributes.position!
    for (const [i, top] of innerTop.entries()) {
      for (const [rim, lip] of [
        [i, top],
        [16 * 11 + i, innerBottom[i]],
      ]) {
        for (const [j, attr] of targets.entries()) {
          const a = new T.Vector3().fromBufferAttribute(attr, lip)
          const b = new T.Vector3().fromBufferAttribute(lining[j], rim)
          expect(a.distanceTo(b)).toBeLessThan(1e-7)
        }
      }
    }
    const old = lining[2]
    fitLegacyPortrait(meshes)
    expect(head.geometry.morphAttributes.position![2]).toBe(old)
  })

test("calibrated, edited and unknown layouts keep their original buffers", () => {
  for (const kind of ["calibrated", "edited", "other"]) {
    const { head, targets, meshes } = fixture(false, kind === "calibrated")
    if (kind === "edited") targets[0].setY(82, -0.01)
    if (kind === "other") head.name = "Custom"
    const before = targets[0].array.slice()
    const old = head.geometry.morphAttributes.position![2]
    fitLegacyPortrait(meshes)
    expect(targets[0].array).toEqual(before)
    expect(head.geometry.morphAttributes.position![2]).toBe(old)
  }
})
