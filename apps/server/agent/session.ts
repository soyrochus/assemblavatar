import {
  blocks,
  resultHeader,
  type HistoryRequest,
  failureNotice,
  type AgentCommand,
  type Approval,
  type SessionMode,
  type TaskKey,
  type Update,
  type VerifiedResult,
} from "@av/protocol"
import { Events } from "./events"
import { code, Failure, type Harness, type Prepare } from "./harness"
import { describe, type Profile } from "./profiles"
import { Transcript } from "./transcript"
import type { Conversation } from "./history"
import { Voice } from "./voice"

type Run = TaskKey & {
  abort: AbortController
  silent: boolean
  question: string
  delegation: string | null
  status: Update
  approval?: { info: Approval; digest: string; resolve: (allowed: boolean) => void }
}
type Card = { key: TaskKey; question: string; result: VerifiedResult }
type Delivery = {
  key: TaskKey
  content: string
  failure: boolean
  delegation: string | null
  received: boolean
  deadline: number
  sent?: string
}
function matches(a: TaskKey | undefined, b: TaskKey) {
  return a?.taskId === b.taskId && a.revision === b.revision
}
function key({ taskId, revision }: TaskKey) {
  return { taskId, revision }
}
const uuid = () => crypto.randomUUID()
export class Session {
  readonly events = new Events(() => this.end("DISCONNECTED"))
  readonly abort = new AbortController()
  readonly expiresAt = Date.now() + 1800000
  readonly voice?: Voice
  private harness?: Harness
  private preparation = setTimeout(() => this.end("WORKSPACE_UNAVAILABLE"), 30000)
  private lifetime = setTimeout(() => this.end("EXPIRED"), 1800000)
  private idle = Date.now() + 600000
  private idleTimer = setInterval(() => {
    if (Date.now() > this.idle) this.end("EXPIRED")
    else if (Math.min(this.idle, this.expiresAt) - Date.now() <= 60000)
      this.events.emit({ type: "session.expiring", payload: {} })
  }, 15000)
  private commands = new Map<string, string>()
  private active?: Run
  private results: Card[] = []
  private summaries: string[] = []
  private terminal?: Update
  private transcript = new Transcript(
    () => this.changed(),
    (kind, text, userJoin) => {
      if (this.store(() => this.history.append(kind, text, userJoin)))
        this.changed(userJoin === undefined)
    },
  )
  private storageFailed = false
  // A failed commit must never announce an unavailable report or leave a
  // timer, model request or live socket running after the store has failed.
  private store(write: () => void) {
    if (this.storageFailed) return false
    try {
      write()
      return true
    } catch {
      this.storageFailed = true
      this.end("HISTORY_UNAVAILABLE")
      return false
    }
  }
  private changeEvent(spoken = false): Update {
    return { type: "history.changed", payload: { last: this.history.last, spoken } }
  }
  private changed(spoken = false) {
    this.store(() => this.events.emit(this.changeEvent(spoken)))
  }
  page(request: HistoryRequest) {
    return {
      ...this.history.page(request),
      draft: request.before === undefined ? this.transcript.draft : undefined,
    }
  }
  result(id: string) {
    return this.history.result(id)
  }
  private record(kind: "typed" | "notice" | "activity", text: string) {
    this.transcript.flush()
    if (this.store(() => this.history.append(kind, text))) this.changed()
  }
  private delivery?: Delivery
  private expiry?: ReturnType<typeof setTimeout>
  private tasks = 0
  private consoleOnly = false
  private activity = 0
  liveId?: string
  get ready() {
    return !!this.harness && !this.abort.signal.aborted
  }
  constructor(
    readonly profile: Profile,
    readonly mode: SessionMode,
    prepare: Prepare,
    private history: Conversation,
    private limited: () => boolean,
    private release: (reason: string) => void,
  ) {
    this.events.emit({ type: "session.preparing", payload: {} })
    if (mode === "live")
      this.voice = new Voice({
        transcript: (part) => this.transcript.add(part),
        healthy: () => this.events.connected,
        rejected: (id) => {
          if (this.delivery?.sent === id) this.skip()
        },
        quiet: () => this.speak(),
        stop: () => {
          this.skip()
          if (this.active) this.active.silent = true
        },

        ready: () => this.events.emit({ type: "live.attached", payload: {} }),
        closed: () => this.end("VOICE_UNAVAILABLE"),
        accepted: (id) => {
          if (this.delivery?.sent === id) {
            this.events.emit({ type: "speech.contextAccepted", ...this.delivery.key, payload: {} })
            this.delivery = undefined
            clearTimeout(this.expiry)
          }
        },
        request: (text, id) => this.start(text, id),
      })
    void prepare(profile, this.abort.signal)
      .then((h) => {
        clearTimeout(this.preparation)
        if (this.abort.signal.aborted) {
          void this.dispose(h)
          return
        }
        this.harness = h
        this.events.emit(this.state())
      })
      .catch(() => this.end("WORKSPACE_UNAVAILABLE"))
  }
  private state(): Update {
    return this.harness
      ? {
          type: "session.ready",
          payload: { scopeLabel: describe(this.profile).scopeLabel, revision: this.harness.revision },
        }
      : { type: "session.preparing", payload: {} }
  }
  stream(after: number, generation: number) {
    if (this.events.connected) return
    const response = this.events.open(after, generation, () => {
      const snapshot: Update[] = [this.state()]
      if (this.voice?.attached) snapshot.push({ type: "live.attached", payload: {} })
      snapshot.push(this.changeEvent())
      if (this.terminal && "taskId" in this.terminal) {
        snapshot.push({ type: "task.started", ...key(this.terminal), payload: {} }, this.terminal)
      }
      if (this.active) {
        snapshot.push({
          type: "task.started",
          ...key(this.active),
          payload: {},
        })
        if (this.active.status.type !== "task.started") snapshot.push(this.active.status)
      }
      return snapshot
    })
    return response
  }
  private skip() {
    clearTimeout(this.expiry)
    if (this.delivery) this.events.emit({ type: "speech.skipped", ...this.delivery.key, payload: {} })
    this.delivery = undefined
  }
  private queue(run: Run, content: string, failure = false) {
    if (!this.voice) return
    if (run.silent || this.consoleOnly || !this.voice.attached) {
      this.events.emit({ type: "speech.skipped", ...key(run), payload: {} })
      return
    }
    this.delivery = {
      key: key(run),
      content,
      failure,
      received: false,
      delegation: run.delegation,
      deadline: Date.now() + 5000,
    }
    this.expiry = setTimeout(() => this.skip(), 5000)
  }
  private speak() {
    const d = this.delivery,
      v = this.voice
    if (
      !d ||
      !d.received ||
      d.sent ||
      !v?.attached ||
      !this.events.connected ||
      v.user ||
      v.speaker ||
      v.pending
    )
      return
    if (this.consoleOnly || Date.now() >= d.deadline) {
      this.skip()
      return
    }
    d.sent = "av_" + uuid()
    this.events.emit({ type: "speech.queued", ...d.key, payload: {} })
    try {
      v.append(d.sent, d.delegation, d.content)
    } catch {
      this.skip()
    }
  }
  private finish(
    reason: "task.cancelled" | "task.superseded" | "task.failed",
    failure = "AGENT_TIMEOUT",
  ) {
    const run = this.active
    if (!run) return
    this.active = undefined
    run.abort.abort()
    run.approval?.resolve(false)
    if (reason === "task.failed") {
      this.record("notice", failureNotice(failure))
      if (this.storageFailed) return
      this.terminal = { type: reason, ...key(run), payload: { code: failure } }
      this.events.emit(this.terminal)
      this.queue(run, failureNotice(failure), true)
    } else {
      this.record("notice", reason === "task.cancelled" ? "Task cancelled." : "Request replaced.")
      this.terminal =
        reason === "task.cancelled"
          ? { type: "task.cancelled", ...key(run), payload: {} }
          : { type: "task.superseded", ...key(run), payload: {} }
      this.events.emit(this.terminal)
    }
  }
  private start(
    question: string,
    delegation: string | null,
    commandId?: string,
    previous?: VerifiedResult,
    section?: string,
  ) {
    if (
      delegation &&
      this.active?.approval &&
      /^(yes|no|approve|deny|sí|ja|nee)[.!?]*$/iu.test(question)
    )
      return
    // A follow-up delegation without new input cannot replace a typed task
    // or discard a result waiting for its client receipt.
    if (delegation && !question.trim() && (this.active || this.delivery)) {
      this.speak()
      return
    }
    const prev = this.active
    const task = prev
      ? { taskId: prev.taskId, revision: prev.revision + 1 }
      : { taskId: uuid(), revision: 1 }
    this.finish("task.superseded")
    this.skip()
    if (prev && delegation && question.trim()) question = prev.question + "\nCorrection: " + question
    const status: Update = {
      type: "task.started",
      ...task,
      payload: { commandId },
    }
    this.terminal = undefined
    if (delegation) this.transcript.publish()
    else if (section && previous)
      this.record("activity", "Section explanation requested · " + previous.title)
    else this.record("typed", question.slice(0, 4000))
    if (this.abort.signal.aborted) return
    this.events.emit(status)
    const run: Run = {
      ...task,
      abort: new AbortController(),
      silent: this.consoleOnly,
      question,
      delegation,
      status,
    }
    this.active = run
    this.idle = Date.now() + 600000
    if (this.tasks >= 60 || this.limited()) {
      this.finish("task.failed", "BUDGET_EXCEEDED")
      return
    }
    this.tasks++
    if (!question.trim() || question.length > 4000) {
      this.finish("task.failed", "REPEAT_QUESTION")
      return
    }
    void this.execute(run, previous ?? this.results.at(-1)?.result, section)
  }
  private async execute(run: Run, previous?: VerifiedResult, section?: string) {
    const task = key(run)
    let reading = false
    const history = this.results.map((c) => ({ question: c.question, answer: c.result.panelMarkdown }))

    while (Buffer.byteLength(JSON.stringify(history)) > 32768) history.shift()
    let remaining = 45000,
      start = Date.now()
    const timeout = () => {
      if (this.active === run) this.finish("task.failed")
    }
    let timer = setTimeout(timeout, remaining)
    const update = (status: Update) => {
      if (this.active !== run) return
      run.status = status
      this.events.emit(status)
    }
    try {
      const result = await this.harness!.run({
        text: run.question,
        conversation: run.delegation ? this.voice?.context() : undefined,
        signal: run.abort.signal,
        history,
        earlierSummaries: this.summaries.slice(),
        previous,
        section,
        progress: (stage) => {
          if (stage === "reading" && !reading && this.active === run) {
            reading = true
            this.record("activity", "Reading workspace")
          }
          update({ type: "task.progress", ...task, payload: { stage } })
        },
        approve: async (action, target, digest) => {
          run.abort.signal.throwIfAborted()
          if (run.approval) throw new Failure("ACCESS_DENIED")
          clearTimeout(timer)
          remaining -= Date.now() - start
          const info = {
            action,
            target,
            approvalId: uuid(),
            expiresAt: new Date(Date.now() + 60000).toISOString(),
          }
          timer = setTimeout(timeout, 60000)
          const approved = await new Promise<boolean>((resolve) => {
            run.approval = { info, digest, resolve }
            update({ type: "approval.requested", ...task, payload: info })
          })
          clearTimeout(timer)
          run.abort.signal.throwIfAborted()
          start = Date.now()
          timer = setTimeout(timeout, remaining)
          update({ type: "approval.resolved", ...task, payload: {} })
          return approved
        },
      })
      if (this.active !== run) return
      this.transcript.flush()
      if (result.web)
        this.record(
          "activity",
          result.web.length ? "Web sources · " + result.web.length : "Web search completed",
        )
      if (!this.store(() => this.history.save(result))) return
      const card = { key: task, question: run.question, result }
      this.results.push(card)
      while (
        this.results.length > 8 ||
        (this.results.length > 1 && Buffer.byteLength(JSON.stringify(this.results)) > 32768)
      ) {
        const old = this.results.shift()!.result
        this.summaries.push((old.title + " · " + (old.spokenSummary ?? "")).slice(0, 256))
        while (Buffer.byteLength(JSON.stringify(this.summaries)) > 2048) this.summaries.shift()
      }
      this.active = undefined
      this.terminal = { type: "result.ready", ...task, payload: resultHeader(result) }
      this.events.emit(this.terminal)
      this.changed()
      this.queue(run, result.spokenSummary ?? "The written response is available in the console.")
    } catch (e) {
      if (this.active === run) this.finish("task.failed", code(e, "MODEL_UNAVAILABLE"))
    } finally {
      clearTimeout(timer)
    }
  }
  command(c: AgentCommand) {
    const hash = new Bun.CryptoHasher("sha256").update(JSON.stringify(c)).digest("hex")
    const known = this.commands.get(c.commandId)
    if (known) return known === hash ? 202 : 409
    if (!this.ready || this.commands.size >= 8192) return 409
    const run = this.active
    switch (c.type) {
      case "turn.submit": {
        if (!this.events.connected) return 409
        const previous = c.previousResultId ? this.result(c.previousResultId) : undefined
        if (c.previousResultId && !previous) return 410
        this.start(c.text, null, c.commandId, previous)
        break
      }
      case "result.explain": {
        if (!this.voice?.attached || !this.events.connected) return 422
        const card = this.result(c.resultId)
        if (!card) return 410
        const block = blocks(card.panelMarkdown)[c.section]
        if (!block) return 422
        this.start(
          "Explain section " + (c.section + 1) + " of “" + card.title + "” in my language.",
          null,
          c.commandId,
          card,
          block.raw,
        )
        break
      }
      case "turn.cancel":
        if (!run || !matches(run, c)) return 409
        this.finish("task.cancelled")
        break
      case "approval.decide": {
        const approval = run?.approval
        if (
          !run ||
          !matches(run, c) ||
          !approval ||
          !approval.digest ||
          approval.info.approvalId !== c.approvalId ||
          Date.now() >= Date.parse(approval.info.expiresAt)
        )
          return 409
        run.approval = undefined
        approval.resolve(c.decision === "approve")
        break
      }
      case "failure.received":
      case "result.received": {
        const d = this.delivery
        if (
          c.type === "result.received" &&
          !this.results.some((r) => matches(r.key, c) && r.result.resultId === c.resultId)
        )
          return 409
        if (
          d &&
          !d.received &&
          matches(d.key, c) &&
          d.failure === (c.type === "failure.received") &&
          Date.now() < d.deadline
        ) {
          d.received = true
          d.deadline = Date.now() + 15000
          clearTimeout(this.expiry)
          this.expiry = setTimeout(() => this.skip(), 15000)
          this.speak()
        }
        break
      }
      case "speech.stop":
        if (
          c.taskId &&
          (c.taskId !== (run ?? this.delivery?.key)?.taskId ||
            c.revision !== (run ?? this.delivery?.key)?.revision)
        )
          return 409
        if (run) run.silent = true
        this.skip()
        break
      case "speech.preference":
        this.consoleOnly = c.mode === "console-only"
        if (this.consoleOnly) {
          this.skip()
          if (run) run.silent = true
        }
        break
      case "audio.activity":
        if (!this.voice) return 422
        if (c.generation <= this.activity) return 202
        this.activity = c.generation
        if (c.speaker && !this.voice.speaker) this.transcript.avatarStarted()
        this.voice.activity(c.user && !c.muted, c.speaker)
        this.speak()
        break
      case "results.clear":
        this.reset()
        if (!this.store(() => this.history.clear())) return 409
        this.events.clear()
        break
    }
    this.commands.set(c.commandId, hash)
    this.idle = Date.now() + 600000
    return 202
  }
  private reset() {
    this.transcript.clear()
    this.finish("task.cancelled")
    this.skip()
    this.voice?.clear()
    this.results = []
    this.summaries = []
    this.terminal = undefined
  }
  private async dispose(h: Harness) {
    try {
      await h.close()
    } catch {
      console.warn("Agent workspace cleanup failed")
    }
  }
  end(reason: string) {
    if (this.abort.signal.aborted) return
    this.abort.abort()
    clearTimeout(this.lifetime)
    clearInterval(this.idleTimer)
    clearTimeout(this.preparation)
    this.transcript.flush()
    this.reset()
    try {
      this.history.end()
    } catch {
      console.warn("Could not finalize local conversation history.")
    }
    this.events.emit({ type: "session.closed", payload: { code: reason } })
    this.events.close()
    this.release(reason)
    this.commands.clear()
    try {
      this.voice?.close()
    } catch {
      console.warn("Agent voice cleanup failed")
    } finally {
      if (this.harness) void this.dispose(this.harness)
    }
  }
}
