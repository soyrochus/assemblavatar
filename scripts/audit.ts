import { spawnSync } from "node:child_process"
import { resolve, join } from "node:path"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
const dir = mkdtempSync(join(tmpdir(), "av-audit-"))
const key = "av-canary-" + crypto.randomUUID()
const xdg = join(dir, "cfg")
mkdirSync(join(xdg, "assemblavatar"), { recursive: true })
writeFileSync(join(xdg, "assemblavatar", "config.toml"), 'OPENAI_API_KEY = "file"')
writeFileSync(join(dir, ".env"), "OPENAI_API_KEY=dotenv")
writeFileSync(join(dir, ".env.local"), "OPENAI_API_KEY=wrong")
const moduleFile = resolve("packages/config/index.ts")
const script = join(dir, "loader.ts")
writeFileSync(
  script,
  `import {loadConfig} from ${JSON.stringify(moduleFile)}
const c=loadConfig()
console.log(c.sources.OPENAI_API_KEY,c.values.OPENAI_API_KEY===process.argv[2])`,
)
const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: xdg }
delete env.OPENAI_API_KEY
for (const source of ["os", "dotenv"]) {
  const r = spawnSync(process.execPath, ["run", "--no-env-file", script, source], {
    cwd: dir,
    env: source === "os" ? { ...env, OPENAI_API_KEY: "os" } : env,
  })
  if (r.status !== 0 || r.stdout.toString().trim() !== source + " true")
    throw Error("Launch precedence failed: " + source)
}
const build = spawnSync(process.execPath, ["run", "build"], {
  env: { ...process.env, OPENAI_API_KEY: key },
})
if (build.status !== 0) throw Error("Canary build failed")
for (const folder of ["apps/chat/dist", "apps/studio/dist"]) {
  for await (const file of new Bun.Glob("**/*").scan({ cwd: folder, onlyFiles: true })) {
    if (Buffer.from(await Bun.file(join(folder, file)).arrayBuffer()).includes(key))
      throw Error("Unexpected canary in " + file)
  }
}
console.log("Bun launch precedence and web bundle credential scan passed")
