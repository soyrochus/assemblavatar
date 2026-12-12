import { parse, pack, unpack, hash, canonical, enc } from "./binary"
import { inspect } from "./glb"
import { check, manifestSchema, controlsSchema, bindings, type Avatar } from "./schema"
export * from "./schema"
export { inspect, hash }
export { pixels } from "./glb"
export { MAX_ARCHIVE } from "./binary"
export async function encode(a: Avatar) {
  const controls = controlsSchema.parse(a.controls)
  const bytes = enc.encode(canonical(controls))
  const glb = a.glb
  const manifest = manifestSchema.parse({
    name: a.name,
    assets: a.assets,
    requiredControls: a.requiredControls,
    version: "1.0",
    format: "assemblavatar",
    sha256: { "model.glb": await hash(glb), "controls.json": await hash(bytes) },
  })
  bindings(controls, manifest, inspect(glb).counts)
  return pack([enc.encode(canonical(manifest)), bytes, glb])
}
export async function decode(data: Uint8Array): Promise<Avatar> {
  const [meta, bytes, glb] = unpack(data)
  const raw = parse(meta)
  check((raw as { version?: string })?.version === "1.0", "UNSUPPORTED_VERSION")
  const m = manifestSchema.parse(raw)
  check(
    (await hash(bytes)) === m.sha256["controls.json"] && (await hash(glb)) === m.sha256["model.glb"],
    "BAD_DIGEST",
  )
  const controls = controlsSchema.parse(parse(bytes))
  const { counts } = inspect(glb)
  bindings(controls, m, counts)
  return { glb, controls, counts, name: m.name, assets: m.assets, requiredControls: m.requiredControls }
}
