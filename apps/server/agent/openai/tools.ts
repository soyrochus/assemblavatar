import { tool, webSearchTool } from "@openai/agents"
import type { Source } from "@av/protocol"
import { z } from "zod"
import { Failure, type Job } from "../harness"
import type { Profile } from "../profiles"
import type { Project } from "./workspace"

const child = (dir: string, name: string) => (dir === "." ? name : dir + "/" + name)
const unavailable = "Unavailable in this workspace. Check the relative path with list_project_files."
export const workspaceSourcePrefix = "src_"

// Both searches use the same traversal policy. A filename search never
// opens a file. Content search implements fixed-string grep without a shell.
async function search(
  project: Project,
  path: string,
  query: string,
  signal: AbortSignal,
  mode: "names" | "content",
) {
  if (!query.length || query.length > 120 || /[\r\n]/.test(query))
    return "Use 1-120 characters on one line."
  const hits: { path: string; line?: number; excerpt?: string }[] = []
  const needle = query.toLowerCase()
  const budget = { bytes: 32 * 1024 * 1024 }
  let remaining = 5000,
    skipped = 0
  const queue = [path]
  for (const dir of queue) {
    signal.throwIfAborted()
    const entries = await project.list(dir, signal).catch(() => undefined)
    if (!entries && dir !== path) {
      skipped++
      continue
    }
    if (!entries && mode === "names") return unavailable
    const files = entries ?? [{ name: dir, folder: false }]
    for (const { name, folder } of files) {
      signal.throwIfAborted()
      if (--remaining < 0 || !budget.bytes) return { hits, skipped, truncated: true }
      const file = entries ? child(dir, name) : name
      if (folder) {
        queue.push(file)
        continue
      }
      if (mode === "names") {
        if (name.toLowerCase().includes(needle)) {
          if (hits.length === 20) return { hits, skipped, truncated: true }
          hits.push({ path: file })
        }
        continue
      }
      const result = await project.read(file, budget).catch(() => undefined)
      if (!result) {
        if (!entries) return unavailable
        skipped++
        continue
      }
      let line = 0
      for (const [value] of result.text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
        line++
        const start = value.toLowerCase().indexOf(needle)
        if (start < 0) continue
        if (hits.length === 20) return { hits, skipped, truncated: true }
        hits.push({
          path: file,
          line,
          excerpt: value.slice(Math.max(0, start - 48), start + 160).trimEnd(),
        })
      }
    }
  }
  return { hits, skipped, truncated: !budget.bytes }
}

export function bindings(p: Profile, job: Job, project?: Project) {
  const evidence = new Map<string, Source>()
  // A local file may have changed since the last turn. Re-read before citing.
  if (p.workspace?.kind === "github-public")
    for (const s of job.previous?.sources ?? [])
      if (s.revision === project?.revision) evidence.set(s.id, s)
  let remaining = 49152,
    calls = 0
  function check() {
    job.signal.throwIfAborted()
    if (++calls > 8) throw new Failure("BUDGET_EXCEEDED")
    job.progress("reading")
  }
  function deliver(data: unknown) {
    job.signal.throwIfAborted()
    const text = JSON.stringify(data)
    remaining -= Buffer.byteLength(text)
    if (remaining < 0) throw new Failure("BUDGET_EXCEEDED")
    job.progress("working")
    return text
  }
  const tools = []
  if (p.web) tools.push(webSearchTool({ externalWebAccess: true, searchContextSize: "medium" }))
  if (project && p.workspace) {
    const w = p.workspace
    tools.push(
      tool({
        name: "list_project_files",
        description:
          "List one directory. Start with path '.' and offset 0. Use returned paths directly. Follow nextOffset for more entries.",
        parameters: z.object({ path: z.string(), offset: z.number().int() }),
        errorFunction: null,
        execute: async ({ path, offset }) => {
          check()
          const entries = await project.list(path, job.signal).catch(() => null)
          if (!entries || offset < 0) return deliver(unavailable)
          const page = entries
            .slice(offset, offset + 50)
            .map(({ name, folder }) => ({ path: child(path, name), folder }))
          return deliver({
            entries: page,
            nextOffset: offset + page.length < entries.length ? offset + page.length : null,
          })
        },
      }),
      tool({
        name: "find_project_files",
        description:
          "Recursively find up to 20 files by part of their name, ignoring case. Use path '.' to search from the workspace root.",
        parameters: z.object({ query: z.string(), path: z.string() }),
        errorFunction: null,
        execute: async ({ query, path }) => {
          check()
          return deliver(await search(project, path, query, job.signal, "names"))
        },
      }),
      tool({
        name: "grep_project",
        description:
          "Recursively grep for a literal phrase ignoring case in a file or directory. Use '.' for the whole workspace. Up to 20 matches. Narrow the path if truncated. Read matching lines for citations.",
        parameters: z.object({ query: z.string(), path: z.string() }),
        errorFunction: null,
        execute: async ({ query, path }) => {
          check()
          return deliver(await search(project, path, query, job.signal, "content"))
        },
      }),
      tool({
        name: "read_project_lines",
        description:
          "Read a workspace-relative text file. Request up to 120 inclusive 1-based lines. Cite only the returned sourceId.",
        parameters: z.object({
          path: z.string(),
          firstLine: z.number().int(),
          lastLine: z.number().int(),
        }),
        errorFunction: null,
        execute: async ({ path, firstLine, lastLine }) => {
          check()
          if (firstLine < 1 || lastLine < firstLine || lastLine - firstLine >= 120)
            return deliver("Invalid range. Request 1-120 lines.")
          const data = await project.read(path).catch(() => null)
          if (!data) return deliver(unavailable)
          const id = workspaceSourcePrefix + crypto.randomUUID()
          let text = "",
            end = firstLine - 1,
            i = 0
          for (const [line] of data.text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
            if (++i < firstLine) continue
            const next = text + i + " " + line.replace(/\n$/, "") + "\n"
            if (Buffer.byteLength(JSON.stringify(next)) > 11900) break
            text = next
            end = i
            if (i === lastLine) break
          }
          if (end < firstLine)
            return deliver("Line too long or beyond end of file. Choose another range.")
          const url =
            w.kind === "github-public"
              ? "https://github.com/" +
                w.repository +
                "/blob/" +
                w.revision +
                "/" +
                path.split("/").map(encodeURIComponent).join("/") +
                "#L" +
                firstLine +
                "-L" +
                end
              : undefined
          const response = deliver({ sourceId: id, text, truncated: end !== lastLine })
          evidence.set(id, { id, label: path, revision: data.revision, firstLine, lastLine: end, url })
          return response
        },
      }),
    )
  }
  // Additional integrations, including SDK-managed MCP bindings, belong here.
  if (p.tools.includes("review-clock"))
    tools.push(
      tool({
        name: "read_utc",
        description: "Read UTC time from the server with approval.",
        parameters: z.object({}),
        needsApproval: true,
        errorFunction: null,
        execute: async () => {
          check()
          return deliver(new Date().toISOString())
        },
      }),
    )
  return { tools, evidence }
}
