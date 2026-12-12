import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtemp, stat, rm } from "node:fs/promises"
import { basicAgent } from "../../apps/server/agent/profiles"
import { Session } from "../../apps/server/agent/session"
import { History } from "../../apps/server/agent/history"
import { broker } from "../../apps/server/broker"
import { resolveConfig } from "../../packages/config"
import { historyPage, historyRequest } from "../../packages/protocol"

test("history retention is opt-in and invalid higher priority values suppress persistence", () => {
  const days = (v: unknown) => ({ ASSEMBLAVATAR_CHAT_HISTORY_DAYS: v })
  const get = (os = {}, env = {}, file = {}) =>
    resolveConfig(os, env, file).values.ASSEMBLAVATAR_CHAT_HISTORY_DAYS
  expect(get()).toBe(0)
  expect(get({}, {}, days(7))).toBe(7)
  expect(get({}, days("9"), days(7))).toBe(9)
  expect(get(days("365"), days("9"), days(7))).toBe(365)
  for (const v of ["", 0, 366, -1, 1.5, {}, false, "true"]) expect(get(days(v), days(14))).toBe(0)
})

test("indexed chronological windows and atomic results survive thousands of entries with bounded reads", () => {
  const db = new History()
  try {
    const c = db.start("chat", "text")
    for (let i = 1; i <= 3000; i++) c.append("typed", "message " + i)
    const page = historyPage.parse(c.page({}))
    expect(page.entries.length).toBe(20)
    expect(page.entries[0].position).toBe(2981)
    expect(c.page({ before: 2981 }).entries.at(-1)?.position).toBe(2980)
    expect(c.page({ after: 2960 }).entries).toEqual(c.page({ before: 2981 }).entries)
    expect(c.page({ after: 2999 }).entries[0].text).toBe("message 3000")
    expect(c.page({ before: 1 }).entries).toEqual([])
    for (const q of [
      { before: -1 },
      { before: 1, after: 1 },
      { offset: 4 },
      { after: 1.1 },
      { before: "4" },
    ])
      expect(historyRequest.safeParse(q).success).toBe(false)
    const report = {
      resultId: "r",
      title: "Example",
      panelMarkdown: "sensitive".repeat(2200),
      outcome: "answered" as const,
      spokenSummary: null,
      sources: [],
    }
    c.save(report)
    expect(() => c.save(report)).toThrow()
    expect(c.last).toBe(3001)
    expect(JSON.stringify(c.page({}))).not.toContain("sensitive")
    expect(c.result("r")).toEqual(report)
    expect(db.start("other", "text").result("r")).toBeUndefined()
    c.end()
    expect(c.last).toBe(0)
    expect(c.result("r")).toBeUndefined()
  } finally {
    db.close()
  }
})

test("storage rejects a browsable workspace location", async () => {
  const root = await mkdtemp("/tmp/av-chat-root-")
  try {
    expect(() => new History(1, root + "/data", [root])).toThrow("History inside workspace")
    expect(await Bun.file(root + "/data/history.sqlite").exists()).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("private archives, restart, browser and subject binding, expiry and explicit deletion", async () => {
  const dir = await mkdtemp("/tmp/av-history-")
  const cfg = resolveConfig({ OPENAI_API_KEY: "fake-key", ASSEMBLAVATAR_CHAT_HISTORY_DAYS: 1 }, {}, {})
  const origin = cfg.values.ASSEMBLAVATAR_CHAT_ORIGIN
  const options = {
    historyDirectory: dir,
    prepare: async () => ({
      revision: "test",
      close: async () => {},
      run: async () => ({
        title: "Report",
        outcome: "answered" as const,
        spokenSummary: "Short answer",
        resultId: "r",
        panelMarkdown: "Full report",
        sources: [],
      }),
    }),
  }
  let handle = broker(cfg, undefined, undefined, options)
  let cookie = ""
  const post = (path: string, body: object = {}, token = "", browser = cookie, subject = "me") =>
    handle(
      new Request(origin + "/api/v1/agent/" + path, {
        method: "POST",
        headers: {
          origin,
          cookie: browser,
          authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
      subject,
    )
  async function complete() {
    const { id, token } = await (
      await post("sessions", { profileId: "agent", mode: "text", requestId: crypto.randomUUID() })
    ).json()
    const path = "sessions/" + id + "/"
    const active = (action: string, data: object) => post(path + action, data, token)
    const stream = (await active("events", { generation: 1, after: 0 })).body!.getReader()
    async function until(type: string) {
      for (;;) {
        const { value, done } = await stream.read()
        if (done) throw Error()
        const packet = JSON.parse(new TextDecoder().decode(value))
        if (packet.type === type) return packet
      }
    }
    await until("session.ready")
    await active("commands", { commandId: crypto.randomUUID(), type: "turn.submit", text: "Hello" })
    const ready = await until("result.ready")
    expect(ready.payload).not.toHaveProperty("panelMarkdown")
    expect(ready.payload).not.toHaveProperty("sources")
    expect((await post(path + "history")).status).toBe(404)
    expect((await active("history", { before: 1, after: 0 })).status).toBe(400)
    expect((await post("archive/" + id + "/history")).status).toBe(404)
    expect((await active("end", { commandId: crypto.randomUUID() })).status).toBe(204)
    return id
  }
  try {
    const profiles = await post("profiles")
    const header = profiles.headers.get("set-cookie")!
    expect(header).toContain("HttpOnly")
    expect(header).toContain("SameSite=Strict")
    cookie = header.split(";")[0]
    const first = await complete()
    const second = await complete()
    handle.close()
    handle = broker(cfg, undefined, undefined, options)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect((await stat(dir + "/history.sqlite")).mode & 0o777).toBe(0o600)
    expect((await post("archive", {}, "", "")).status).toBe(404)
    expect(await (await post("archive")).json()).toMatchObject([{ id: second }, { id: first }])
    const path = "archive/" + first + "/"
    const other = "av_history=" + "a".repeat(43)
    for (const action of ["history", "result", "sources", "delete"]) {
      expect((await post(path + action, {}, "", other)).status).toBe(404)
      expect((await post(path + action, {}, "", cookie, "other")).status).toBe(404)
    }
    const page = await post(path + "history")
    expect(page.headers.get("cache-control")).toBe("no-store")
    expect(JSON.stringify(await page.json())).not.toContain("Full report")
    expect(await (await post(path + "result", { resultId: "r" })).json()).toEqual({
      panelMarkdown: "Full report",
    })
    expect((await post(path + "delete", { id: second })).status).toBe(400)
    expect(await (await post(path + "delete")).json()).toEqual({ deleted: true })
    expect((await post(path + "history")).status).toBe(404)
    const db = new Database(dir + "/history.sqlite")
    db.run("UPDATE conversations SET ended=1")
    db.close()
    expect(await (await post("archive")).json()).toEqual([])
    expect((await post("archive/" + second + "/result", { resultId: "r" })).status).toBe(404)
  } finally {
    handle.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test("a failed report commit closes the session without announcing a result", async () => {
  const db = new History()
  const history = db.start("id", "text")
  history.save = () => {
    throw Error("disk full")
  }
  let ended = "",
    closed = false
  const session = new Session(
    basicAgent(""),
    "text",
    async () => ({
      revision: "test",
      close: async () => {
        closed = true
      },
      run: async () => ({
        resultId: "r",
        title: "Test",
        outcome: "answered",
        panelMarkdown: "Full report",
        sources: [],
        spokenSummary: "Summary",
      }),
    }),
    history,
    () => false,
    (reason) => {
      ended = reason
    },
  )
  try {
    const reader = session.stream(0, 1)!.body!.getReader()
    const types: string[] = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const { type } = JSON.parse(new TextDecoder().decode(value))
      types.push(type)
      if (type === "session.ready")
        session.command({ type: "turn.submit", commandId: "test", text: "hello" })
    }
    expect(ended).toBe("HISTORY_UNAVAILABLE")
    expect(closed).toBe(true)
    expect(types).not.toContain("result.ready")
    expect(types.at(-1)).toBe("session.closed")
  } finally {
    session.end("ENDED")
    db.close()
  }
})
