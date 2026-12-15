import * as T from "three"
import { baseline } from "@av/avatar-format"
import { portraitMotion } from "./lips"
import { portraitMouth } from "./mouth"

// Only the original Studio portrait has this fixed plate, eight teeth and
// 468 landmarks + 36 subdivided contour strips. Work on the loaded GLB
// buffers, leaving the original archive and its control bindings untouched.
export function fitLegacyPortrait(meshes: [T.Mesh, number][]) {
  const head = meshes.find(([, i]) => i === 0)
  const face = meshes.find(([, i]) => i === 1)?.[0]
  if (!head || !face || meshes.length !== 2) return
  const mesh = head[0]
  const { position, uv } = face.geometry.attributes
  const targets = face.geometry.morphAttributes.position
  const image = (face.material as T.MeshBasicMaterial).map?.image as ImageBitmap | undefined
  if (
    mesh.name !== "Head" ||
    face.name !== "Expression" ||
    mesh.morphTargetInfluences ||
    mesh.geometry.attributes.position.count !== 37 * 13 + 8 * 9 * 6 ||
    position.count !== 468 + 36 * 6 * 49 ||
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
  for (const i of lipIndices) {
    const p = points[i]
    position.setXYZ(i, p.x * 0.1, p.y * 0.1, p.z * 0.1)
    motion(p, i).forEach((v, j) => targets[j].setXYZ(i, v.x * 0.1, v.y * 0.1, v.z * 0.1))
  }
  const mouth = portraitMouth(
    position.array,
    targets.map((a) => a.array),
  )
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
