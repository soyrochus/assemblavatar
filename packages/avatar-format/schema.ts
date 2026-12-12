import { z } from "zod"
export const baseline = [
  "jawOpen",
  "lipClose",
  "lipRound",
  "lipSpread",
  "smile",
  "blinkL",
  "blinkR",
] as const
export const channels = [
  ...baseline,
  "browRaise",
  "cheekRaise",
  "gazeLeft",
  "gazeRight",
  "gazeUp",
  "gazeDown",
] as const
export const poses = ["rest", "closed", "open", "round", "wide"] as const
export const presetNames = ["Neutral", "Smile", "Vowel O", "Listening"] as const
export type Channel = (typeof channels)[number]
const name = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^\x00-\x1f\x7f]+$/u)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const asset = z.strictObject({
  id: name,
  credit: z.string().min(1),
  license: name,
  licenseUrl: z.string(),
  source: z.string().min(1),
  changes: z.string(),
  notice: z.string(),
})
export const manifestSchema = z.strictObject({
  format: z.literal("assemblavatar"),
  version: z.literal("1.0"),
  name,
  requiredControls: z.array(z.enum(channels)).min(7).max(13),
  sha256: z.strictObject({ "model.glb": digest, "controls.json": digest }),
  assets: z.array(asset).min(1).max(64),
})
const index = z.number().int().nonnegative()
const vector = z.array(z.number().min(0).max(1)).min(7).max(13)
export const controlsSchema = z.strictObject({
  channels: z
    .array(
      z.strictObject({
        id: z.enum(channels),
        max: z.number().positive().max(1),
        targets: z
          .array(z.tuple([index, index, z.number().positive().max(2)]))
          .min(1)
          .max(512),
      }),
    )
    .min(7)
    .max(13),
  speech: z.record(z.enum(poses), vector),
  presets: z.record(name, vector),
})
export type Manifest = z.infer<typeof manifestSchema>
export type Controls = z.infer<typeof controlsSchema>
export type Metadata = Pick<Manifest, "name" | "assets" | "requiredControls">
export type Avatar = Metadata & { glb: Uint8Array; controls: Controls; counts: number[] }
export function check(ok: unknown, code = "INVALID_PACKAGE"): asserts ok {
  if (!ok) throw new Error(code)
}
export function bindings(c: Controls, m: Metadata, counts: number[]) {
  const ids: Channel[] = c.channels.map((a) => a.id)
  for (const values of [ids, m.requiredControls, m.assets.map((a) => a.id)])
    check(new Set(values).size === values.length, "DUPLICATE")
  check(
    baseline.every((i) => m.requiredControls.includes(i)) &&
      m.requiredControls.every((i) => ids.includes(i)),
    "MISSING_CONTROL",
  )
  for (const channel of c.channels) {
    const seen = new Set<string>()
    for (const [mi, ti] of channel.targets) {
      const key = mi + "/" + ti
      check(ti < counts[mi] && !seen.has(key), "INVALID_TARGET")
      seen.add(key)
    }
  }
  check(
    Object.keys(c.presets).length <= 32 && presetNames.every((n) => Object.hasOwn(c.presets, n)),
    "PRESETS",
  )
  for (const v of [...Object.values(c.presets), ...Object.values(c.speech)]) {
    check(v.length === ids.length && v.every((x, i) => x <= c.channels[i].max), "OUT_OF_RANGE")
  }
  check(
    [...c.speech.rest, ...c.presets.Neutral].every((x) => !x) &&
      c.speech.closed[ids.indexOf("lipClose")] > 0,
    "INVALID_REST",
  )
  for (const v of Object.values(c.speech))
    check(
      v.every((x, i) => !x || ["jawOpen", "lipClose", "lipRound", "lipSpread"].includes(ids[i])),
      "INVALID_SPEECH",
    )
}
// Zod is the single source for compile-time types and the published interchange schemas.
export function jsonSchemas() {
  return { manifest: z.toJSONSchema(manifestSchema), controls: z.toJSONSchema(controlsSchema) }
}
