import {
  browseRequest,
  historyRequest,
  archiveRequest,
  resultQuery,
  agentCommand,
  createAgent,
  cursor,
  endAgent,
  type offerFor,
  type LiveOffer,
  liveRequestId,
} from "@av/protocol"
import type { Config } from "@av/config"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { History, type Reader } from "./history"
import type { Prepare } from "./harness"
import { agentSettings } from "./profiles"
import { browse } from "./directory"
import { Session } from "./session"
import { attach, instructions } from "./voice"

export type AgentOptions = { historyDirectory?: string; prepare?: Prepare; connect?: typeof attach }
const digest = (token: string) => createHash("sha256").update(token).digest()
type Entry = { subject: string; hash: Buffer; session: Session }
type Context = {
  subject: string
  req: Request
  path: string
  value: unknown
  fail: (status: number, code: string) => Response
  send: (status: number, value: unknown) => Response
  quota: () => boolean
  live: (input: LiveOffer, instructions: string, signal: AbortSignal) => Promise<Response>
}
export function routes(
  v: Config["values"],
  dev: boolean,
  limited: (id: string, n: number) => boolean,
  options: AgentOptions,
  offer: ReturnType<typeof offerFor>,
) {
  const agentOffer = offer.extend({ requestId: liveRequestId })
  const { settings, configure, root, workspaceRoots } = agentSettings(v, dev)
  let history: History
  try {
    history = new History(settings.historyDays, options.historyDirectory, workspaceRoots)
  } catch {
    console.warn("Local chat history unavailable. Using session memory.")
    settings.historyDays = 0
    history = new History()
  }
  const active = new Map<string, Entry>()
  const recent = new Map<string, number>()
  const expired = new Map<string, { subject: string; hash: Buffer; until: number; reason: string }>()
  const prepare: Prepare =
    options.prepare ?? (async (p, signal) => (await import("./openai")).adapter(v)(p, signal))
  return {
    close() {
      for (const entry of active.values()) entry.session.end("SHUTDOWN")
      history.close()
    },
    async handle({ subject, req, path, value, fail, send, quota, live }: Context) {
      const cookie = req.headers.get("cookie")?.match(/(?:^|;\s*)av_history=([\w-]{43})(?:;|$)/)?.[1]
      const owner =
        settings.historyDays && cookie
          ? digest(v.ASSEMBLAVATAR_CHAT_ORIGIN + "\0" + subject + "\0" + cookie).toString("hex")
          : ""
      function read(source: Reader, action: string) {
        if (action === "history") {
          const q = historyRequest.safeParse(value)
          return q.success ? send(200, source.page(q.data)) : fail(400, "BAD_REQUEST")
        }
        const q = resultQuery.safeParse(value)
        if (!q.success) return fail(400, "BAD_REQUEST")
        const result = source.result(q.data.resultId)
        if (!result) return fail(404, "NOT_FOUND")
        const { panelMarkdown, web, sources } = result
        return send(200, action === "result" ? { panelMarkdown, web } : { sources, web })
      }
      if (path === "/api/v1/agent/profiles") {
        if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length)
          return fail(400, "BAD_REQUEST")
        const response = send(200, settings)
        if (settings.historyDays)
          response.headers.set(
            "Set-Cookie",
            "av_history=" +
              (cookie ?? randomBytes(32).toString("base64url")) +
              "; Path=/api/v1/agent; HttpOnly; SameSite=Strict; Max-Age=34560000" +
              (v.ASSEMBLAVATAR_CHAT_ORIGIN.startsWith("https:") ? "; Secure" : ""),
          )
        return response
      }
      if (path === "/api/v1/agent/archive") {
        if (!owner) return fail(404, "NOT_FOUND")
        const q = archiveRequest.safeParse(value)
        return q.success ? send(200, history.list(owner, q.data.before)) : fail(400, "BAD_REQUEST")
      }
      const archived = path.match(
        /^\/api\/v1\/agent\/archive\/([\w-]+)\/(history|result|sources|delete)$/,
      )
      if (archived) {
        const [, id, action] = archived
        const reader = owner && history.archive(owner, id)
        if (!reader) return fail(404, "NOT_FOUND")
        if (action === "delete") {
          if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length)
            return fail(400, "BAD_REQUEST")
          return send(200, { deleted: history.delete(owner, id) })
        }
        return read(reader, action)
      }
      if (path === "/api/v1/agent/directories") {
        if (!settings.allowFolder) return fail(403, "ACCESS_DENIED")
        const data = browseRequest.safeParse(value)
        if (!data.success) return fail(400, "BAD_REQUEST")
        if (limited("browse:" + subject, 90)) return fail(429, "RATE_LIMIT")
        try {
          const signal = AbortSignal.any([req.signal, AbortSignal.timeout(5000)])
          return send(200, await browse(root, data.data.path, data.data.offset, signal))
        } catch {
          return fail(404, "WORKSPACE_UNAVAILABLE")
        }
      }
      if (path === "/api/v1/agent/sessions") {
        if (settings.historyDays && !owner) return fail(403, "HISTORY_COOKIE_REQUIRED")
        if (!settings.agent) return fail(503, "AGENT_UNAVAILABLE")
        const data = createAgent.safeParse(value)
        if (!data.success) return fail(400, "BAD_REQUEST")
        for (const [k, t] of recent) if (t < Date.now()) recent.delete(k)
        for (const [k, e] of expired) if (e.until < Date.now()) expired.delete(k)
        const request = subject + ":" + data.data.requestId
        if (recent.has(request) || [...active.values()].some((e) => e.subject === subject))
          return fail(409, "SESSION_CONFLICT")
        const profile = configure(data.data)
        if (!profile) return fail(422, "UNAVAILABLE_OPTION")
        if (quota()) return fail(429, "RATE_LIMIT")
        const id = crypto.randomUUID(),
          token = randomBytes(32).toString("base64url"),
          hash = digest(token)
        recent.set(request, Date.now() + 1800000)
        const session = new Session(
          profile,
          data.data.mode,
          prepare,
          history.start(id, data.data.mode, owner),
          () => limited("task:" + subject, 12) || limited("project-tasks", 40),
          (reason) => {
            active.delete(id)
            expired.set(id, { subject, hash, reason, until: Date.now() + 60000 })
          },
        )
        active.set(id, { hash, subject, session })
        return send(201, { id, token, expiresAt: new Date(session.expiresAt).toISOString() })
      }
      const match = path.match(
        /^\/api\/v1\/agent\/sessions\/([\w-]+)\/(events|commands|live|end|history|result|sources)$/,
      )
      if (!match) return fail(404, "NOT_FOUND")
      const [, id, action] = match
      const token = req.headers.get("authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1]
      const entry = active.get(id) ?? expired.get(id)
      if (!entry || !token || entry.subject !== subject || !timingSafeEqual(entry.hash, digest(token)))
        return fail(404, "NOT_FOUND")
      if (!("session" in entry))
        return fail(410, entry.reason === "WORKSPACE_UNAVAILABLE" ? entry.reason : "SESSION_EXPIRED")
      const { session } = entry
      switch (action) {
        case "history":
        case "result":
        case "sources":
          return read(session, action)
        case "events": {
          const c = cursor.safeParse(value)
          if (!c.success) return fail(400, "BAD_REQUEST")
          return session.stream(c.data.after, c.data.generation) ?? fail(409, "READER_ACTIVE")
        }
        case "end":
          if (!endAgent.safeParse(value).success) return fail(400, "BAD_REQUEST")
          session.end("ENDED")
          return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
        case "commands": {
          const c = agentCommand.safeParse(value)
          if (!c.success) return fail(400, "BAD_REQUEST")
          const status = session.command(c.data)
          return status === 202
            ? send(202, { commandId: c.data.commandId, accepted: true })
            : fail(status, status === 410 ? "RESULT_EXPIRED" : "COMMAND_CONFLICT")
        }
        default: {
          const parsed = agentOffer.safeParse(value)
          if (!parsed.success) return fail(400, "BAD_OFFER")
          if (!session.voice || !session.ready || session.liveId || !session.events.connected)
            return fail(409, "VOICE_CONFLICT")
          if (quota()) return fail(429, "RATE_LIMIT")
          const { requestId, ...input } = parsed.data
          session.liveId = requestId
          try {
            const res = await live(input, instructions(session.profile), session.abort.signal)
            if (!res.ok) {
              session.end("VOICE_UNAVAILABLE")
              return res
            }
            const { sessionId } = await res.clone().json()
            session.abort.signal.throwIfAborted()
            session.voice.connect((options.connect ?? attach)(v.OPENAI_API_KEY, sessionId))
            return res
          } catch {
            session.end("VOICE_UNAVAILABLE")
            return fail(502, "VOICE_UNAVAILABLE")
          }
        }
      }
    },
  }
}
