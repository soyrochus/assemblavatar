import { type Avatar, baseline, bindings, decode, inspect, MAX_ARCHIVE } from "@av/avatar-format"
import { clean } from "./clean"
import { controls } from "./mesh"
export type Entry = { id: string; name: string; revision: number; personal: boolean }
export function fresh(name: string, personal = false): Entry {
  return { id: "", revision: 0, name, personal }
}
export function fromBase64(s: string) {
  return Uint8Array.from(atob(s), (x) => x.charCodeAt(0))
}
export async function importFile(file: File): Promise<Avatar> {
  if (file.size > MAX_ARCHIVE) throw Error("SIZE")
  const glb = new Uint8Array(await file.arrayBuffer())
  if (file.name.toLowerCase().endsWith(".avatar")) {
    const a = await decode(glb)
    a.glb = await clean(a.glb)
    return a
  }
  // Restricted authoring importer. No opaque external texture payloads.
  const { json, counts } = inspect(glb)

  const c = structuredClone(controls)
  c.channels.forEach((channel) => {
    channel.targets = []
    json.meshes.forEach((mesh, i) => {
      const ti = mesh.extras?.targetNames.indexOf(channel.id) ?? -1
      if (ti >= 0) channel.targets.push([i, ti, 1])
    })
    if (!channel.targets.length) throw Error("MISSING_CONTROL")
  })
  const a = {
    name: "Imported head",
    glb: await clean(glb),
    requiredControls: [...baseline],
    counts,
    controls: c,
    assets: [
      {
        id: "private-rig",
        source: "private-rig",
        license: "Private",
        licenseUrl: "",
        notice: "Check permission before distribution.",
        credit: json.asset.copyright || "Original creator",
        changes: "Control calibration",
      },
    ],
  }
  bindings(c, a, counts)
  return a
}
