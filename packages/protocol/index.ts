import { z } from "zod"
export const capabilities = z.strictObject({
  liveAvailable: z.boolean(),
  lookaheadMs: z.number().int().min(0).max(200),
})
export const offer = z.strictObject({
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
