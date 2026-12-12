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
  English: [
    ["pearl", "Pearl · Australian", "Feminine"],
    ["quartz", "Quartz · Australian", "Feminine"],
    ["ripple", "Ripple · Australian", "Masculine"],
    ["halo", "Halo · British", "Feminine"],
    ["vesper", "Vesper · British", "Masculine"],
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
  Korean: [["noeul", "Noeul", "Feminine"]],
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
  ],
} as const

const presets = Object.entries(voiceGroups).flatMap(([group, voices]) =>
  voices.map(([id, label, presentation]) => ({
    id,
    name: label.split(" · ")[0],
    label: presentation ? label + " · " + presentation : label,
    presentation,
    language: group === "Standard" ? "English" : group,
  })),
)
export const liveVoice = z.enum(presets.map(({ id }) => id))
export type LiveVoice = z.infer<typeof liveVoice>
export function voiceInfo(id: LiveVoice) {
  return presets.find((voice) => voice.id === id)!
}
export function voiceName(id: LiveVoice) {
  return voiceInfo(id).name
}
