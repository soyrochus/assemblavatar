import { test, expect } from "bun:test"
import { resolveConfig } from "../../packages/config"
import { agentCommand, packetDecoder, createAgent } from "../../packages/protocol"
import { agentSettings } from "../../apps/server/agent/profiles"
import { mkdtemp, writeFile, rm } from "node:fs/promises"

test("agent-only config precedence and disabled paths preserve voice", () => {
  const file = {
    OPENAI_API_KEY: "fake-key",
    OPENAI_AGENT_MODEL: "file",
    ASSEMBLAVATAR_DEFAULT_AGENT: "agent",
  }
  const dotenv = { OPENAI_AGENT_MODEL: "dotenv" }
  const v = resolveConfig({ OPENAI_AGENT_MODEL: "os" }, dotenv, file).values
  expect(v.OPENAI_AGENT_MODEL).toBe("os")
  expect(v.ASSEMBLAVATAR_DEFAULT_AGENT).toBe("agent")
  expect(agentSettings(v, false).settings.agent).toBeNull()
  expect(resolveConfig({}, dotenv, file).values.OPENAI_AGENT_MODEL).toBe("dotenv")
  for (const os of [
    { OPENAI_AGENT_MODEL: "" },
    { OPENAI_AGENT_MODEL: "invalid!" },
    { ASSEMBLAVATAR_AGENT_PROFILES: "" },
    { ASSEMBLAVATAR_AGENT_PROFILES: "relative.toml" },
  ]) {
    const cfg = resolveConfig(os, dotenv, file).values
    expect(agentSettings(cfg, true).settings.agent).toBeNull()
    expect(cfg.OPENAI_API_KEY).toBe("fake-key")
  }
})
test("profile parsing rejects unsafe workspaces, isolates bad entries and denies duplicate IDs", async () => {
  const root = await mkdtemp("/tmp/av-catalogue-"),
    path = root + "/agents.toml"
  const v = resolveConfig(
    { OPENAI_API_KEY: "fake-key", ASSEMBLAVATAR_AGENT_PROFILES: path },
    {},
    {},
  ).values
  const profile =
    '[[agents]]\nid="manual"\nlabel="Manual"\ndescription="Read"\npersona="Guide"\ninstructions="Check"\ntools=["project-read"]\n[agents.workspace]\nkind="local"\nroot="/srv/manual"\nfiles=["manual.md"]\n'
  const second =
    '[[agents]]\nid="clock"\nlabel="Clock"\ndescription="Time"\npersona="Coach"\ninstructions="Ask"\ntools=["review-clock"]\n'
  try {
    await writeFile(path, "version=1\n" + profile + second)
    expect(agentSettings(v, true).settings.workspaces.map((p) => p.id)).toEqual(["manual"])
    const invalid = [
      "../bad.md",
      "/outside.md",
      "localfixture/x.md",
      "foo/.env.json",
      "node_modules/app.ts",
      "auth.json",
      "CON.md",
      'x.md","X.md',
      "**.md",
      "dir/key.pem",
    ]
    const bad = invalid.map((name, i) =>
      profile.replace('id="manual"', 'id="file' + i + '"').replace("manual.md", name),
    )
    await writeFile(path, "version=1\n" + bad.join("") + second)
    expect(agentSettings(v, true).settings.workspaces.map((p) => p.id)).toEqual([])
    await writeFile(path, "version=1\n" + second + second)
    expect(agentSettings(v, true).settings.workspaces).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
test("NDJSON framing accepts split UTF-8 and multiple events, rejects overlong lines and arbitrary fields", () => {
  const decode = packetDecoder()
  const first = JSON.stringify({
    generation: 1,
    seq: 1,
    type: "task.started",
    taskId: "a",
    revision: 1,
    payload: { text: "Hello 🌍" },
  })
  const second = JSON.stringify({ generation: 1, seq: 2, type: "heartbeat", payload: {} })
  const buffer = Buffer.from(first + "\n" + second + "\n")
  const split = buffer.indexOf("🌍") + 2
  expect([...decode(buffer.subarray(0, split))]).toEqual([])
  const packets = [...decode(buffer.subarray(split))]
  expect(packets.map((p) => p.seq)).toEqual([1, 2])
  expect(JSON.stringify(packets)).toContain("🌍")
  expect(() => [...decode(new Uint8Array(65536))]).toThrow()
  expect(
    agentCommand.safeParse({ commandId: "a", type: "turn.submit", text: "x", tools: ["shell"] }).success,
  ).toBe(false)
})

test("one agent with optional instructions and independent permissions", () => {
  const v = resolveConfig(
    {
      OPENAI_API_KEY: "fake-key",
      ASSEMBLAVATAR_AGENT_PROMPT: "Default guidance",
      ASSEMBLAVATAR_DEFAULT_AGENT: "agent",
    },
    { ASSEMBLAVATAR_AGENT_PROMPT: "lower priority" },
    {},
  ).values
  const { settings, configure } = agentSettings(v, true)
  expect(settings.agent?.label).toBe("Agent")
  expect(settings.selectAgent).toBe(true)
  expect(settings.workspaces).toEqual([])
  expect(settings.defaultPrompt).toBe("Default guidance")
  const base = { profileId: "agent", mode: "text", requestId: "req" }
  expect(configure(createAgent.parse(base))).toMatchObject({
    persona: "Default guidance",
    tools: [],
    web: false,
  })
  expect(configure(createAgent.parse({ ...base, prompt: "" }))?.persona).toBe("")
  expect(
    configure(createAgent.parse({ ...base, prompt: "Use short answers", web: true })),
  ).toMatchObject({ persona: "Use short answers", tools: [], web: true })
  expect(
    agentSettings({ ...v, ASSEMBLAVATAR_AGENT_ALLOW_WEB: "false" }, true).configure(
      createAgent.parse({ ...base, web: true }),
    ),
  ).toBeUndefined()
  expect(configure(createAgent.parse({ ...base, workspaceId: "missing" }))).toBeUndefined()
  for (const fields of [
    { profileId: "coach" },
    { root: "/etc" },
    { tools: ["shell"] },
    { web: "yes" },
    { prompt: "x".repeat(4001) },
  ])
    expect(createAgent.safeParse({ ...base, ...fields }).success).toBe(false)
  for (const path of [
    "../private",
    "/etc",
    ".env",
    "localfixture",
    "a/../context",
    "node_modules/app",
    "a//b",
    "a\\b",
    "a/.",
    "a/.git",
  ]) {
    expect(createAgent.safeParse({ ...base, directory: { path, id: "example" } }).success).toBe(false)
  }
  expect(
    createAgent.safeParse({ ...base, workspaceId: "manual", directory: { path: ".", id: "example" } })
      .success,
  ).toBe(false)
  expect(
    createAgent.safeParse({ ...base, files: [{ path: "readme.md", base64: "YQ==" }] }).success,
  ).toBe(false)
})

test("saved workspace catalogue contributes scope without a preset prompt", async () => {
  const dir = await mkdtemp("/tmp/av-catalogue-")
  try {
    const path = dir + "/workspaces.toml"
    await writeFile(
      path,
      'version=2\n[[workspaces]]\nid="manual"\nlabel="Manual"\n[workspaces.workspace]\nkind="local"\nroot="/srv/manual"\nfiles=["context.txt"]',
    )
    const cfg = resolveConfig({ OPENAI_API_KEY: "fake-key", ASSEMBLAVATAR_AGENT_PROFILES: path }, {}, {})
    const { settings, configure } = agentSettings(cfg.values, true)
    expect(settings.workspaces).toEqual([{ id: "manual", label: "Manual", online: false }])
    expect(JSON.stringify(settings)).not.toContain("/srv/manual")
    const agent = configure(
      createAgent.parse({
        profileId: "agent",
        requestId: "req",
        mode: "text",
        workspaceId: "manual",
        prompt: "Focus on updates.",
      }),
    )
    expect(agent).toMatchObject({
      persona: "Focus on updates.",
      tools: ["project-read"],
      workspace: { root: "/srv/manual", files: ["context.txt"] },
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("the broker resolves a server browsing root without exposing its absolute path", () => {
  const file = { OPENAI_API_KEY: "fake-key", ASSEMBLAVATAR_WORKSPACE_ROOT: "/srv/file" }
  const env = { ASSEMBLAVATAR_WORKSPACE_ROOT: "/srv/dotenv" }
  const os = { ASSEMBLAVATAR_WORKSPACE_ROOT: "/srv/os" }
  expect(agentSettings(resolveConfig({}, {}, file).values, true).root).toBe("/srv/file")
  expect(agentSettings(resolveConfig({}, env, file).values, true).root).toBe("/srv/dotenv")
  const cfg = resolveConfig(os, env, file).values
  const { root, settings } = agentSettings(cfg, true)
  expect(root).toBe("/srv/os")
  expect(JSON.stringify(settings)).not.toContain(root)
  expect(agentSettings(cfg, false).settings.allowFolder).toBe(false)
  for (const value of ["", "/", "relative", "/proc", "/srv/localfixture"]) {
    const disabled = agentSettings(
      resolveConfig({ ASSEMBLAVATAR_WORKSPACE_ROOT: value }, env, file).values,
      true,
    )
    expect(disabled.settings.allowFolder).toBe(false)
    expect(disabled.settings.agent).not.toBeNull()
    expect(
      disabled.configure(
        createAgent.parse({
          profileId: "agent",
          mode: "text",
          requestId: "req",
          directory: { path: ".", id: "example" },
        }),
      ),
    ).toBeUndefined()
  }
})
