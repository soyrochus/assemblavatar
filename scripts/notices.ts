import { join, dirname } from "node:path"
import { readFileSync, readdirSync, existsSync } from "node:fs"
function read(p: string) {
  return readFileSync(p, "utf8")
}
export function webNotices(studio: boolean) {
  const licenses = [read("LICENSE")]
  const modules = [
    "react",
    "react-dom",
    "scheduler",
    "three",
    "lucide-react",
    "zod",
    "marked",
    "@fontsource-variable/dm-sans",
    ...(studio ? ["@tauri-apps/api", "@mediapipe/tasks-vision"] : []),
  ]
  const inventory = modules.map((m) => {
    const root = join("node_modules/.bun/node_modules", m)
    const pkg = JSON.parse(read(join(root, "package.json")))
    const text = read(
      join(root, m === "@tauri-apps/api" ? "LICENSE-MIT" : m === "marked" ? "LICENSE.md" : "LICENSE"),
    )
    licenses.push(m + " " + pkg.version + "\n" + text)
    if (m === "@mediapipe/tasks-vision")
      licenses.push(
        read(join(root, "NOTICE")),
        read("models/Apache-2.0.txt"),
        read("models/vision.json"),
      )
    return { name: m, version: pkg.version, license: pkg.license }
  })
  licenses.push(
    "Speech detector v1 • Assemblavatar contributors, MIT. All coefficients are bundled in source.",
    "Demo audio • Original lines rendered offline by eSpeak NG. No speech engine is bundled.",
  )
  return { inventory, notice: licenses.join("\n\n") }
}
export async function nativeNotices() {
  const host = Bun.spawnSync(["rustc", "-vV"])
    .stdout.toString()
    .match(/host: (.+)/)?.[1]
  if (!host) throw Error("Missing Rust toolchain")
  const r = Bun.spawnSync([
    "cargo",
    "metadata",
    "--format-version",
    "1",
    "--filter-platform",
    host,
    "--locked",
    "--offline",
  ])
  if (r.exitCode !== 0) throw Error(r.stderr.toString())
  const packages = JSON.parse(r.stdout.toString()).packages as Array<{
    name: string
    license: string
    version: string
    manifest_path: string
  }>
  const documents = new Map<string, string[]>()
  const inventory = packages.map(({ name, license, version, manifest_path }) => {
    const d = dirname(manifest_path)
    const texts = readdirSync(d).filter(
      (t) => /^(?:license|licence|notice|copying)(?:[._-]|$)/i.test(t) && existsSync(join(d, t)),
    )
    for (const t of texts) {
      let s: string
      try {
        s = read(join(d, t)).trim()
      } catch {
        continue
      }
      if (!documents.has(s)) documents.set(s, [])
      documents.get(s)!.push(name + " " + version)
    }
    return { name, version, license, noticeFiles: texts }
  })
  await Bun.write("apps/studio/dist/native-dependencies.json", JSON.stringify(inventory, null, 2))
  await Bun.write(
    "apps/studio/dist/native-notices.txt",
    Array.from(documents, ([text, names]) => names.join(", ") + "\n" + text).join("\n\n"),
  )
}
