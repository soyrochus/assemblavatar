import { invoke } from "@tauri-apps/api/core"
import type { Entry } from "./projects"
import { base64, estimate, type RefPhoto } from "./photos"
import { decode } from "@av/avatar-format"
import type { AvatarRuntime } from "@av/runtime"
export async function desktopSmoke(rt: AvatarRuntime, bytes: Uint8Array) {
  const caps = await invoke<{ smoke: boolean; lookaheadMs: number }>("capabilities")
  if (!caps.smoke) return
  let ok = false
  try {
    const rig = await decode(bytes)
    const expression = new Float32Array(rig.controls.presets.Smile)
    const frame = rt.sample({
      epoch: rt.epoch,
      expression,
      reducedMotion: true,
      sceneTimeMs: 0,
      audibleSample: null,
    })
    const smileWeight = frame.weights[1][4]
    const project = {
      version: 1,
      entry: { id: "", name: "Desktop test", personal: false, revision: 0 },
      calibration: {},
      package: base64(bytes),
    }
    const entry = await invoke<Entry>("save_project", { project })
    const saved = await invoke<typeof project>("open_project", { id: entry.id })
    await invoke("delete_project", { id: entry.id, revision: entry.revision })
    const c = document.createElement("canvas")
    c.height = c.width = 300
    c.getContext("2d")!.fillRect(0, 0, 300, 300)
    const front: RefPhoto = {
      src: c.toDataURL(),
      w: 300,
      h: 300,
      role: "Front",
      synthetic: false,
      yaw: 0,
      marks: [
        [110, 150],
        [190, 150],
        [150, 177],
        [115, 212],
        [185, 212],
        [150, 280],
        [47, 174],
        [253, 174],
        [150, 51],
      ],
    }
    const { result, report } = await estimate(
      [
        front,
        { ...front, role: "Angle", yaw: 18 },
        { ...front, role: "Evaluation", yaw: -22 },
        { ...front, role: "Angle", synthetic: true, marks: [] },
      ],
      "smoke",
      () => true,
    )
    ok =
      caps.lookaheadMs === 41 &&
      report.views.length === 2 &&
      report.heldOut?.yaw === -22 &&
      Number.isFinite(report.heldOut.frontal) &&
      Number.isFinite(report.heldOut.combined) &&
      result.iterations > 0 &&
      project.package === saved.package &&
      rig.counts[1] === 7 &&
      Math.abs(smileWeight - 0.83) < 0.001
  } finally {
    await invoke("smoke_result", { ok })
  }
}
