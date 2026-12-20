import { mkdir, mkdtemp, writeFile, rm, symlink } from "node:fs/promises"
import { test, expect } from "bun:test"
import { resolveConfig } from "../../packages/config"
import { parsePacket, type Packet, type VerifiedResult } from "../../packages/protocol"
import { broker } from "../../apps/server/broker"
import { Failure, type Job } from "../../apps/server/agent/harness"
import { Events } from "../../apps/server/agent/events"

const config = resolveConfig({ OPENAI_API_KEY: "fake-key" }, {}, {})
const origin = config.values.ASSEMBLAVATAR_CHAT_ORIGIN
const uuid = () => crypto.randomUUID()
const result = (): VerifiedResult => ({
  resultId: uuid(),
  title: "Launch",
  outcome: "answered",
  panelMarkdown: "Full instructions 🌍\n\n`./start.sh --web`",
  spokenSummary: "One command launches both apps.",
  sources: [],
})
function fixture() {
  const jobs: Job[] = [],
    sent: string[] = []
  let closed = false
  const socket = {
    onopen: () => {},
    onmessage: (_e: { data: string }) => {},
    onclose: () => {},
    readyState: 1,
    send: (s: string) => sent.push(s),
    close() {},
  }
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  const handle = broker(
    config,
    async (_: string, init: RequestInit) => {
      const { session } = JSON.parse(String(init.body))
      expect(session.store).toBe(false)
      expect(session.delegation.type).toBe("client")
      expect(session.instructions).not.toContain("You have no tools")
      expect(session.audio.output.voice).toBe("echo")
      return Response.json({ session: { id: "live_local" }, transport: { sdp: "v=0" } })
    },
    undefined,
    {
      connect: () => socket as unknown as WebSocket,
      prepare: async () => ({
        revision: "rev",
        close: async () => {
          closed = true
        },
        run: async (job) => {
          jobs.push(job)
          if (job.text === "broken search") throw new Failure("WEB_SEARCH_FAILED")
          if (job.text === "slow") await delayed
          if (job.text === "review") await job.approve("Time", "UTC", "digest")
          job.progress("working")
          return result()
        },
      }),
    },
  )
  function post(path: string, body: unknown, token = "", subject = "operator", site = origin) {
    return handle(
      new Request(origin + "/api/v1/agent/" + path, {
        method: "POST",
        headers: { origin: site, "content-type": "application/json", authorization: "Bearer " + token },
        body: JSON.stringify(body),
      }),
      subject,
    )
  }
  async function start(mode = "text") {
    const input = { requestId: uuid(), profileId: "agent", mode }
    const { id, token } = await (await post("sessions", input)).json()
    const path = "sessions/" + id + "/"
    const request = (s: string, b: unknown) => post(path + s, b, token)
    const reader = (await request("events", { generation: 1, after: 0 })).body!.getReader()
    async function until(type: Packet["type"]) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) throw Error("ended")
        const e = parsePacket(new TextDecoder().decode(value))
        if (e.type === type) return e
      }
    }
    await until("session.ready")
    if (mode === "live") {
      const offer = { requestId: uuid(), voice: "echo", offerSdp: "v=0\nm=audio 1" }
      expect((await request("live", { ...offer, speechEagerness: "unknown" })).status).toBe(400)
      expect(
        (
          await request("live", {
            ...offer,
            offerSdp:
              offer.offerSdp + "\nm=video 9 UDP/TLS/RTP/SAVPF 96\na=recvonly\na=rtpmap:96 H264/90000",
          })
        ).status,
      ).toBe(400)
      expect((await request("live", offer)).status).toBe(201)
      expect((await request("live", offer)).status).toBe(409)
      socket.onopen()
      await until("live.attached")
    }
    const command = async (body: object) =>
      (await request("commands", { commandId: uuid(), ...body })).status
    async function receipt() {
      const e = await until("result.ready")
      if (e.type !== "result.ready") throw Error()
      return {
        type: "result.received",
        taskId: e.taskId,
        revision: e.revision,
        resultId: e.payload.resultId,
      }
    }
    return { id, token, path, request, command, reader, until, receipt, input }
  }
  return {
    start,
    post,
    release,
    jobs,
    sent,
    closed: () => closed,
    close: handle.close,
    event: (data: object) => socket.onmessage({ data: JSON.stringify(data) }),
  }
}
test("origin, token, subject, replay, isolation and expiry", async () => {
  const f = fixture()
  try {
    expect((await f.post("profiles", {}, "", "operator", "https://invalid.org")).status).toBe(403)
    const profiles = await (await f.post("profiles", {})).text()
    expect(profiles).not.toContain("fake-key")
    expect(profiles).not.toContain("instructions")
    const s = await f.start()
    expect((await f.post("sessions", s.input)).status).toBe(409)
    expect((await f.post(s.path + "end", { commandId: uuid() }, s.token, "other")).status).toBe(404)
    expect((await f.post(s.path + "end", { commandId: uuid() })).status).toBe(404)
    expect((await s.request("events", { generation: 1, after: 0 })).status).toBe(409)
    const command = { type: "turn.submit", text: "slow", commandId: uuid() }
    expect(await s.command(command)).toBe(202)
    expect(await s.command(command)).toBe(202)
    expect(await s.command({ ...command, text: "changed" })).toBe(409)
    expect(await s.command({ ...command, profileId: "changed" })).toBe(400)
    expect(f.jobs).toHaveLength(1)
    await s.command({ type: "turn.submit", text: "corrected" })
    expect(f.jobs[0].signal.aborted).toBe(true)
    f.release()
    const r = await s.receipt()
    expect(r.revision).toBe(2)
    expect(await s.command(r)).toBe(202)
    expect(await s.command({ type: "result.explain", resultId: r.resultId, section: 0 })).toBe(422)
    await s.command({ type: "turn.submit", text: "second" })
    await s.receipt()
    expect(f.jobs[2].history.map((h) => h.question)).toEqual(["corrected"])
    await s.command({ type: "results.clear" })
    const cleared = await s.until("results.cleared")
    expect(cleared.generation).toBe(2)
    expect(await s.command({ type: "turn.submit", text: "again", previousResultId: r.resultId })).toBe(
      410,
    )
    await s.reader.cancel()
    const replay = (await s.request("events", { generation: 1, after: 0 })).body!.getReader()
    expect(parsePacket(new TextDecoder().decode((await replay.read()).value)).type).toBe(
      "snapshot.begin",
    )
    expect((await s.request("end", { commandId: uuid() })).status).toBe(204)
    expect(f.closed()).toBe(true)
    expect(await s.command(command)).toBe(410)
  } finally {
    f.close()
  }
})
test("approval is bound to the task, invalidated on cancel and never reused", async () => {
  const f = fixture()
  try {
    const s = await f.start()
    await s.command({ type: "turn.submit", text: "review" })
    const e = await s.until("approval.requested")
    if (e.type !== "approval.requested") throw Error()
    const key = { taskId: e.taskId, revision: e.revision }
    const approval = {
      type: "approval.decide",
      ...key,
      approvalId: e.payload.approvalId,
      decision: "approve",
    }
    expect(await s.command({ ...approval, approvalId: "wrong" })).toBe(409)
    expect(await s.command({ type: "turn.cancel", ...key })).toBe(202)
    expect(await s.command(approval)).toBe(409)
    expect(f.jobs[0].signal.aborted).toBe(true)
  } finally {
    f.close()
  }
})
test("late transcript, replay, receipt, speech hold and typed section follow-up", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    const activity = (user: boolean, generation: number) =>
      s.command({ type: "audio.activity", generation, user, speaker: false, muted: false })
    await activity(true, 1)
    f.event({ type: "session.input_audio.delta", delta: "no audio" })
    const delegation = {
      type: "session.delegation.created",
      offset_ms: 550,
      delegation: { id: "delegate1", target: "client" },
    }
    f.event(delegation)
    const tail = {
      type: "session.input_transcript.delta",
      event_id: "tail",
      start_ms: 200,
      end_ms: 500,
      delta: "apps?",
    }
    f.event(tail)
    f.event({ ...tail, event_id: "first", start_ms: 0, end_ms: 180, delta: "Both " })
    f.event(tail)
    f.event(delegation)
    expect(f.jobs).toHaveLength(0)
    await activity(false, 2)
    const receipt = await s.receipt()
    expect(f.jobs.map((j) => j.text)).toEqual(["Both apps?"])
    expect(f.sent).toHaveLength(0)
    await activity(true, 3)
    await s.command(receipt)
    await s.command(receipt)
    expect(f.sent).toHaveLength(0)
    await activity(false, 4)
    const msg = JSON.parse(f.sent[0])
    expect(msg).toMatchObject({
      type: "session.commentary.append",
      delegation_id: "delegate1",
      content: result().spokenSummary,
    })
    f.event({ type: "session.commentary.appended", client_event_id: msg.event_id })
    await s.until("speech.contextAccepted")
    f.event(delegation)
    await s.command(receipt)
    expect(f.sent).toHaveLength(1)
    expect(await s.command({ type: "result.explain", resultId: receipt.resultId, section: 2 })).toBe(422)
    await s.command({ type: "result.explain", resultId: receipt.resultId, section: 1 })
    expect(f.jobs[1].section).toContain("--web")
    const second = await s.receipt()
    await s.command({ type: "speech.stop" })
    await s.command(second)
    expect(f.sent).toHaveLength(1)
    await s.command({ type: "speech.preference", mode: "console-only" })
    await s.command({ type: "turn.submit", text: "third" })
    await s.command(await s.receipt())
    expect(f.sent).toHaveLength(1)
  } finally {
    f.close()
  }
})
test("old cursors receive a consistent bounded snapshot", async () => {
  const events = new Events(() => {})
  try {
    for (let i = 0; i < 140; i++) events.emit({ type: "heartbeat", payload: {} })
    const res = events.open(0, 1, () => [{ type: "session.preparing", payload: {} }])
    const reader = res.body!.getReader()
    for (const type of ["snapshot.begin", "snapshot.item", "snapshot.end", "heartbeat"] as const) {
      const e = parsePacket(new TextDecoder().decode((await reader.read()).value))
      expect(e.type).toBe(type)
    }
  } finally {
    events.close()
  }
})

test("late receipt, superseded receipt and hangup cannot revive speech", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    await s.command({ type: "turn.submit", text: "first" })
    const late = await s.receipt()
    await s.until("speech.skipped")
    await s.command(late)
    await s.command({ type: "turn.submit", text: "second" })
    const stale = await s.receipt()
    await s.command({ type: "turn.submit", text: "slow" })
    await s.command(stale)
    await s.request("end", { commandId: uuid() })
    expect(f.jobs.at(-1)?.signal.aborted).toBe(true)
    f.release()
    await Bun.sleep(1)
    expect(f.sent.map((m) => JSON.parse(m).type)).toEqual(["session.close"])
  } finally {
    f.close()
  }
}, 8000)

test("session creation rejects uploads, even under the normal request limit", async () => {
  const f = fixture()
  try {
    const input = { requestId: uuid(), mode: "text", profileId: "agent" }
    expect(
      (await f.post("sessions", { ...input, files: [{ path: "readme.md", base64: "YQ==" }] })).status,
    ).toBe(400)
    expect((await f.post("sessions", { ...input, files: ["x".repeat(65536)] })).status).toBe(413)
  } finally {
    f.close()
  }
})

test("only trusted local clients can browse a server root, one directory at a time", async () => {
  const root = await mkdtemp("/tmp/av-dir-")
  const handle = broker({ ...config, values: { ...config.values, ASSEMBLAVATAR_WORKSPACE_ROOT: root } })
  const post = (path: string, site = origin) =>
    handle(
      new Request(origin + "/api/v1/agent/directories", {
        method: "POST",
        headers: { origin: site, "content-type": "application/json" },
        body: JSON.stringify({ path }),
      }),
    )
  try {
    await mkdir(root + "/manual")
    await mkdir(root + "/localfixture")
    await writeFile(root + "/manual/document.txt", "sensitive contents")
    await writeFile(root + "/.env", "secret")
    for (const suffix of ["", "-journal", "-wal", "-shm"])
      await writeFile(root + "/history.sqlite" + suffix, "test")
    await symlink(root, root + "/linked")
    expect((await post(".", "https://invalid.org")).status).toBe(403)
    expect((await post("..")).status).toBe(400)
    expect((await post("/etc")).status).toBe(400)
    expect((await post("linked")).status).toBe(404)
    const page = await (await post(".")).json()
    expect(page.entries).toEqual([{ name: "manual", folder: true }])
    const next = await (await post("manual")).json()
    expect(next.entries).toEqual([{ name: "document.txt", folder: false }])
    expect(JSON.stringify(next)).not.toContain(root)
    expect(JSON.stringify(next)).not.toContain("sensitive contents")
  } finally {
    handle.close()
    await rm(root, { recursive: true, force: true })
  }
})

test("visual changes alone cannot start work, reuse an old turn or hold a pending delivery", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    const delegate = (id: string, offset_ms: number) =>
      f.event({
        type: "session.delegation.created",
        offset_ms,
        delegation: { id, target: "client" },
      })
    const history = async () => (await s.request("history", {})).json()
    f.event({ type: "error", error: { client_event_id: "view_rejected" } })
    f.event({
      type: "session.thinking.appended",
      client_event_id: "view_1",
      content: "screen-title-canary",
    })
    delegate("view", 100)
    await Bun.sleep(2300)
    expect(await history()).toMatchObject({ last: 0, entries: [] })
    expect(f.jobs).toHaveLength(0)
    f.event({ type: "session.input_transcript.delta", start_ms: 200, end_ms: 500, delta: "Hello" })
    delegate("old", 4500)
    await Bun.sleep(2300)
    expect(f.jobs).toHaveLength(0)
    delegate("actual", 5300)
    await Bun.sleep(400)
    f.event({
      type: "session.input_transcript.delta",
      start_ms: 4700,
      end_ms: 5200,
      delta: "Check the workspace",
    })
    const receipt = await s.receipt()
    delegate("actual", 5300)
    delegate("another-view", 5800)
    await s.command(receipt)
    expect(f.sent).toHaveLength(1)
    expect(JSON.parse(f.sent[0]).delegation_id).toBe("actual")
    expect(f.jobs.map((j) => j.text)).toEqual(["Check the workspace"])
    expect(JSON.stringify([await history(), f.jobs])).not.toContain("screen-title-canary")
  } finally {
    f.close()
  }
}, 10000)

test("a spoken stop still suppresses a pending answer during a visual delegation", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    await s.command({ type: "turn.submit", text: "Check the workspace" })
    const receipt = await s.receipt()
    f.event({
      type: "session.delegation.created",
      delegation: { id: "view", target: "client" },
      offset_ms: 500,
    })
    f.event({ type: "session.input_transcript.delta", start_ms: 700, end_ms: 950, delta: "Stop" })
    await s.until("speech.skipped")
    await s.command(receipt)
    expect(f.sent).toHaveLength(0)
    expect(f.jobs).toHaveLength(1)
  } finally {
    f.close()
  }
})

test("a later empty delegation cannot supersede a slow search or consume its answer", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    const delegate = (id: string, offset_ms: number) =>
      f.event({ type: "session.delegation.created", delegation: { id, target: "client" }, offset_ms })
    f.event({
      type: "session.input_transcript.delta",
      event_id: "u1",
      start_ms: 200,
      end_ms: 500,
      delta: "slow",
    })
    delegate("first", 600)
    await s.until("task.started")
    delegate("duplicate", 6800)
    await Bun.sleep(2400)
    expect(f.jobs).toHaveLength(1)
    expect(f.jobs[0].signal.aborted).toBe(false)
    f.release()
    await s.command(await s.receipt())
    expect(f.sent).toHaveLength(1)
    expect(JSON.parse(f.sent[0])).toMatchObject({
      delegation_id: "first",
      content: result().spokenSummary,
    })
  } finally {
    f.release()
    f.close()
  }
})

test("live failures use a safe notice gated by the right receipt, activity and speech preference", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    const fail = async () => {
      await s.command({ type: "turn.submit", text: "broken search" })
      const failure = await s.until("task.failed")
      if (failure.type !== "task.failed") throw Error()
      expect(failure.payload.code).toBe("WEB_SEARCH_FAILED")
      return { type: "failure.received", taskId: failure.taskId, revision: failure.revision }
    }
    const receipt = await fail()
    await s.command({ ...receipt, revision: receipt.revision + 1 })
    expect(f.sent).toHaveLength(0)
    await s.command({ type: "audio.activity", user: true, speaker: false, muted: false, generation: 1 })
    await s.command(receipt)
    expect(f.sent).toHaveLength(0)
    await s.command({ type: "audio.activity", user: false, speaker: false, muted: false, generation: 2 })
    await s.command(receipt)
    expect(f.sent).toHaveLength(1)
    expect(JSON.parse(f.sent[0]).content).toContain("web search failed")
    await s.command({ type: "speech.preference", mode: "console-only" })
    await s.command(await fail())
    expect(f.sent).toHaveLength(1)
    await s.command({ type: "speech.preference", mode: "brief" })
    const stale = await fail()
    await s.command({ type: "turn.submit", text: "new question" })
    await s.command(stale)
    expect(f.sent).toHaveLength(1)
  } finally {
    f.close()
  }
})

test("non-delegated transcript drafts settle in time order once and clear invalidates pending fragments", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    const page = async () => (await s.request("history", {})).json()
    const user = {
      type: "session.input_transcript.delta",
      event_id: "b",
      start_ms: 20,
      end_ms: 40,
      delta: "there",
    }
    f.event(user)
    f.event({ ...user, event_id: "a", start_ms: 0, end_ms: 20, delta: "Hi " })
    f.event(user)
    await s.until("history.changed")
    expect((await page()).draft).toEqual({ kind: "user", text: "Hi there" })
    f.event({
      ...user,
      type: "session.output_transcript.delta",
      event_id: "c",
      start_ms: 50,
      end_ms: 200,
      delta: "Good morning",
    })
    await Bun.sleep(700)
    expect(await page()).toMatchObject({
      last: 2,
      entries: [
        { kind: "user", text: "Hi there" },
        { kind: "avatar", text: "Good morning" },
      ],
    })
    expect(f.jobs).toHaveLength(0)
    f.event({ ...user, event_id: "pending" })
    await s.command({ type: "results.clear" })
    await Bun.sleep(700)
    expect(await page()).toEqual({ last: 0, entries: [] })
    expect(f.sent).toHaveLength(0)
  } finally {
    f.close()
  }
})

test("thinking pauses keep one caller draft until a long audio gap or a speaker change", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    const page = async () => (await s.request("history", {})).json()
    const speak = (start_ms: number, end_ms: number, delta: string, user = true) =>
      f.event({
        type: user ? "session.input_transcript.delta" : "session.output_transcript.delta",
        start_ms,
        end_ms,
        delta,
      })
    speak(0, 100, "Could you inves")
    speak(100, 400, "tigate")
    await Bun.sleep(850)
    expect(await page()).toMatchObject({ last: 0, draft: { text: "Could you investigate" } })
    speak(2900, 3250, "whether")
    speak(4300, 4700, "\n  this works")
    speak(4700, 4750, "?")
    expect(await page()).toMatchObject({
      last: 0,
      draft: { text: "Could you investigate whether this works?" },
    })
    speak(7251, 7700, "One more thing")
    expect(await page()).toMatchObject({
      last: 1,
      entries: [{ kind: "user", text: "Could you investigate whether this works?" }],
      draft: { kind: "user", text: "One more thing" },
    })
    speak(7700, 8000, "Go ahead", false)
    speak(8000, 8200, "Thanks")
    const after = await page()
    expect(after.entries.map((row: { kind: string }) => row.kind)).toEqual(["user", "user", "avatar"])
    expect(after.entries[1]).not.toHaveProperty("userJoin")
    expect(after.draft).toEqual({ kind: "user", text: "Thanks" })
    await s.command({ type: "audio.activity", user: false, speaker: true, muted: false, generation: 1 })
    expect((await page()).draft).toBeUndefined()
    speak(8300, 8500, "Actually")
    expect((await page()).draft).toEqual({ kind: "user", text: "Actually" })
    expect(f.jobs).toHaveLength(0)
  } finally {
    f.close()
  }
})

test("a delegation can start during a thinking pause and a later continuation respects message boundaries", async () => {
  const f = fixture()
  try {
    const s = await f.start("live")
    const page = async () => (await s.request("history", {})).json()
    const say = (start: number, delta: string) =>
      f.event({
        type: "session.input_transcript.delta",
        start_ms: start,
        end_ms: start + 300,
        delta,
      })
    say(0, "slow")
    f.event({
      type: "session.delegation.created",
      offset_ms: 400,
      delegation: { id: "work", target: "client" },
    })
    await s.until("task.started")
    expect(f.jobs.map((j) => j.text)).toEqual(["slow"])
    say(2300, "question")
    expect((await page()).draft).toEqual({ kind: "user", text: "question", userJoin: " " })
    await s.command({ type: "turn.submit", text: "Typed\nnext line" })
    await s.receipt()
    say(2700, "New thought")
    const after = await page()
    expect(after.entries[1]).toMatchObject({ kind: "user", text: "question", userJoin: " " })
    expect(after.entries).toContainEqual(
      expect.objectContaining({ kind: "typed", text: "Typed\nnext line" }),
    )
    expect(after.draft).not.toHaveProperty("userJoin")
  } finally {
    f.release()
    f.close()
  }
}, 2000)

test("earlier report remains selectable after context eviction, compact snapshot and clear", async () => {
  const f = fixture()
  try {
    const s = await f.start()
    let first = ""
    for (let i = 1; i <= 10; i++) {
      await s.command({ type: "turn.submit", text: "question " + i })
      const ready = await s.until("result.ready")
      if (ready.type !== "result.ready") throw Error()
      first ||= ready.payload.resultId
      expect(ready.payload).not.toHaveProperty("panelMarkdown")
    }
    const page = await (await s.request("history", {})).json()
    expect(page.entries.length).toBe(20)
    expect(JSON.stringify(page)).not.toContain("Full instructions")
    expect((await (await s.request("result", { resultId: first })).json()).panelMarkdown).toContain(
      "Full instructions",
    )
    expect(f.jobs).toHaveLength(10)
    await s.command({ type: "turn.submit", text: "about that one", previousResultId: first })
    await s.receipt()
    expect(f.jobs.at(-1)?.previous?.resultId).toBe(first)
    expect(f.jobs.at(-1)?.history.length).toBe(8)
    expect(f.jobs.at(-1)?.earlierSummaries?.length).toBe(2)
    await s.reader.cancel()
    const replay = (await s.request("events", { generation: 99, after: 0 })).body!.getReader()
    const updates = []
    for (;;) {
      const packet = parsePacket(new TextDecoder().decode((await replay.read()).value))
      if (packet.type === "snapshot.end") break
      if (packet.type === "snapshot.item") updates.push(packet.payload)
    }
    expect(updates.filter((e) => e.type === "result.ready")).toHaveLength(1)
    expect(JSON.stringify(updates)).not.toContain("Full instructions")
    expect(updates).toContainEqual({ type: "history.changed", payload: { last: 22, spoken: false } })
    await s.command({ type: "results.clear" })
    expect((await s.request("result", { resultId: first })).status).toBe(404)
    await s.command({ type: "turn.submit", text: "restart" })
    expect(f.jobs.at(-1)?.history).toEqual([])
    expect(f.jobs.at(-1)?.earlierSummaries).toEqual([])
  } finally {
    f.close()
  }
})
