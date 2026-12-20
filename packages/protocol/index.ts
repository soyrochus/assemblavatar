import { z } from "zod"
import { legacyVoiceIds, liveVoice } from "./voices"
export { legacyVoiceIds, liveVoice, voiceGroups, voiceInfo, voiceName, type LiveVoice } from "./voices"
export const previewRequest = z.strictObject({ voice: liveVoice })
export const previewRate = 24000
export const maxPreviewBytes = 6 * previewRate * 2
export const capabilities = z.strictObject({
  liveAvailable: z.boolean(),
  lookaheadMs: z.number().int().min(0).max(200),
  // Older brokers omit this field. Unlisted server defaults stay private.
  defaultVoice: liveVoice.nullable().optional(),
  voicePreview: z.boolean().optional(),
  videoInput: z.boolean().optional(),
  speechEagerness: z.boolean().optional(),
  voiceIds: z.array(liveVoice).optional(),
})
export const speechEagerness = z.enum(["low", "medium", "high"])
export type SpeechEagerness = z.infer<typeof speechEagerness>

// Inspect the media sections separately. Neither an audio direction nor a
// codec advertised for a different payload can authorise video transmission.
export function validOfferSdp(sdp: string, video: boolean) {
  const normal = sdp.replaceAll("\r\n", "\n")
  if (!normal.startsWith("v=0\n") || /\r|\0|\n[ \t]|\nM=/.test(normal)) return false
  const [, ...sections] = normal.split("\nm=")
  const seen = new Set<string>()
  for (const section of sections) {
    const [line, ...attributes] = section.split("\n")
    const [kind, port, protocol, ...formats] = line.split(/ +/)
    if (seen.has(kind) || !/^\d+$/.test(port) || Number(port) === 0 || Number(port) > 65535) return false
    seen.add(kind)
    const directions = attributes.filter((a) => /^a=(sendonly|recvonly|sendrecv|inactive)\s*$/i.test(a))
    if (directions.length > 1) return false
    if (kind === "audio") {
      if (directions.length && directions[0] !== "a=sendrecv") return false
    } else if (kind === "application") {
      if (!/^(UDP|TCP)\/DTLS\/SCTP$/i.test(protocol) || formats.join(" ") !== "webrtc-datachannel")
        return false
    } else if (kind === "video" && video) {
      if (directions[0] !== "a=sendonly" || !/^(UDP|TCP)\/TLS\/RTP\/SAVPF$/i.test(protocol)) return false
      const offered = new Set(formats)
      const h264 = attributes.some((a) => {
        const codec = /^a=rtpmap:(\d+) H264\/90000\s*$/i.exec(a)
        return codec && offered.has(codec[1])
      })
      if (!h264) return false
    } else return false
  }
  return seen.has("audio")
}
export function offerFor(extended: boolean) {
  return z.strictObject({
    voice: liveVoice.refine((id) => extended || legacyVoiceIds.includes(id)).optional(),
    speechEagerness: speechEagerness.refine(() => extended).optional(),
    offerSdp: z
      .string()
      .max(65536)
      .refine((sdp) => validOfferSdp(sdp, extended)),
  })
}
export const offer = offerFor(true)
export type LiveOffer = z.infer<typeof offer>
export const answer = z.strictObject({
  sessionId: z.string().min(1),
  answerSdp: z.string().startsWith("v=0"),
})
export type Capabilities = z.infer<typeof capabilities>
export * from "./agent"
