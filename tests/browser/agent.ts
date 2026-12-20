import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import type { Page } from "playwright"
import assert from "node:assert/strict"
import { Failure } from "../../apps/server/agent/harness"
import { openDirectory } from "../../apps/server/agent/directory"
import { broker } from "../../apps/server/broker"
import { resolveConfig } from "../../packages/config"
import { answerPeer } from "./peer"
import { syntheticCapture } from "./sharing"

export async function agentTest(page: Page) {
  await page.unrouteAll({ behavior: "wait" })
  let handle: ReturnType<typeof broker>
  let disconnect: () => void
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, s) {
      const path = new URL(req.url).pathname
      if (path.startsWith("/api/")) {
        s.timeout(req, 0)
        if (path.endsWith("/events")) {
          const events = await handle(req)
          if (!events.ok) return events
          const stream = new TransformStream<Uint8Array, Uint8Array>({
            start(controller) {
              disconnect = () => controller.terminate()
            },
          })
          return new Response(events.body!.pipeThrough(stream), { headers: events.headers })
        }
        return handle(req)
      }
      return new Response(Bun.file("apps/chat/dist" + (path === "/" ? "/index.html" : path)))
    },
  })
  const reads: string[] = []
  page.on("request", (r) => {
    if (/\/(history|result|sources)$/.test(r.url()))
      reads.push(new URL(r.url()).pathname.split("/").at(-1)!)
  })
  let runs = 0
  const spoken: string[] = []
  let receivedFailure!: () => void
  const failureDelivered = new Promise<void>((resolve) => {
    receivedFailure = resolve
  })
  const root = await mkdtemp("/tmp/av-workspace-")
  await mkdir(root + "/Documents")
  await writeFile(root + "/Documents/brief.txt", "Team context")
  await writeFile(root + "/Documents/.env", "test-canary")
  await Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      writeFile(root + "/Documents/note" + i + ".txt", "x".repeat(60000)),
    ),
  )
  const setups: { prompt: string; web: boolean; path?: string }[] = []
  let instructions = ""
  const socket = {
    onopen: () => {},
    onmessage: (_e: { data: string }) => {},
    readyState: 1,
    close() {},
    send(data: string) {
      const event = JSON.parse(data)
      if (event.type === "session.commentary.append") {
        spoken.push(event.content)
        if (event.content.includes("web search failed")) receivedFailure()
        queueMicrotask(() =>
          socket.onmessage({
            data: JSON.stringify({
              type: "session.commentary.appended",
              client_event_id: event.event_id,
            }),
          }),
        )
      }
    },
  }
  handle = broker(
    resolveConfig(
      {
        ASSEMBLAVATAR_WORKSPACE_ROOT: root,
        ASSEMBLAVATAR_CHAT_HISTORY_DAYS: 2,
        OPENAI_API_KEY: "fake-key",
        ASSEMBLAVATAR_CHAT_ORIGIN: server.url.origin,
      },
      {},
      {},
    ),
    async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      assert.equal(body.session.model, "gpt-live-1.2")
      assert.equal(body.session.speech_eagerness, "high")
      instructions = body.session.instructions
      const sdp = await answerPeer(page, body.transport.sdp)
      return Response.json({ session: { id: "local_voice" }, transport: { sdp } })
    },
    undefined,
    {
      historyDirectory: root + "/.history",
      prepare: async (p, signal) => {
        setups.push({ prompt: p.persona, web: !!p.web, path: p.workspace?.directory?.path })
        const dir = p.workspace?.kind === "local" ? await openDirectory(p.workspace, signal) : undefined
        return {
          revision: "test-revision",
          close: async () => {
            await dir?.close()
          },
          async run(job) {
            if (dir) assert.equal((await dir.read("brief.txt")).text, "Updated after connecting")
            runs++
            if (job.text === "broken search") throw new Failure("WEB_SEARCH_FAILED")
            job.progress("reading")
            if (job.text === "clock") await job.approve("Share time", "Clock", "test")
            await Bun.sleep(150)
            if (p.web && job.text === "Local news?")
              return {
                outcome: "answered",
                title: "News in Valencia",
                spokenSummary: "There is a new train service.",
                panelMarkdown:
                  "The [new train service](https://unknown.example/) starts today. [Details](javascript:alert)",
                resultId: crypto.randomUUID(),
                sources: [],
                web: [],
              }
            if (p.web && job.text === "Valencia weather?")
              return {
                outcome: "answered",
                title: "Weather in Valencia",
                spokenSummary: "It's sunny in Valencia.",
                panelMarkdown:
                  "Sunny. [Forecast](turn324244forecast0) [Weather feed](https://unverified.example/)",
                resultId: crypto.randomUUID(),
                sources: [],
                web: [{ feed: "oai-weather" }],
              }
            return {
              outcome: "answered",
              title: p.label + " result",
              spokenSummary: "A short conclusion.",
              panelMarkdown:
                "A complete result.\n\n```sh\n./start.sh --web\n```\n\n[bad](https://example.org) [fake](javascript:alert) <img src='/test'>",
              resultId: crypto.randomUUID(),
              sources: [],
              web: p.web ? [{ url: "https://example.org", title: "Example" }] : undefined,
            }
          },
        }
      },
      connect: () => socket as unknown as WebSocket,
    },
  )
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click()
  const agent = page.getByRole("combobox", { name: "Agent", exact: true })
  const field = page.getByRole("textbox", { name: "Ask agent" })
  const ask = async (text: string) => {
    await field.fill(text)
    await click("Send")
  }
  try {
    await page.goto(server.url.href)
    await syntheticCapture(page)
    await click("Live call")
    await agent.locator("option").last().waitFor({ state: "attached" })
    assert.deepEqual(await agent.locator("option").allTextContents(), ["No agent", "Agent"])
    assert.equal(await agent.inputValue(), "")
    await agent.selectOption("agent")
    const prompt = page.getByRole("textbox", { name: "Agent prompt" })
    const web = page.getByRole("checkbox", { name: "Enable internet access" })
    const defaultPrompt = await prompt.inputValue()
    assert.ok(defaultPrompt.length)
    assert.equal(await web.isChecked(), false)
    await prompt.fill("Short answers.")
    await click("Reset prompt")
    assert.equal(await prompt.inputValue(), defaultPrompt)
    await prompt.fill("")
    await click("Ask agent")
    await field.fill("First")
    await field.press("Shift+Enter")
    await field.pressSequentially("question")
    assert.equal(await field.inputValue(), "First\nquestion")
    await field.press("Enter")
    await page.getByRole("heading", { name: "Agent result" }).waitFor()
    assert.equal(await page.locator('[data-kind="typed"] .utterance').textContent(), "First\nquestion")
    assert.ok(reads.length > 0 && reads.every((r) => r === "history"))
    await click("Show complete answer")
    await page.locator(".markdown").waitFor()
    assert.equal(await page.locator(".markdown a,.markdown img").count(), 0)
    assert.equal(await page.evaluate(() => !!window.testPeer), false)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
    await field.fill("unsent")
    await click("Hide console")
    assert.equal(await field.inputValue(), "unsent")
    await ask("clock")
    await click("Review")
    await click("Approve once")
    await page.locator("article[data-kind=answer]").nth(1).waitFor()
    await click("Clear results")
    await page.locator(".markdown").first().waitFor({ state: "detached" })
    const ended = page.waitForResponse("**/end")
    await click("End session")
    await ended
    assert.deepEqual(setups, [{ prompt: "", web: false, path: undefined }])
    await prompt.fill("Use a friendly tone.")
    await web.check()
    assert.equal(await page.locator("input[webkitdirectory]").count(), 0)
    // Workspace browsing requires the Linux broker. Exercise the same
    // voice and agent path without a directory on other platforms.
    const folder = process.platform === "linux" ? "Documents" : undefined
    if (folder) {
      await click("Browse server")
      await click("Documents")
      await page.getByText("brief.txt", { exact: true }).waitFor()
      assert.equal(await page.locator(".directory-list").getByText(".env").count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
      await click("Use this folder")
      await click("Change folder")
      await click(root.split("/").at(-1)!)
      await click("Documents")
      await click("Cancel")
      assert.ok((await page.locator(".server-folder").innerText()).includes("/Documents"))
    } else {
      await page.getByText(/Server browsing is unavailable/).waitFor()
      assert.equal(await page.getByRole("button", { name: "Browse server" }).count(), 0)
    }
    assert.equal(setups.length, 1)
    await page.locator(".voice-details summary").click()
    await page.getByLabel("Reply timing").selectOption("high")
    const creation = page.waitForRequest("**/agent/sessions")
    await click("Start call")
    const request = await creation
    assert.ok(request.postData()!.length < 1024)
    assert.equal(request.postDataJSON().directory?.path, folder)
    assert.ok(!("files" in request.postDataJSON()))
    await page.waitForFunction(() => window.testPeer?.data?.readyState === "open")
    assert.equal(await page.evaluate(() => window.testPeer.stream.getAudioTracks()[0].enabled), false)
    assert.deepEqual(setups[1], { prompt: "Use a friendly tone.", web: true, path: folder })
    assert.ok(instructions.includes("Use a friendly tone."))
    assert.ok(!instructions.includes("Team context"))
    assert.equal(await page.getByRole("button", { name: "Share camera" }).count(), 0)
    socket.onopen()
    await page.waitForFunction(() => window.testPeer.stream.getAudioTracks()[0].enabled)
    const video = await page.evaluate(() =>
      RTCRtpSender.getCapabilities("video")?.codecs.some((c) => c.mimeType === "video/H264"),
    )
    if (video) {
      assert(instructions.includes("untrusted"))
      await click("Share camera")
      await page.waitForFunction(async () => (await window.capture.frames()) >= 2)
      disconnect!()
      await page.waitForFunction(() => window.capture.tracks[0].readyState === "ended")
      await page.getByRole("button", { name: "Share screen" }).waitFor()
      assert.equal(await page.locator(".share-bar video").count(), 0)
      await click("Unmute")
      await page.waitForFunction(() => window.testPeer.stream.getAudioTracks()[0].enabled)
      await click("Share screen")
      await page.getByText("Sharing screen", { exact: true }).waitFor()
    }
    await click("Mute")
    await click("Unmute")
    await writeFile(root + "/Documents/brief.txt", "Updated after connecting")
    const before = reads.length
    await ask("Launch?")
    await page.getByText("Summary delivered to Live").waitFor()
    await page.getByText("1 web source").waitFor()
    assert.deepEqual(spoken, ["A short conclusion."])
    assert.equal(reads.length, before)
    await page.route("**/history", (route) => route.fulfill({ status: 503, body: "" }), { times: 1 })
    await click("Console (1)")
    await click("Retry")
    if (video) {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
      await click("Stop sharing")
      await page.waitForFunction(() => window.capture.tracks.every((t) => t.readyState === "ended"))
    }
    await page.getByRole("heading", { name: "Agent result" }).waitFor()
    await click("Sources (1)")
    await page.locator(".evidence a").waitFor()
    assert.equal(reads.at(-1), "sources")
    await click("Show complete answer")
    await page.locator(".markdown .web-source").waitFor()
    assert.equal(reads.at(-1), "result")
    assert.equal(await page.locator(".markdown .web-source").count(), 1)
    await page.setViewportSize({ width: 1180, height: 840 })
    await page.getByRole("button", { name: "Read this section" }).first().click()
    await page.locator("article[data-kind=answer]").nth(1).waitFor()
    await click("Stop speaking")
    await ask("Valencia weather?")
    const forecast = page.locator("article[data-kind=answer]").filter({ hasText: "Weather in Valencia" })
    await forecast.waitFor()
    await page.getByText("Summary delivered to Live").waitFor()
    assert.equal(spoken.at(-1), "It's sunny in Valencia.")
    await forecast.getByRole("button", { name: "Sources (1)" }).click()
    await forecast.getByText("Weather feed via OpenAI").waitFor()
    assert.equal(await forecast.locator("a").count(), 0)
    await forecast.getByRole("button", { name: "Show complete answer" }).click()
    const body = forecast.locator(".markdown")
    await body.getByText("Weather feed via OpenAI").waitFor()
    assert.equal(await body.locator("a").count(), 0)
    assert.doesNotMatch(await body.innerText(), /turn324244|unverified\.example/)
    await ask("Local news?")
    const status = page.locator(".agent-status")
    await status
      .filter({ hasText: "Web search completed" })
      .filter({ hasText: "Summary delivered to Live" })
      .waitFor()
    assert.equal(spoken.at(-1), "There is a new train service.")
    const news = page.locator("article[data-kind=answer]").filter({ hasText: "News in Valencia" })
    await news.getByRole("button", { name: "Show complete answer" }).click()
    await news.getByText("new train service", { exact: true }).waitFor()
    assert.equal(await news.getByRole("button", { name: /Sources/ }).count(), 0)
    assert.equal(await news.locator("a").count(), 0)
    assert.doesNotMatch(await news.innerText(), /unknown\.example|javascript:/)
    await ask("broken search")
    await status.filter({ hasText: "The web search failed" }).waitFor()
    await Promise.race([
      failureDelivered,
      Bun.sleep(3000).then(() => {
        throw Error("No voice failure notice")
      }),
    ])
    const say = (n: number) =>
      socket.onmessage({
        data: JSON.stringify({
          type: n % 2 ? "session.input_transcript.delta" : "session.output_transcript.delta",
          event_id: "turn" + n,
          start_ms: 1000 * n,
          end_ms: 1000 * n + 950,
          delta: "Spoken turn " + n,
        }),
      })
    await click("Hide console")
    const hidden = reads.length
    for (let i = 1; i <= 140; i++) say(i)
    await page.waitForTimeout(800)
    assert.equal(reads.length, hidden)
    await page.getByRole("button", { name: /^Console \(/ }).click()
    const rows = page.locator(".answers article")
    await page
      .locator(".answers [data-kind=avatar]")
      .getByText("Spoken turn 140", { exact: true })
      .waitFor()
    assert.equal(await rows.count(), 20)
    const atBottom = () =>
      page.waitForFunction(() => {
        const list = document.querySelector(".answers")!
        return list.scrollHeight - list.clientHeight - list.scrollTop < 44
      })
    await atBottom()
    const log = page.locator(".answers")
    await log.evaluate((el) => {
      el.scrollTop = 0
    })
    await rows.nth(39).waitFor({ state: "attached" })
    await log.evaluate((el) => {
      el.scrollTop = 0
    })
    await rows.nth(59).waitFor({ state: "attached" })
    await log.evaluate((el) => {
      el.scrollTop = 0
    })
    await log.getByText("Spoken turn 61", { exact: true }).waitFor({ state: "attached" })
    assert.ok((await rows.count()) <= 60)
    await log.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await log.getByText("Spoken turn 140", { exact: true }).waitFor({ state: "attached" })
    await log.evaluate((el) => {
      el.scrollTop = 0
    })
    await log.getByText("Spoken turn 61", { exact: true }).waitFor({ state: "attached" })
    say(141)
    say(141)
    await page.waitForTimeout(850)
    assert.equal(await log.getByText("Spoken turn 141", { exact: true }).count(), 0)
    await page.getByRole("button", { name: /new · Jump to latest/ }).click()
    await log.getByText("Spoken turn 141", { exact: true }).waitFor()
    say(142)
    await log.getByText("Spoken turn 142", { exact: true }).waitFor()
    assert.equal(await log.getByText("Spoken turn 141", { exact: true }).count(), 1)
    await atBottom()
    const phrase = (start: number, delta: string) =>
      socket.onmessage({
        data: JSON.stringify({
          type: "session.input_transcript.delta",
          event_id: "phrase" + start,
          start_ms: start,
          end_ms: start + 500,
          delta,
        }),
      })
    phrase(143000, "Could you check")
    await log.getByText("Could you check…", { exact: true }).waitFor()
    await page.waitForTimeout(850)
    phrase(145500, "\n the notes")
    await log.getByText("Could you check the notes…", { exact: true }).waitFor()
    // Let the idle timer save the partial thought before its final delta arrives.
    await log.getByText("Could you check the notes", { exact: true }).waitFor()
    phrase(148500, "from Monday?")
    const thought = "Could you check the notes from Monday?"
    await log.getByText(thought, { exact: true }).waitFor()
    phrase(151501, "Another question.")
    await log.getByText(thought, { exact: true }).waitFor()
    await log.getByText("Another question.", { exact: true }).waitFor()
    const finished = page.waitForResponse("**/end")
    await click("End call")
    await finished
    await page.waitForFunction(() => window.testPeer.stream.getAudioTracks()[0].readyState === "ended")
    assert.equal(runs, 7)
    assert.match(spoken.at(-1)!, /web search failed/)
    await click("Saved conversations")
    await page.getByRole("button", { name: /Voice call ·/ }).click()
    await page.locator("dialog").getByText("Spoken turn 142", { exact: true }).waitFor()
    await page.locator("dialog").getByText(thought, { exact: true }).waitFor()
    await page.locator("dialog").getByText("Another question.", { exact: true }).waitFor()
    assert.equal(await page.getByRole("button", { name: "Follow up", exact: true }).count(), 0)
    await click("Delete conversation")
    await click("Confirm deletion")
    await page.getByText("No saved conversations on this page.").waitFor()
    await page.keyboard.press("Escape")
    assert.equal(runs, 7)
    if (folder) await click("Remove folder")
    await agent.selectOption("")
    await agent.selectOption("agent")
    assert.equal(await web.isChecked(), false)
    assert.equal(await prompt.inputValue(), defaultPrompt)
    assert.equal(await page.locator(".server-folder").count(), 0)
    await page.getByText("Voice · Default", { exact: false }).first().waitFor()
    console.log(
      "Agent text, workspace availability, approvals, inert Markdown, console, WebRTC attachment, receipt and end passed",
    )
  } catch (e) {
    console.error((await page.locator("body").innerText()).slice(0, 800))
    throw e
  } finally {
    handle.close()
    server.stop(true)
    await rm(root, { recursive: true, force: true })
  }
}
