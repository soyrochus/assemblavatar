import { z } from "zod"
import { liveVoice } from "./voices"
export { liveVoice, voiceGroups, voiceInfo, voiceName, type LiveVoice } from "./voices"
export const previewRequest = z.strictObject({ voice: liveVoice })
export const previewRate = 24000
export const maxPreviewBytes = 6 * previewRate * 2
export const capabilities = z.strictObject({
  liveAvailable: z.boolean(),
  lookaheadMs: z.number().int().min(0).max(200),
  // Older brokers omit this field. Unlisted server defaults stay private.
  defaultVoice: liveVoice.nullable().optional(),
  voicePreview: z.boolean().optional(),
})
export const offer = z.strictObject({
  voice: liveVoice.optional(),
  offerSdp: z
    .string()
    .max(65536)
    .startsWith("v=0")
    .refine((s) => /^m=audio /m.test(s) && !/^m=video /m.test(s)),
})
export const answer = z.strictObject({
  sessionId: z.string().min(1),
  answerSdp: z.string().startsWith("v=0"),
})
export type Capabilities = z.infer<typeof capabilities>
export * from "./agent"
