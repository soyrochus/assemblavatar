import { invoke } from "@tauri-apps/api/core"
import type { Entry } from "./projects"
import { base64, estimate, type RefPhoto } from "./photos"
import { decode, encode, inspect } from "@av/avatar-format"
import type { AvatarRuntime } from "@av/runtime"
import type { Viewer } from "@av/ui"
export async function desktopSmoke(rt: AvatarRuntime, bytes: Uint8Array, viewport: Viewer) {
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
    const { reconstruct } = await import("./vision/portrait")
    const image = new Image()
    image.src = "data:image/png;base64," + (await invoke<string>("smoke_fixture"))
    await image.decode()
    c.width = c.height = 512
    c.getContext("2d")!.drawImage(image, 0, 0)
    const original = { ...front, w: 512, h: 512, src: c.toDataURL() }
    const textured = await decode(
      await encode(await reconstruct(original, original, [], [], () => true)),
    )
    await viewport.replace(textured)
    ok =
      inspect(textured.glb).json.images?.length === 1 &&
      caps.lookaheadMs === 41 &&
      report.views.length === 2 &&
      report.heldOut?.yaw === -22 &&
      Number.isFinite(report.heldOut.frontal) &&
      Number.isFinite(report.heldOut.combined) &&
      result.iterations > 0 &&
      project.package === saved.package &&
      rig.counts[1] === 7 &&
      Math.abs(smileWeight - 0.83) < 0.001
  } catch (e) {
    const details = e instanceof Error ? [e.message, String(e.cause), e.stack].join(" ") : String(e)
    await invoke("smoke_result", { ok: false, details: details.slice(0, 512) })
    return
  }
  await invoke("smoke_result", { ok })
}
