import registry from "./settings.json"
import { readFileSync } from "node:fs"
import { isAbsolute, join, resolve } from "node:path"
import { homedir } from "node:os"

type Setting = keyof typeof registry
type Flat = Record<string, unknown>
type Source = "os" | "dotenv" | "file" | "default"
export type Config = {
  values: { [K in Setting]: (typeof registry)[K]["default"] }
  sources: Partial<Record<Setting, Source>>
}
const invalid = (where: string): never => {
  throw new Error("CONFIG_INVALID " + where)
}
export function dotenv(text: string) {
  const result: Flat = Object.create(null)
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const s = line.trim()
    if (!s || s.startsWith("#")) continue
    const eq = s.indexOf("="),
      key = s.slice(0, eq).trim(),
      raw = s.slice(eq + 1).trim()
    const quoted = /^['"]/.test(raw)
    if (
      eq < 1 ||
      !/^[a-zA-Z_]\w*$/.test(key) ||
      key in result ||
      (quoted && (raw.length < 2 || raw.at(-1) !== raw[0]))
    )
      invalid("dotenv line " + (index + 1))
    result[key] = quoted ? raw.slice(1, -1) : raw
  }
  return result
}
function parse(key: Setting, v: unknown) {
  const field = registry[key]
  if ("min" in field) {
    if (
      (typeof v !== "number" && typeof v !== "string") ||
      !/^\d+$/.test(String(v)) ||
      Number(v) < field.min ||
      Number(v) > field.max
    )
      return invalid(key)
    return Number(v)
  }
  if (field.type === "prompt") {
    if (typeof v !== "string" || v.length > 4000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))
      return invalid(key)
    return v
  }
  if (field.type === "webPolicy") {
    if (v === true || v === "true") return "true"
    if (v === false || v === "false" || v === "") return "false"
    return invalid(key)
  }
  if (typeof v !== "string" || /[\r\n\x00]/.test(v)) return invalid(key)
  if (field.type === "origin") {
    let url: URL
    try {
      url = new URL(v)
    } catch {
      return invalid(key)
    }
    if (
      url.origin !== v ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      )
    )
      invalid(key)
  }
  if (field.type === "id" && !/^[a-zA-Z0-9._-]{1,100}$/.test(v)) invalid(key)
  if (field.type === "agentModel" && v && !/^[a-zA-Z0-9._-]{1,100}$/.test(v)) invalid(key)
  if (field.type === "profile" && v && !/^[a-z][a-z0-9-]{0,47}$/.test(v)) invalid(key)
  if (field.type === "catalogue" && v && v !== "builtin" && !isAbsolute(v)) invalid(key)
  if (field.type === "workspaceRoot" && v && v !== "." && !isAbsolute(v)) invalid(key)
  if ("options" in field && !field.options.includes(v)) invalid(key)
  return v
}
export function resolveConfig(os: Flat, env: Flat, file: Flat): Config {
  const values: Flat = {},
    sources: Config["sources"] = {}
  for (const key of Object.keys(registry) as Setting[]) {
    const r = registry[key]
    if ("host" in r && r.host === "studio") continue
    const source = Object.hasOwn(os, key)
      ? "os"
      : Object.hasOwn(env, key)
        ? "dotenv"
        : Object.hasOwn(file, key)
          ? "file"
          : "default"
    sources[key] = source
    // The built-in root is relative to the application. An explicit "." still
    // selects the launch directory, which also supplies the working .env file.
    if (source === "default" && key === "ASSEMBLAVATAR_WORKSPACE_ROOT") {
      values[key] = resolve(import.meta.dir, "../..", registry[key].default)
      continue
    }
    try {
      values[key] = parse(key, source === "default" ? r.default : { os, dotenv: env, file }[source][key])
    } catch (error) {
      if (r.type === "retention") {
        values[key] = 0
        continue
      }
      if (
        !["agentModel", "profile", "catalogue", "prompt", "webPolicy", "workspaceRoot"].includes(r.type)
      )
        throw error
      console.warn("CONFIG_INVALID", key, source)
      values[key] = ""
    }
  }
  return { values: values as Config["values"], sources }
}
export function configLocation(os: NodeJS.ProcessEnv, platform = process.platform, home = homedir()) {
  const dir =
    platform === "win32"
      ? os.APPDATA
      : platform === "darwin"
        ? join(home, "Library/Application Support")
        : os.XDG_CONFIG_HOME && isAbsolute(os.XDG_CONFIG_HOME)
          ? os.XDG_CONFIG_HOME
          : join(home, ".config")
  return dir ? join(dir, platform === "linux" ? "assemblavatar" : "Assemblavatar", "config.toml") : null
}
function read(path: string | null, source: string) {
  if (!path) return ""
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return ""
    return invalid(source)
  }
}
export function loadConfig(os = { ...process.env }, cwd = process.cwd()) {
  let file: Flat
  try {
    file = Bun.TOML.parse(read(configLocation(os), "file")) as Flat
  } catch {
    return invalid("file")
  }
  return resolveConfig(os, dotenv(read(join(cwd, ".env"), "dotenv")), file)
}
