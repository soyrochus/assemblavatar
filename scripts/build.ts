import { build } from "vite"
import { webNotices, nativeNotices } from "./notices"
import { verifyAssets } from "./check"
import { ensureVision } from "./vision"
await ensureVision()
await verifyAssets()
for (const name of ["chat", "studio"]) {
  const dir = "apps/" + name
  await build({
    root: dir,
    envDir: false,
    build: {
      assetsInlineLimit: 0,
      target: "es2022",
      chunkSizeWarningLimit: 1100,
      rolldownOptions: {
        onwarn(warning, warn) {
          if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning)
        },
      },
    },
  })
  const { notice, inventory } = webNotices(name === "studio")
  await Bun.write(dir + "/dist/NOTICE.txt", notice)
  await Bun.write(dir + "/dist/dependencies.json", JSON.stringify(inventory, null, 2))
  await Bun.write(dir + "/dist/credits.json", Bun.file("models/assets.json"))
}
await nativeNotices()
