import { z } from "zod"

// Keep the player's choices and the broker's accepted preset IDs in sync.
// https://developers.openai.com/api/docs/guides/live-conversations#voice-options
// https://developers.openai.com/api/reference/resources/live/methods/create
export const voiceGroups = {
  Standard: [
    ["alloy", "Alloy"],
    ["ash", "Ash"],
    ["ballad", "Ballad"],
    ["cedar", "Cedar"],
    ["coral", "Coral"],
    ["echo", "Echo"],
    ["marin", "Marin"],
    ["sage", "Sage"],
    ["shimmer", "Shimmer"],
    ["verse", "Verse"],
  ],
  Arabic: [
    ["yomna", "Yomna · Egyptian", "Feminine", "1.2"],
    ["nader", "Nader · Egyptian", "Masculine", "1.2"],
  ],
  English: [
    ["pearl", "Pearl · Australian", "Feminine"],
    ["quartz", "Quartz · Australian", "Feminine"],
    ["ripple", "Ripple · Australian", "Masculine"],
    ["halo", "Halo · British", "Feminine"],
    ["vesper", "Vesper · British", "Masculine"],
    ["aabha", "Aabha · Indian", "Feminine", "1.2"],
    ["willow", "Willow · Irish", "Feminine"],
    ["stone", "Stone · Irish", "Masculine"],
    ["gleam", "Gleam · North American", "Feminine"],
    ["meridian", "Meridian · North American", "Masculine"],
    ["beacon", "Beacon · Filipino", "Masculine"],
    ["delta", "Delta · Southern US", "Feminine"],
    ["cinder", "Cinder · Southern US", "Masculine"],
  ],
  French: [
    ["brise", "Brise", "Feminine"],
    ["sillage", "Sillage", "Masculine"],
  ],
  German: [
    ["flitz", "Flitz", "Masculine"],
    ["juni", "Juni", "Feminine"],
    ["nuri", "Nuri", "Feminine"],
  ],
  Hindi: [["nira", "Nira", "Feminine"]],
  Japanese: [
    ["harema", "Harema", "Feminine"],
    ["shida", "Shida", "Masculine"],
  ],
  Korean: [
    ["noeul", "Noeul", "Feminine"],
    ["sandeul", "Sandeul", "Feminine", "1.2"],
  ],
  "Mandarin Chinese": [
    ["bailin", "Bailin", "Feminine", "1.2"],
    ["tanyang", "Tanyang", "Masculine", "1.2"],
  ],
  Portuguese: [
    ["bossa", "Bossa · Brazilian", "Feminine"],
    ["tempo", "Tempo · Brazilian", "Masculine"],
  ],
  Spanish: [
    ["calandria", "Calandria · Argentine", "Feminine"],
    ["compas", "Compás · Argentine", "Masculine"],
    ["hornero", "Hornero · Argentine", "Masculine"],
    ["destello", "Destello · Mexican", "Masculine"],
    ["luciernaga", "Luciérnaga · Mexican", "Feminine"],
    ["senda", "Senda · Spain", "Feminine", "1.2"],
    ["lino", "Lino · Spain", "Masculine", "1.2"],
  ],
  Turkish: [
    ["yaz", "Yaz", "Feminine", "1.2"],
    ["orkun", "Orkun", "Masculine", "1.2"],
  ],
} as const

const presets = Object.entries(voiceGroups).flatMap(([group, voices]) =>
  voices.map(([id, label, presentation, since]) => ({
    id,
    since,
    name: label.split(" · ")[0],
    label: presentation ? label + " · " + presentation : label,
    presentation,
    language: group === "Standard" ? "English" : group,
  })),
)
export const liveVoice = z.enum(presets.map(({ id }) => id))
export const legacyVoiceIds = presets.filter((v) => !v.since).map((v) => v.id)
export type LiveVoice = z.infer<typeof liveVoice>
export function voiceInfo(id: LiveVoice) {
  return presets.find((voice) => voice.id === id)!
}
export function voiceName(id: LiveVoice) {
  return voiceInfo(id).name
}
