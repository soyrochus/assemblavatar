import type { Preferences } from "./agent-settings"
import {
  browseResult,
  catalogue,
  failureNotice,
  grant,
  packetDecoder,
  type Approval,
  type Command,
  type LiveVoice,
  type SessionMode,
  type TaskKey,
  type Update,
  type ResultHeader,
  type HistoryRequest,
  historyPage,
  archives,
  reportBody,
  reportSources,
} from "@av/protocol"

const uuid = () => crypto.randomUUID()
function post(path: string, body: unknown, signal: AbortSignal, token?: string) {
  return fetch("/api/v1/agent/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
    redirect: "error",
    keepalive: path.endsWith("/end"),
  })
}
export async function discover() {
  const r = await post("profiles", {}, AbortSignal.timeout(3000))
  return catalogue.parse(await r.json())
}
export async function browseDirectory(path: string, offset: number, signal: AbortSignal) {
  const r = await post(
    "directories",
    { path, offset },
    AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  )
  if (!r.ok) throw Error()
  return browseResult.parse(await r.json())
}
async function json(response: Promise<Response>) {
  const r = await response
  if (!r.ok) throw Error(r.status === 404 || r.status === 410 ? "expired" : "read")
  return r.json()
}
function reader(send: (path: string, body: unknown, signal: AbortSignal) => Promise<Response>) {
  const read = (path: string, body: unknown, signal: AbortSignal) =>
    json(send(path, body, AbortSignal.any([signal, AbortSignal.timeout(10000)])))
  return {
    page: async (q: HistoryRequest, signal: AbortSignal) =>
      historyPage.parse(await read("history", q, signal)),
    body: async (resultId: string, signal: AbortSignal) =>
      reportBody.parse(await read("result", { resultId }, signal)),
    sources: async (resultId: string, signal: AbortSignal) =>
      reportSources.parse(await read("sources", { resultId }, signal)),
  }
}
export type HistoryReader = ReturnType<typeof reader>
export function archiveReader(id: string) {
  return reader((path, body, signal) => post("archive/" + id + "/" + path, body, signal))
}
export async function saved(before: number | undefined, signal: AbortSignal) {
  return archives.parse(
    await json(post("archive", { before }, AbortSignal.any([signal, AbortSignal.timeout(10000)]))),
  )
}
export async function removeArchive(id: string) {
  return (await json(post("archive/" + id + "/delete", {}, AbortSignal.timeout(10000)))).deleted === true
}
export type Card = TaskKey & {
  status: string
  result?: ResultHeader
  approval?: Approval
  busy: boolean
}
export type View = {
  mode: SessionMode
  ready: boolean
  scopeLabel: string
  revision: string
  attached: boolean
  online: boolean
  notice: string
  submitted?: string
  card?: Card
  latest: number
  version: number
  epoch: number
}
const stages = {
  preparing: "Preparing",
  reading: "Reading workspace",
  working: "Working",
  writing: "Checking answer",
}
const errors: Record<string, string> = {
  HISTORY_UNAVAILABLE:
    "The broker could not save the conversation. Check disk space and permissions before starting again.",
  WORKSPACE_UNAVAILABLE:
    "Could not open the workspace. Choose the folder again or check server permissions.",
  EXPIRED: "Session expired. Start a fresh session.",
  VOICE_UNAVAILABLE: "Lost the voice connection. Start a new call.",
}

export class AgentClient {
  private connected!: (ready: boolean) => void
  readonly ready = new Promise<boolean>((resolve) => {
    this.connected = resolve
  })
  private stop = new AbortController()
  private session?: { id: string; token: string }
  private cursor = { generation: 1, after: 0 }
  private restoring = false
  private generation = 0
  private user = false
  private speaker = false
  private muted = false
  readonly history = reader((path, body, signal) => this.send(path, body, signal))
  view: View
  constructor(
    mode: SessionMode,
    private change: (state: View, received: boolean) => void,
    private shutdown: (reason: string) => void,
    private gate: (open: boolean) => void,
  ) {
    this.view = {
      mode,
      ready: false,
      scopeLabel: "",
      revision: "",
      attached: false,
      online: false,
      notice: "",
      latest: 0,
      version: 0,
      epoch: 0,
    }
  }
  private update(fields: Partial<View>, received = false) {
    this.view = { ...this.view, ...fields }
    if (!this.stop.signal.aborted && !this.restoring) {
      this.change(this.view, received)
      if (this.view.ready && this.view.online) this.connected(true)
    }
  }
  private url(path: string) {
    return "sessions/" + this.session!.id + "/" + path
  }
  private send(path: string, body: unknown, signal = AbortSignal.timeout(10000)) {
    return post(this.url(path), body, AbortSignal.any([signal, this.stop.signal]), this.session!.token)
  }
  async start(preferences: Preferences) {
    const { prompt, web, workspaceId, folder } = preferences
    if (this.stop.signal.aborted) return
    try {
      const res = await post(
        "sessions",
        {
          profileId: "agent",
          prompt,
          web,
          workspaceId,
          directory: folder?.directory,
          mode: this.view.mode,
          requestId: uuid(),
        },
        AbortSignal.timeout(10000),
      )
      if (!res.ok) {
        if (!this.stop.signal.aborted)
          this.shutdown(
            res.status === 409
              ? "End the other agent session before starting a new one."
              : res.status === 403
                ? "Saved conversations need a browser cookie. Allow cookies for this broker or disable server retention."
                : "Could not open this agent. Check the broker or try later.",
          )
        return
      }
      this.session = grant.parse(await res.json())
      if (this.stop.signal.aborted) {
        this.release()
        return
      }
      await this.listen()
    } catch {
      if (!this.stop.signal.aborted) this.shutdown("Could not connect to the agent. Check the broker.")
    }
  }
  private async listen() {
    let lost = 0
    while (!this.stop.signal.aborted) {
      const connection = new AbortController()
      let timer = setTimeout(() => connection.abort(), 6000)
      try {
        const res = await this.send("events", this.cursor, connection.signal)
        if (res.status === 404 || res.status === 410) {
          const body = await res.json().catch(() => null)
          this.shutdown(errors[body?.error?.code] ?? errors.EXPIRED)
          return
        }
        if (!res.ok || !res.body) throw Error()
        const reader = res.body.getReader()
        const decode = packetDecoder()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          for (const packet of decode(value)) {
            const { seq, generation } = packet
            if (seq <= this.cursor.after || generation < this.cursor.generation) continue
            if (
              packet.type !== "snapshot.begin" &&
              (seq !== this.cursor.after + 1 ||
                (generation !== this.cursor.generation && packet.type !== "results.cleared"))
            )
              throw Error()
            this.cursor = { after: seq, generation }
            clearTimeout(timer)
            timer = setTimeout(() => connection.abort(), 6000)
            switch (packet.type) {
              case "snapshot.begin":
                this.restoring = true
                this.update({
                  card: undefined,
                  latest: 0,
                  epoch: this.view.epoch + 1,
                  ready: false,
                  attached: false,
                })
                break
              case "snapshot.item":
                this.apply(packet.payload, true)
                break
              case "snapshot.end":
                this.restoring = false
                this.update({})
                break
              case "heartbeat":
                if (!this.view.online && !this.restoring) {
                  this.update({
                    online: true,
                    notice: lost && this.view.attached ? "Connection restored. Unmute to continue." : "",
                  })
                  if (this.view.attached) {
                    this.gate(true)
                    this.activity({})
                  }
                  lost = 0
                }
                break
              default:
                this.apply(packet, false)
            }
            if (this.stop.signal.aborted) return
          }
        }
      } catch {
        /* Retry only the authenticated event reader. */
      } finally {
        connection.abort()
        clearTimeout(timer)
      }
      if (this.stop.signal.aborted) return
      lost ||= Date.now()
      if (Date.now() - lost >= 9500) {
        this.shutdown("Lost the agent connection. Start a new session.")
        return
      }
      this.update({ online: false, notice: "Reconnecting… Microphone paused." })
      this.gate(false)
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
  }
  private apply(event: Update, historical: boolean) {
    switch (event.type) {
      case "session.preparing":
      case "heartbeat":
        return
      case "session.ready":
        this.update({ ready: true, ...event.payload })
        return
      case "session.expiring":
        this.update({ notice: "Session expires in less than a minute." })
        return
      case "session.closed":
        this.shutdown(errors[event.payload.code] ?? "The agent session ended.")
        return
      case "live.attached":
        this.update({ attached: true })
        if (this.view.online && !historical) this.gate(true)
        return
      case "history.changed":
        this.update(
          { latest: event.payload.last, version: this.view.version + 1 },
          !historical && event.payload.spoken,
        )
        return
      case "results.cleared":
        this.update({
          card: undefined,
          latest: 0,
          epoch: this.view.epoch + 1,
          notice: "Conversation cleared. End the session to reset provider context.",
        })
        return
    }
    const { taskId, revision } = event
    if (event.type === "task.started") {
      this.update({
        submitted: event.payload.commandId,
        card: { taskId, revision, status: "Working", busy: true },
        notice: "",
      })
      return
    }
    const card = this.view.card
    if (!card || card.taskId !== taskId || card.revision !== revision) return
    const c = { ...card }
    c.approval = undefined
    switch (event.type) {
      case "task.progress":
        c.status = stages[event.payload.stage]
        break
      case "task.cancelled":
        c.status = "Cancelled"
        c.busy = false
        break
      case "task.superseded":
        c.status = "Replaced"
        c.busy = false
        break
      case "task.failed":
        c.status = failureNotice(event.payload.code)
        c.busy = false
        break
      case "approval.requested":
        c.approval = event.payload
        c.status = "Waiting for approval"
        break
      case "approval.resolved":
        c.status = "Working"
        break
      case "speech.queued":
        if (c.result) c.status = "Summary sent"
        break
      case "speech.contextAccepted":
        if (c.result) c.status = "Summary delivered to Live"
        break
      case "speech.skipped":
        if (c.result?.outcome === "answered") c.status = "Written answer available"
        break
      case "result.ready":
        c.result = event.payload
        c.busy = false
        c.status =
          c.result.outcome === "answered"
            ? "Answer ready"
            : c.result.outcome === "clarification"
              ? "More detail needed"
              : "Could not verify"
        break
    }
    this.update(
      { card: c },
      !historical && (event.type === "result.ready" || event.type === "task.failed"),
    )
    if (event.type === "task.failed" && this.view.mode === "live")
      void this.command({ type: "failure.received", taskId, revision })
    if (event.type === "result.ready")
      void this.command({ type: "result.received", taskId, revision, resultId: event.payload.resultId })
  }
  async command(command: Command) {
    if (!this.session || this.stop.signal.aborted) return false
    try {
      const res = await this.send("commands", { ...command, commandId: uuid() })
      if (res.ok) return true
      if (res.status === 410) {
        this.update({ notice: "That result has expired. Ask the question again." })
        return false
      }
    } catch {
      /* Never retry an ambiguous submission. */
    }
    if (
      command.type !== "result.received" &&
      command.type !== "failure.received" &&
      command.type !== "audio.activity"
    )
      this.update({
        notice: "Could not confirm the action. Check the current task before trying again.",
      })
    return false
  }
  activity(fields: Partial<{ user: boolean; speaker: boolean; muted: boolean }>) {
    Object.assign(this, fields)
    if (this.view.online)
      void this.command({
        type: "audio.activity",
        user: this.user,
        speaker: this.speaker,
        muted: this.muted,
        generation: ++this.generation,
      })
  }
  offer(offerSdp: string, voice?: LiveVoice) {
    return this.send("live", { offerSdp, voice, requestId: uuid() })
  }
  private release() {
    void post(
      this.url("end"),
      { commandId: uuid() },
      AbortSignal.timeout(5000),
      this.session!.token,
    ).catch(() => {})
  }
  end() {
    if (this.stop.signal.aborted) return
    this.connected(false)
    this.stop.abort()
    if (this.session) this.release()
    this.session = undefined
    this.view = { ...this.view, card: undefined }
  }
}
