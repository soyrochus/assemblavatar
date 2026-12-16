import { hash } from "../packages/avatar-format"
const assets = []
for (const path of [
  "apps/chat/public/mira.avatar",
  ...[0, 1, 2, 3].map((i) => "packages/audio/clip" + i + ".wav"),
  "packages/audio/detector.ts",
]) {
  const vad = path.endsWith("detector.ts")
  const mesh = path.endsWith(".avatar")
  const file = Bun.file(path)
  assets.push({
    id: path.split("/").at(-1),
    path,
    version: "1",
    sha256: await hash(new Uint8Array(await file.arrayBuffer())),
    credit: "Assemblavatar contributors",
    license: "MIT",
    notice: "LICENSE",
    source: vad ? path : mesh ? "apps/studio/rig.ts" : "packages/audio/clips.json",
    ...(vad ? { bytes: file.size } : {}),
    changes: vad
      ? "Original fixed-coefficient speech detector. All coefficients are included in source."
      : mesh
        ? "Generated from original primitives with Bun and Three.js"
        : "Original rehearsal text rendered with system eSpeak NG, en-us+f3",
    date: vad ? "2026-12-15" : "2026-12-12",
    development: "approved",
    evaluation: "approved",
    distribution: "approved",
    commercial: "approved",
    modification: "approved",
    export: mesh ? "approved" : "denied",
    training: "unknown",
  })
}
await Bun.write("models/assets.json", JSON.stringify(assets, null, 2) + "\n")
