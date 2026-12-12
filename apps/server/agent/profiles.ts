import type { Config } from "@av/config"
import { profileId, type AgentSetup, type AgentRequest, type PublicProfile } from "@av/protocol"
import { readFileSync, lstatSync, accessSync, constants } from "node:fs"
import { z } from "zod"
import { basename, resolve } from "node:path"
import { validRoot } from "./directory"

const plain = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^\p{Cc}<>]+$/u)
// Explicit file allowlists in private catalogues and pinned GitHub manifests.
const contextPath = z
  .string()
  .max(160)
  .regex(
    /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*(\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)*\.(md|mdx|txt|json|csv|ts|tsx|js|jsx|py|rs|go|java|c|cpp|h|css|html|xml|yaml|yml)$/iu,
  )
  .refine(
    (path) =>
      !path
        .split("/")
        .some((part) =>
          /[. ]$|^(node_modules|localfixture|dist|build|target|vendor|coverage|__proto__|constructor|prototype|con|aux|nul|prn|com\d|lpt\d)(\.|$)|secret|credential|password|token|private|config\.local|auth\.json|^env\.|^id_(rsa|ed25519)|^key(s)?\./i.test(
            part,
          ),
        ),
  )
const files = z
  .array(contextPath)
  .min(1)
  .max(32)
  .refine((a) => {
    const names = a.map((s) => s.normalize().toLowerCase())
    return (
      new Set(names).size === names.length &&
      !names.some((p) => names.some((q) => q.startsWith(p + "/")))
    )
  })
const workspace = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("github-public"),
    repository: z
      .string()
      .max(120)
      .regex(/^[\w-]+\/[\w-][\w.-]*$/),
    revision: z.string().regex(/^[a-f0-9]{40}$/),
    files,
  }),
  z.strictObject({
    kind: z.literal("local"),
    root: z.string().refine(validRoot),
    files: files.optional(),
  }),
])
export type Workspace = z.infer<typeof workspace> & { directory?: AgentRequest["directory"] }
const profile = z
  .strictObject({
    id: profileId,
    label: plain(64),
    description: plain(200),
    persona: plain(1000),
    instructions: z.string().trim().min(1).max(8000),
    tools: z.array(z.enum(["project-read", "review-clock"])).refine((a) => new Set(a).size === a.length),
    workspace: workspace.optional(),
  })
  .refine((a) => a.tools.includes("project-read") === !!a.workspace)
  // Older catalogues always required explicit allowlists.
  .refine((a) => !a.workspace || !!a.workspace.files)
const bookmark = z.strictObject({ id: profileId, label: plain(64), workspace })
type Registered = z.infer<typeof bookmark>
export type Profile = Omit<z.infer<typeof profile>, "workspace"> & {
  workspace?: Workspace
  web?: boolean
}
export function basicAgent(prompt: string): Profile {
  return {
    id: "agent",
    label: "Agent",
    description: "Ask a question or give me a task.",
    persona: prompt,
    instructions: "",
    tools: [],
  }
}
export function describe(p: Profile): PublicProfile {
  const w = p.workspace
  return {
    id: "agent",
    label: "Agent",
    description: p.description,
    scopeLabel:
      [
        w?.kind === "github-public"
          ? w.repository + " @ " + w.revision
          : w
            ? "Server folder · " +
              (w.directory && w.directory.path !== "." ? w.directory.path : basename(w.root)).slice(-120)
            : "",
        p.web ? "Web search" : "",
      ]
        .filter(Boolean)
        .join(" · ") || "Conversation only",
    capabilities: [
      ...(w ? ["List, search and read files in the selected workspace"] : []),
      ...(p.web ? ["Search the web"] : []),
    ],
    services: w?.kind === "github-public" ? ["OpenAI", "GitHub"] : ["OpenAI"],
    modes: ["text", "live"],
  }
}
function supportsGithub() {
  try {
    accessSync("/usr/bin/python3", constants.X_OK)
    if (
      process.platform !== "linux" ||
      (process.env.OPENAI_AGENTS_PYTHON && process.env.OPENAI_AGENTS_PYTHON !== "/usr/bin/python3")
    )
      return false
    accessSync("/proc/self/fd", constants.X_OK)
    return Bun.spawnSync(
      [
        "/usr/bin/python3",
        "-I",
        "-S",
        "-c",
        "import os; assert os.open in os.supports_dir_fd and os.O_NOFOLLOW and os.O_DIRECTORY",
      ],
      { env: { PATH: "/usr/bin:/bin" } },
    ).success
  } catch {
    return false
  }
}
function registered(v: Config["values"]): Registered[] {
  const path = v.ASSEMBLAVATAR_AGENT_PROFILES
  if (path === "builtin") return []
  try {
    const st = lstatSync(path)
    if (!st.isFile() || st.size > 131072) throw Error()
    const input = Bun.TOML.parse(new TextDecoder("utf8", { fatal: true }).decode(readFileSync(path)))
    const items = z.array(z.unknown()).min(1).max(32)
    const catalogue = z
      .discriminatedUnion("version", [
        z.strictObject({ version: z.literal(1), agents: items }),
        z.strictObject({ version: z.literal(2), workspaces: items }),
      ])
      .parse(input)
    const agents = catalogue.version === 1 ? catalogue.agents : catalogue.workspaces
    const ids = new Set<string>()
    const valid: Registered[] = []
    for (const item of agents) {
      const id = (item as { id?: unknown } | null)?.id
      if (typeof id === "string") {
        if (ids.has(id)) throw Error()
        ids.add(id)
      }
      const p = catalogue.version === 1 ? profile.safeParse(item) : bookmark.safeParse(item)
      if (!p.success || !p.data.workspace) {
        console.warn("Workspace unavailable")
        continue
      }
      valid.push({ id: p.data.id, label: p.data.label, workspace: p.data.workspace })
    }
    return valid
  } catch {
    console.warn("Agent catalogue unavailable")
    return []
  }
}

// A private catalogue can still supply approved workspace IDs. Its old roles,
// instructions and tool choices never override the settings shown in Chat.
export function agentSettings(v: Config["values"], local: boolean) {
  const enabled = !!(local && v.OPENAI_API_KEY && v.OPENAI_AGENT_MODEL && v.ASSEMBLAVATAR_AGENT_PROFILES)
  const supportsLocal =
    enabled && process.platform === "linux" && !!constants.O_NOFOLLOW && !!constants.O_DIRECTORY
  const root =
    supportsLocal && v.ASSEMBLAVATAR_WORKSPACE_ROOT ? resolve(v.ASSEMBLAVATAR_WORKSPACE_ROOT) : ""
  const allowFolder = validRoot(root)
  const allowWeb = enabled && v.ASSEMBLAVATAR_AGENT_ALLOW_WEB === "true"
  const saved = enabled
    ? registered(v).filter((p) =>
        p.workspace.kind === "github-public" ? allowWeb && supportsGithub() : supportsLocal,
      )
    : []
  const defaultPrompt = enabled ? v.ASSEMBLAVATAR_AGENT_PROMPT : ""
  const settings: AgentSetup = {
    version: 4,
    historyDays: enabled ? v.ASSEMBLAVATAR_CHAT_HISTORY_DAYS : 0,
    agent: enabled ? describe(basicAgent(defaultPrompt)) : null,
    defaultPrompt,
    selectAgent: enabled && v.ASSEMBLAVATAR_DEFAULT_AGENT === "agent",
    allowWeb,
    allowFolder,
    workspaces: saved.map((p) => ({
      id: p.id,
      label: p.label,
      online: p.workspace.kind === "github-public",
    })),
  }
  function configure(data: AgentRequest): Profile | undefined {
    if (!enabled || (data.web && !allowWeb)) return
    const agent = basicAgent(data.prompt ?? defaultPrompt)
    agent.web = data.web
    if (data.workspaceId) {
      const w = saved.find((p) => p.id === data.workspaceId)?.workspace
      if (!w || (w.kind === "github-public" && !agent.web)) return
      agent.workspace = w
    } else if (data.directory) {
      if (!allowFolder) return
      agent.workspace = { kind: "local", root, directory: data.directory }
    }
    if (agent.workspace) agent.tools.push("project-read")
    return agent
  }
  const workspaceRoots = saved.flatMap(({ workspace }) =>
    workspace.kind === "local" ? [workspace.root] : [],
  )
  if (allowFolder) workspaceRoots.push(root)
  return { settings, configure, root, workspaceRoots }
}
