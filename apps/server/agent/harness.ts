import type { StageName, VerifiedResult } from "@av/protocol"
import type { Profile } from "./profiles"

export type Job = {
  text: string
  earlierSummaries?: string[]
  history: { question: string; answer: string }[]
  conversation?: { role: string; text: string }[]
  previous?: VerifiedResult
  section?: string
  signal: AbortSignal
  progress: (stage: StageName) => void
  approve: (action: string, target: string, digest: string) => Promise<boolean>
}
export type Harness = {
  revision: string
  run: (job: Job) => Promise<VerifiedResult>
  close: () => Promise<void>
}
export type Prepare = (profile: Profile, signal: AbortSignal) => Promise<Harness>
export class Failure extends Error {}
export function code(error: unknown, fallback: string) {
  return error instanceof Failure ? error.message : fallback
}
