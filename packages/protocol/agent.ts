import { z } from "zod"
import { Lexer, type Token } from "marked"

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
export const profileId = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,47}$/)
  .refine((v) => v !== "none")
const mode = z.enum(["text", "live"])
const label = z.string().min(1).max(200)
const profile = z.strictObject({
  id: profileId,
  label,
  description: label,
  scopeLabel: label,
  capabilities: z.array(label),
  services: z.array(label),
  modes: z.array(mode),
})
export type PublicProfile = z.infer<typeof profile>
export const agentPrompt = z
  .string()
  .max(4000)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/)
export const catalogue = z.strictObject({
  version: z.literal(4),
  historyDays: z.int().min(0).max(365),
  agent: profile.nullable(),
  defaultPrompt: agentPrompt,
  selectAgent: z.boolean(),
  allowWeb: z.boolean(),
  allowFolder: z.boolean(),
  workspaces: z.array(z.strictObject({ id: profileId, label, online: z.boolean() })).max(32),
})
export type AgentSetup = z.infer<typeof catalogue>
// "." is the server's browsing root. No absolute host paths or file bytes cross this API.
export const relativeEntry = z
  .string()
  .min(1)
  .max(200)
  .refine((path) =>
    path
      .split("/")
      .every(
        (name) =>
          !!name &&
          !name.startsWith(".") &&
          !/[\\\p{Cc}\p{Cf}]/u.test(name) &&
          !/^(?:localfixture|node_modules|target|dist|build|vendor|coverage|__pycache__|venv|env|secrets?|credentials?|private)(?:$|\.)/i.test(
            name,
          ),
      ),
  )
export const directoryPath = z.union([z.literal("."), relativeEntry])
export const browseRequest = z.strictObject({
  path: directoryPath,
  offset: z.int().nonnegative().default(0),
})
const directory = z.strictObject({ path: directoryPath, id })
export const browseResult = z.strictObject({
  root: label,
  directory,
  entries: z.array(z.strictObject({ name: label, folder: z.boolean() })).max(100),
  total: z.int().nonnegative(),
})
export type DirectoryPage = z.infer<typeof browseResult>

export const createAgent = z
  .strictObject({
    profileId: z.literal("agent"),
    mode,
    requestId: id,
    prompt: agentPrompt.optional(),
    web: z.boolean().default(false),
    workspaceId: profileId.optional(),
    directory: directory.optional(),
  })
  .refine(({ directory, workspaceId }) => !directory || !workspaceId)
export type AgentRequest = z.infer<typeof createAgent>
export const liveRequestId = id
export type SessionMode = z.infer<typeof mode>
export const grant = z.strictObject({ id, token: id, expiresAt: z.iso.datetime() })
export const cursor = z.strictObject({ generation: z.int().positive(), after: z.int().nonnegative() })
export const endAgent = z.strictObject({ commandId: id })
const key = { taskId: id, revision: z.int().positive() }
export type TaskKey = { taskId: string; revision: number }
const source = z.strictObject({
  id,
  label,
  revision: label,
  firstLine: z.int().positive(),
  lastLine: z.int().positive(),
  url: z
    .string()
    .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[a-f0-9]{40}\/[\w.%/-]+#L\d+-L\d+$/)
    .optional(),
})
export type Source = z.infer<typeof source>
const webLink = z.strictObject({
  title: label,
  url: z
    .string()
    .max(2048)
    .refine((raw) => {
      try {
        const u = new URL(raw)
        return u.protocol === "https:" && !!u.host && !u.username && !u.password && !/[\\\s]/.test(raw)
      } catch {
        return false
      }
    }),
})
// Hosted search can name a feed without a public URL. Feed IDs are display data.
export const webFeed = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
export const webReference = z.union([webLink, z.strictObject({ feed: webFeed })])
export type WebReference = z.infer<typeof webReference>
const result = z.strictObject({
  // Absent when no search ran. An empty list means a completed search without citations.
  web: z.array(webReference).max(12).optional(),
  resultId: id,
  outcome: z.enum(["answered", "clarification", "unavailable"]),
  title: z.string().min(1).max(100),
  spokenSummary: z.string().max(640).nullable(),
  panelMarkdown: z.string().min(1).max(24576),
  sources: z.array(source).max(12),
})
export type VerifiedResult = z.infer<typeof result>
const header = result.omit({ web: true, panelMarkdown: true, sources: true }).extend({
  webSearched: z.boolean().optional(),
  webCount: z.int().min(0).max(12),
  sourceCount: z.int().min(0).max(12),
})
export type ResultHeader = z.infer<typeof header>
export function resultHeader(r: VerifiedResult): ResultHeader {
  const { resultId, outcome, title, spokenSummary } = r
  return {
    resultId,
    outcome,
    title,
    spokenSummary,
    ...(r.web ? { webSearched: true } : {}),
    webCount: r.web?.length ?? 0,
    sourceCount: r.sources.length,
  }
}
export const reportBody = result.pick({ panelMarkdown: true, web: true })
export const reportSources = result.pick({ sources: true, web: true })
export const resultQuery = result.pick({ resultId: true })
const position = z.int().nonnegative()
export const archiveRequest = z.strictObject({ before: position.optional() })
export const historyRequest = archiveRequest
  .extend({ after: position.optional() })
  .refine((q) => q.before === undefined || q.after === undefined)
export type HistoryRequest = z.infer<typeof historyRequest>
// A late caller fragment can continue the preceding bubble without changing
// an already published history position. Absent on older conversations.
const userJoin = z.enum(["", " "]).optional()
const entry = z.strictObject({
  position,
  at: position,
  kind: z.enum(["user", "avatar", "typed", "activity", "notice", "answer"]),
  text: z.string().max(4000),
  userJoin,
  result: header.optional(),
})
export type TimelineEntry = z.infer<typeof entry>
export const historyPage = z.strictObject({
  last: position,
  entries: z.array(entry).max(20),
  draft: z
    .strictObject({ kind: z.enum(["user", "avatar"]), text: z.string().max(4000), userJoin })
    .optional(),
})
export type HistoryPage = z.infer<typeof historyPage>
export const archives = z
  .array(z.strictObject({ id, mode, started: position, cursor: position }))
  .max(20)
export type Archive = z.infer<typeof archives>[number]

export const stage = z.enum(["preparing", "reading", "working", "writing"])
export type StageName = z.infer<typeof stage>
const approval = z.strictObject({
  approvalId: id,
  action: label,
  target: label,
  expiresAt: z.iso.datetime(),
})
export type Approval = z.infer<typeof approval>

function command<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.strictObject({ commandId: id, type: z.literal(type), ...shape })
}
export const agentCommand = z.discriminatedUnion("type", [
  command("turn.submit", {
    text: z
      .string()
      .min(1)
      .max(4000)
      .refine((t) => !!t.trim()),
    previousResultId: id.optional(),
  }),
  command("turn.cancel", key),
  command("failure.received", key),
  command("result.received", { ...key, resultId: id }),
  command("result.explain", { resultId: id, section: z.int().nonnegative() }),
  command("approval.decide", { ...key, approvalId: id, decision: z.enum(["approve", "deny"]) }),
  command("speech.preference", { mode: z.enum(["brief", "console-only"]) }),
  command("speech.stop", { taskId: id.optional(), revision: key.revision.optional() }),
  command("audio.activity", {
    user: z.boolean(),
    speaker: z.boolean(),
    muted: z.boolean(),
    generation: z.int().positive(),
  }),
  command("results.clear", {}),
])
export type AgentCommand = z.infer<typeof agentCommand>
type OmitId<T> = T extends unknown ? Omit<T, "commandId"> : never
export type Command = OmitId<AgentCommand>
const empty = z.strictObject({})
// These application-owned notices are the only failure text sent to Live.
// Do not forward SDK exceptions, rejected model output or tool arguments.
const notices: Record<string, string> = {
  ACCESS_DENIED: "Permission to perform this task was denied.",
  AGENT_TIMEOUT: "The agent timed out before it could finish. Please try again.",
  BUDGET_EXCEEDED: "The agent reached its request limit. Please try later.",
  REPEAT_QUESTION: "I couldn’t capture the question. Please repeat it or type it in the console.",
  INVALID_RESULT: "I couldn’t verify the agent’s answer. Please try again.",
  MODEL_UNAVAILABLE:
    "The agent could not complete the request. Check the model connection and try again.",
  WEB_SEARCH_FAILED: "The web search failed. I couldn’t check the requested information.",
}
export function failureNotice(code: string) {
  return Object.hasOwn(notices, code) ? notices[code] : "The agent could not complete this task."
}
const problem = z.strictObject({ code: id })
function event<T extends string, S extends z.ZodType>(type: T, payload: S) {
  return z.strictObject({ type: z.literal(type), payload })
}
function task<T extends string, S extends z.ZodType>(type: T, payload: S) {
  return z.strictObject({ type: z.literal(type), ...key, payload })
}
const update = z.discriminatedUnion("type", [
  event("session.expiring", empty),
  event("session.preparing", empty),
  event("session.ready", z.strictObject({ scopeLabel: label, revision: label })),
  event("live.attached", empty),
  event("session.closed", problem),
  event("heartbeat", empty),
  event("results.cleared", empty),
  task("task.started", z.strictObject({ commandId: id.optional() })),
  task("task.progress", z.strictObject({ stage })),
  task("approval.requested", approval),
  task("approval.resolved", empty),
  event("history.changed", z.strictObject({ last: position, spoken: z.boolean() })),
  task("result.ready", header),
  task("task.failed", problem),
  task("task.cancelled", empty),
  task("task.superseded", empty),
  task("speech.queued", empty),
  task("speech.contextAccepted", empty),
  task("speech.skipped", empty),
])
export type Update = z.infer<typeof update>
const all = z.union([
  update,
  event("snapshot.begin", empty),
  event("snapshot.item", update),
  event("snapshot.end", empty),
])
export type Message = z.infer<typeof all>
export type Packet = Message & { seq: number; generation: number }
export function parsePacket(line: string): Packet {
  const { seq, generation, ...event }: Packet = JSON.parse(line)
  cursor.parse({ after: seq, generation })
  return { ...all.parse(event), seq, generation }
}

// Both endpoints use these indices. Render only an explicit subset of the token tree.
export function blocks(markdown: string): Token[] {
  try {
    return Lexer.lex(markdown, { gfm: true }).filter((t) => t.type !== "space")
  } catch {
    return [{ type: "text", text: markdown, raw: markdown }]
  }
}

// A transport chunk may end anywhere, including in the middle of a UTF-8 character.
export function packetDecoder() {
  const decoder = new TextDecoder("utf8", { fatal: true })
  let buffered = "",
    bytes = 0
  return function* decode(chunk: Uint8Array) {
    let from = 0
    while (from < chunk.length) {
      const end = chunk.indexOf(10, from)
      const part = chunk.subarray(from, end === -1 ? chunk.length : end)
      bytes += part.byteLength
      if (bytes >= 65536) throw Error("Agent event too large")
      buffered += decoder.decode(part, { stream: end === -1 })
      if (end === -1) return
      yield parsePacket(buffered)
      buffered = ""
      bytes = 0
      from = end + 1
    }
  }
}
