import { inspect, type Avatar } from "@av/avatar-format"
import { AvatarRuntime } from "@av/runtime"
// Known correspondences on the original parametric rig. Never infer landmarks
// for third-party topology just from the number of morph targets.
export function lipContact(a: Avatar) {
  const { json: g } = inspect(a.glb)
  const portrait = g.asset.generator === "Assemblavatar Portrait"
  if (
    (!portrait && g.asset.generator !== "Assemblavatar") ||
    g.nodes[1]?.name !== "Expression" ||
    g.meshes[1]?.extras?.targetNames?.[1] !== "lipClose"
  )
    return null
  const rt = new AvatarRuntime(a)
  rt.begin(1, 48000)
  rt.enqueue([{ epoch: 1, sample: 0, pose: [0, 1, 0, 0, 0] }])
  const out = rt.sample({
    epoch: 1,
    sceneTimeMs: 0,
    audibleSample: 0,
    expression: new Float32Array(a.controls.presets.Smile),
    reducedMotion: true,
  })
  const p = g.meshes[1].primitives[0],
    w = out.weights[1]
  const d = new DataView(a.glb.buffer, a.glb.byteOffset)
  const start = 28 + d.getUint32(12, true)
  function at(id: number, vertex: number, axis: number) {
    const acc = g.accessors[id],
      b = g.bufferViews[acc.bufferView]
    if (vertex < 0 || vertex >= acc.count) throw Error("CONTACT_FAILED")
    return d.getFloat32(
      start + (b.byteOffset ?? 0) + (acc.byteOffset ?? 0) + (b.byteStride ?? 12) * vertex + axis * 4,
      true,
    )
  }
  const coord = (index: number, axis: number) =>
    at(p.attributes.POSITION, index, axis) +
    (p.targets ?? []).reduce((n, t, i) => n + w[i] * at(t.POSITION, index, axis), 0)
  const lower = g.accessors[p.attributes.POSITION].count - 5 * 41 * 7
  const span = portrait
    ? Math.abs(coord(61, 0) - coord(291, 0))
    : Math.abs(coord(lower, 0) - coord(lower + 40, 0))
  const result = portrait
    ? [
        [81, 178],
        [13, 14],
        [311, 402],
      ].map(([a, b]) => Math.hypot(...[0, 1, 2].map((axis) => coord(a, axis) - coord(b, axis))) / span)
    : [10, 20, 30].map((i) => Math.abs(coord(lower + i, 1) - coord(lower + 6 * 41 + i, 1)) / span)
  rt.dispose()
  return { values: result, passed: result.every((x) => x <= 0.01) }
}
