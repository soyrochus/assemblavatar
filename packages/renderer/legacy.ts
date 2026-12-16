import * as T from "three"
import { baseline } from "@av/avatar-format"
import { innerTop, innerBottom, portraitMotion } from "./lips"
import { portraitMouth } from "./mouth"

// Only touch loaded Studio geometry. The original archive is never rewritten.
export function fitLegacyPortrait(meshes: [T.Mesh, number][]) {
  const head = meshes.find(([, i]) => i === 0)
  const face = meshes.find(([, i]) => i === 1)?.[0]
  if (!head || !face || meshes.length !== 2) return
  const mesh = head[0]
  const fixed = !mesh.morphTargetInfluences
  const lining = mesh.geometry.morphAttributes.position
  const { position, uv } = face.geometry.attributes
  const targets = face.geometry.morphAttributes.position
  const image = (face.material as T.MeshBasicMaterial).map?.image as ImageBitmap | undefined
  if (
    mesh.name !== "Head" ||
    face.name !== "Expression" ||
    mesh.geometry.attributes.position.count !== (fixed ? 37 * 13 + 8 * 9 * 6 : 11 * 17 + 10 * 13 * 9) ||
    position.count !== 468 + 36 * 6 * (fixed ? 49 : 48) ||
    !uv ||
    !image ||
    !targets ||
    targets.length !== baseline.length ||
    !baseline.every((id, i) => face.morphTargetDictionary?.[id] === i) ||
    ![position, ...targets].every((a) => a instanceof T.BufferAttribute)
  )
    return

  // Restore Studio's eye-centred units and the texture's pixel aspect ratio.
  const points = Array.from({ length: 468 }, (_, i) =>
    new T.Vector3().fromBufferAttribute(position, i).multiplyScalar(10),
  )
  const appearance = points.map((_, i) => ({
    x: uv.getX(i) * image.width,
    y: uv.getY(i) * image.height,
  }))
  const { motion, lipIndices } = portraitMotion(points, appearance)
  if (!fixed) {
    // The first paired rig has a distinctive set of lip deltas. Checking
    // them also skips calibrated files and leaves edited morphs untouched.
    if (
      !lining ||
      lining.length !== baseline.length ||
      !baseline.every((id, i) => mesh.morphTargetDictionary?.[id] === i)
    )
      return
    for (const i of lipIndices) {
      const old = motion(points[i], i, 1, false)
      for (const j of [0, 2]) {
        const actual = new T.Vector3().fromBufferAttribute(targets[j], i).multiplyScalar(10)
        if (actual.distanceTo(old[j]) > 1e-5) return
      }
    }
    for (const [row, ids] of [
      [0, innerTop],
      [16, innerBottom],
    ] as const) {
      for (const [column, i] of ids.entries()) {
        for (const j of [0, 2]) {
          const rim = new T.Vector3().fromBufferAttribute(lining[j], row * 11 + column)
          if (rim.distanceTo(new T.Vector3().fromBufferAttribute(targets[j], i)) > 1e-6) return
        }
      }
    }
  }
  for (const i of lipIndices) {
    const p = points[i]
    if (fixed) position.setXYZ(i, p.x * 0.1, p.y * 0.1, p.z * 0.1)
    motion(p, i).forEach((v, j) => {
      if (fixed || j === 0 || j === 2) targets[j].setXYZ(i, v.x * 0.1, v.y * 0.1, v.z * 0.1)
    })
  }
  const mouth = portraitMouth(
    position.array,
    targets.map((a) => a.array),
  )
  if (!fixed) {
    for (const j of [0, 2]) {
      lining![j] = new T.Float32BufferAttribute(mouth.morphs[j], 3)
    }
    return
  }
  const replacement = new T.BufferGeometry()
  replacement.setAttribute("position", new T.Float32BufferAttribute(mouth.position, 3))
  replacement.setAttribute("color", new T.Float32BufferAttribute(mouth.color, 3))
  replacement.setIndex(mouth.triangles)
  replacement.morphTargetsRelative = true
  replacement.morphAttributes.position = mouth.morphs.map((xs) => new T.Float32BufferAttribute(xs, 3))
  mesh.geometry.dispose()
  mesh.geometry = replacement
  mesh.updateMorphTargets()
  // The old file has no mouth target bindings. Reuse the face weights.
  head[1] = 1
}
