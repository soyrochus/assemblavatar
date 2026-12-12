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
    ["pearl", "Pearl · Australian"],
    ["quartz", "Quartz · Australian"],
    ["ripple", "Ripple · Australian"],
    ["halo", "Halo · British"],
    ["vesper", "Vesper · British"],
    ["willow", "Willow · Irish"],
    ["stone", "Stone · Irish"],
    ["gleam", "Gleam · North American"],
    ["meridian", "Meridian · North American"],
    ["beacon", "Beacon · Filipino"],
    ["delta", "Delta · Southern US"],
    ["cinder", "Cinder · Southern US"],
  ],
  French: [
    ["brise", "Brise"],
    ["sillage", "Sillage"],
  ],
  German: [
    ["flitz", "Flitz"],
    ["juni", "Juni"],
    ["nuri", "Nuri"],
  ],
  Hindi: [["nira", "Nira"]],
  Japanese: [
    ["harema", "Harema"],
    ["shida", "Shida"],
  ],
  Korean: [["noeul", "Noeul"]],
  Portuguese: [
    ["bossa", "Bossa · Brazilian"],
    ["tempo", "Tempo · Brazilian"],
  ],
  Spanish: [
    ["calandria", "Calandria · Argentine"],
    ["compas", "Compás · Argentine"],
    ["hornero", "Hornero · Argentine"],
    ["destello", "Destello · Mexican"],
    ["luciernaga", "Luciérnaga · Mexican"],
  ],
} as const

const presets = Object.values(voiceGroups).flat()
export const liveVoice = z.enum(presets.map(([id]) => id))
export type LiveVoice = z.infer<typeof liveVoice>
export function voiceName(id: LiveVoice) {
  return presets.find(([key]) => key === id)![1].split(" · ")[0]
}
