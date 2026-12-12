import { serve } from "./web"
const building = process.argv[2] === "build"
if (building) await import("./build")
const server = building ? null : await serve(true)
const child = Bun.spawn(
  building
    ? ["bun", "x", "--no-install", "tauri", "build", "--no-bundle"]
    : ["cargo", "run", "--locked", "-p", "assemblavatar"],
  { cwd: building ? "apps/studio" : process.cwd(), stdout: "inherit", stderr: "inherit" },
)
const code = await child.exited
await server?.close()
process.exit(code)
