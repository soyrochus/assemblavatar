import { schemas } from "./schemas"
import { hash } from "../packages/avatar-format"
import registry from "../models/assets.json"
import vision from "../models/vision.json"
export async function verifyAssets(assets = registry) {
  const expected = [
    "apps/chat/public/mira.avatar",
    "packages/audio/detector.ts",
    ...[0, 1, 2, 3].map((i) => "packages/audio/clip" + i + ".wav"),
  ]
  if (assets.length !== expected.length || expected.some((path) => !assets.some((a) => a.path === path)))
    throw Error("Incomplete asset register")
  for (const asset of [...assets, ...vision]) {
    const file = Bun.file(asset.path)
    if (
      !(await file.exists()) ||
      (await hash(new Uint8Array(await file.arrayBuffer()))) !== asset.sha256 ||
      ("bytes" in asset && asset.bytes !== file.size) ||
      !asset.credit ||
      !asset.license ||
      !asset.source ||
      !asset.notice ||
      !(await Bun.file(asset.notice).exists()) ||
      asset.modification !== "approved" ||
      asset.distribution !== "approved" ||
      asset.commercial !== "approved" ||
      (asset.path.endsWith(".avatar") && asset.export !== "approved")
    )
      throw Error("Asset audit failed: " + asset.id)
  }
}
if (import.meta.main) {
  await verifyAssets()
  await schemas()
  for await (const path of new Bun.Glob("packages/*/*.{ts,tsx}").scan(".")) {
    if ((await Bun.file(path).text()).match(/from ["'].*apps\//))
      throw Error("Dependency on app: " + path)
  }
  await import("./demo")
  console.log("Schema, asset and workspace checks passed")
}
