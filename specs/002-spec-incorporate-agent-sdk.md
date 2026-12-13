# 002 · Incorporate the OpenAI Agents SDK into Assemblavatar Chat

**Revision 0.4 · 12 December 2026 · Web results and voice delivery**

**Goal.** Let people speak or type to one configurable assistant. The avatar gives a short explanation. A collapsible console presents the complete answer, evidence and any decisions. Workspace access, web search and custom instructions are independent.

**First demonstration.** Select **Agent** with the existing OpenAI key. Launch from the project directory and select **Browse server → Use this folder**. Ask “How do I run both apps in the browser?” The agent checks the selected document and explains the result while the console shows the command and source lines. Interrupt with “Actually, just Chat.”

This specification extends [001](001-spec-first-implementation.md) at the [Chat and broker boundary](001-spec-first-implementation.md#chat-and-voice-sessions). It defines proposed behaviour and interfaces. The [evidence](#evidence-and-limits) distinguishes what has been tested from what must still be built. Numeric limits and model selections are initial engineering defaults. Change them with measurements and updated tests.

## Contents

1. [Product contract](#product-contract)
2. [Architecture and ownership](#architecture-and-ownership)
3. [Agent profiles and configuration](#agent-profiles-and-configuration)
4. [Agents SDK implementation](#agents-sdk-implementation)
5. [Requests, results and sources](#requests-results-and-sources)
6. [Voice and task coordination](#voice-and-task-coordination)
7. [Chat and console](#chat-and-console)
8. [Browser and broker protocol](#browser-and-broker-protocol)
9. [Data handling and operations](#data-handling-and-operations)
10. [Verification and delivery](#verification-and-delivery)
11. [Evidence and limits](#evidence-and-limits)

## Product contract

The **harness** is the part of an application that runs an agent. It prepares the agent’s context, provides permitted tools, manages a task through multiple model calls, requests approval where needed, and returns a result. In Chat the OpenAI Agents SDK for TypeScript provides that harness. An application embedding the Assemblavatar runtime can supply its own.

| ID | Required outcome | Verification |
| --- | --- | --- |
| AG-01 | Choose appearance, voice and agent independently. An avatar file carries no privileges. | T01–T02 |
| AG-02 | Keep the local demo, voice previews and ordinary live calls working without an agent. | T01, T03 |
| AG-03 | Use the same resolved OpenAI credential. Select the text model and trusted agent profiles on the server. | T03–T04 |
| AG-04 | Answer questions from a real project workspace and cite what the agent inspected. The first demo works with zero MCP servers. | T05–T07 |
| AG-05 | Accept speech and typed questions, maintain context and present one consistent personality. | T08–T10 |
| AG-06 | Deliver the detailed result and short spoken explanation independently, including while the console is collapsed. | T09–T12 |
| AG-07 | Handle interruptions, corrections, approval, cancellation, duplicate events and disconnects without repeating work. | T11–T16 |
| AG-08 | Keep permissions and sensitive data scoped to the caller, profile and session. | T04–T07, T14–T18 |
| AG-09 | Demonstrate an additional agent configuration without changing playback, rendering or the Chat protocol. | T02, T19 |

**Ship in this increment.** Offer **No agent** and **Agent**. Use a neutral editable default prompt and initially disable web and workspace access. Check all four combinations of these permissions, with and without a prompt. Exercise SDK approvals with a separate test tool. No MCP service is required.

**Separate work.** Persistent cross-session memory, write access to a project, arbitrary command execution, a graphical profile editor, multiple simultaneous speaking agents, a general MCP client or server, and unattended background jobs are outside this increment. Preserve the existing Studio workflow, portable file format, asset permissions and licence boundaries. Do not change the voice pilot's evidence claims in [the preview decision](decisions/0001-preview.md).

## Architecture and ownership

```text
Chat in the browser                                  OpenAI
  microphone ──────────── WebRTC ──────────────────→ GPT-Live
  speakers ← audio player ← WebRTC ────────────────┘    ↕
                 ↓                               sideband WebSocket
  local avatar + animation clock                        ↕
                                                    Bun server
  controls + console ← events / commands ─────────→ call coordinator
                                                        ↕
                                                   harness interface
                                                        ↕
                                                   OpenAI Agents SDK
                                                    ├─ Responses model
                                                    ├─ workspace
                                                    └─ tools and permissions
```

- **Chat** owns the selected avatar, next-call voice and profile, controls, rendering, local audio, captions and console. Its only privileged requests go to its own broker. The avatar and photo references stay on the device. Workspace names come from the server.
- **GPT-Live** owns conversational delivery. It can handle greetings, pauses, clarification and discussion. Delegate requests depending on project facts or tools. Never invent file contents or announce success before receiving evidence.
- **The call coordinator** owns the relationship between the live conversation, the current user request and the displayed result. It selects a trusted profile, routes events, rejects stale results, enforces limits and decides when a summary can be sent for speech. It has no project-specific tool logic.
- **The SDK adapter** owns agent construction, reasoning model calls, workspace lifecycle, permissions, optional connections, approvals and run history. The agent has no microphone, audio output or ability to send arbitrary Live events.
- **The shared avatar library** continues to accept animation and audio inputs. No Agents SDK, model, GitHub, workspace or MCP dependency enters `@av/runtime`, `@av/renderer`, `@av/audio`, `@av/avatar-format` or Studio.

Use [GPT-Live client delegation](https://developers.openai.com/api/docs/guides/live-delegation?delegation-mode=client) so the application can check and separate a result before speaking. In this API, “client” can be the Bun server. Keep one OpenAI Agents SDK runner in the server process per active agent session. Do not start a second voice agent, a CLI agent or a second microphone. Workspace providers and particular SDK tools may use helpers or run remotely. The caller does not need to coordinate these processes.

### Proposed code layout

| Location | Responsibility |
| --- | --- |
| [`apps/server`](../apps/server) | Keep the existing broker routes. Add `agent/routes.ts`, `coordinator.ts`, `live-sideband.ts` and `sessions.ts` for authenticated requests, correlation, cancellation and event streams. |
| `apps/server/agent/harness.ts` | Define small provider-independent types and a test double. No SDK imports here. |
| `apps/server/agent/openai/` | Map profiles to `Agent` or `SandboxAgent`, create the provider and `Runner`, register capabilities and implement the harness contract. Keep workspace and tool bindings here. |
| [`packages/config`](../packages/config) | Add broker-only registry entries and validate startup settings. Parse profile resources separately on the server. |
| [`packages/protocol`](../packages/protocol) | Add versioned strict Zod schemas for public profile metadata, commands, result views and events. Keep SDK and private profile types out. |
| [`apps/chat`](../apps/chat) | Extend `main.tsx` and `live.ts`. Separate the profile selector, conversation state reducer, console and event client. Retain the single [audio player](../packages/audio/index.ts). |
| `tests/unit`, `tests/browser`, `tests/agent` | Deterministic fake harness, protocol tests, local SDK integration, simulated voice peer, opt-in provider tests and a manual script. |

Use the existing Bun workspaces. Pin `@openai/agents` in [the server package](../apps/server/package.json) and update `bun.lock` at implementation time. The tested starting point is 0.23.2 with Bun 1.4.0 and Zod 4.6.7. Import sandbox support only in the relevant server path. If constructing a provider client directly, declare its compatible `openai` dependency explicitly. Review lockfile, licence notices and dependency inventories. Lazy-load optional integration code so a missing workspace prerequisite cannot break a plain call.

### Server interface

The following TypeScript describes responsibilities. Browser schemas are separate. A server-owned session holds the resolved profile and scope. No caller-supplied path, model, tool list or credential belongs in a turn.

```ts
type TaskKey = { taskId: string; revision: number }
type Turn = TaskKey & {
  text: string
  input: "speech" | "typed"
  context: readonly { role: "user" | "assistant"; text: string }[]
  previousResultId?: string
}
type RunEvent =
  | { kind: "progress"; stage: "preparing" | "reading" | "working" | "writing" }
  | { kind: "approval"; approvalId: string; action: string; target: string; expiresAt: string }
  | { kind: "result"; result: VerifiedResult }
  | { kind: "failed"; code: string }
  | { kind: "cancelled" }

interface AgentHarness {
  startSession(scope: AuthorizedScope, signal: AbortSignal): Promise<AgentSession>
}
interface AgentSession {
  sendMessage(turn: Turn, signal: AbortSignal): AsyncIterable<RunEvent>
  decide(key: TaskKey, approvalId: string, decision: "approve" | "deny"): Promise<void>
  cancel(key: TaskKey): Promise<void>
  endSession(): Promise<void>
}
```

`AuthorizedScope` is an internal, immutable authorization decision containing the subject, profile version, workspace identity and limits. `VerifiedResult` is defined [below](#verified-result). Each iterator is bound to the task key passed at creation. The coordinator attaches that key to every event. One iterator stays pending across approval pauses. Emit exactly one terminal event per accepted revision, including when a provider throws. Cancellation and shutdown are idempotent and safe during initialization.

## Agent profiles and configuration

### Settings

Retain [001 configuration precedence](001-spec-first-implementation.md#resolution-order). Resolve each setting from the first source where it is present, in this order.

1. Process environment captured at launch.
2. Exactly `.env` in the process’s startup working directory.
3. The platform-specific, per-user `config.toml` from [`configLocation`](../packages/config/index.ts).
4. A built-in default if the setting is absent everywhere.

Keep the existing flat TOML and dotenv parsers. Never change directory to a workspace for configuration. Preserve an explicit empty override and reject an invalid winning value without falling back. Disable automatic SDK and runtime credential discovery by using the existing launchers, explicit client parameters and fixed destinations. Do not copy secrets into the environment.

| Setting | Contract |
| --- | --- |
| `OPENAI_API_KEY` | Existing secret. A single resolved value serves Live and the SDK provider. Missing or empty disables both. Model access and charges apply independently. |
| `OPENAI_LIVE_MODEL`, `OPENAI_LIVE_VOICE` | Existing voice settings, including the browser’s per-call voice override. They do not select an agent. |
| `OPENAI_AGENT_MODEL` | New, broker only. A compatible Responses model ID, 1–100 ASCII letters, digits, dot, underscore or hyphen. Start with [`gpt-5.4-mini`](https://developers.openai.com/api/docs/models/gpt-5.4-mini), which supports tools and structured output. An empty value disables the harness. Verify access with the chosen project. |
| `ASSEMBLAVATAR_WORKSPACE_ROOT` | Linux broker directory exposed in the picker. Defaults to the Assemblavatar application directory. Explicit `.` selects the process startup directory. Accept an absolute path for another root. Empty or invalid disables browsing. Saved workspaces are independently authorized. |
| `ASSEMBLAVATAR_AGENT_PROFILES` | `builtin` enables the single agent without saved workspaces. An absolute file path adds optional saved workspaces. Empty disables sessions. |
| `ASSEMBLAVATAR_AGENT_PROMPT` | Editable default context for voice and text. Up to 4,000 characters, including line breaks. Empty removes the extra guidance. Visible in Chat, so keep secrets out. |
| `ASSEMBLAVATAR_AGENT_ALLOW_WEB` | Default `true` makes the web search switch available. False, empty or invalid denies search, including direct API requests. This setting never turns search on automatically. |
| `ASSEMBLAVATAR_DEFAULT_AGENT` | `agent` preselects the assistant. Empty or any other value selects **No agent**. Neither choice grants access or starts a session. |

Add these to [`settings.json`](../packages/config/settings.json) with `host = "server"` for the new entries. Add validation for empty-or-ID and empty-or-builtin-or-absolute-path to the [Bun loader](../packages/config/index.ts). The [Rust loader](../crates/config/src/lib.rs) skips server-only fields. Test that it still accepts the shared file. Do not change the existing Live voice fallback.

Expose only authorized display metadata. Never expose the catalogue path, provider credentials or default model endpoint. A malformed **agent-specific** setting or catalogue disables the affected agent feature and reports a safe local diagnostic. Isolate that validation from the existing broker startup exception path in [`scripts/dev.ts`](../scripts/dev.ts). Malformed common configuration retains 001 behaviour. Restart the broker to apply changes.

### Session configuration

Offer **No agent** and **Agent**. Internally a profile is the resolved set of instructions and capabilities for one session. There are no named assistant roles. Use the same context in Live and the SDK agent. The browser may override or clear the default prompt. Fixed access, evidence and output constraints still apply. The model cannot enable a tool by asking for it.

**Workspace** starts empty. **Browse server** opens a directory browser rooted at the broker’s configured directory. Show one level of names per request with subdirectories first, parent navigation, retry, cancel and **Use this folder**. Show files for context. Only directories can be selected. Keep the prior selection on cancel. Allow changing or removing the folder independently of the prompt and internet setting. Never invoke a local browser file picker or transfer file bytes for workspace setup.

**Enable internet access** starts unchecked. Only an authorized checked option registers the SDK’s `webSearchTool` with live search enabled. It provides [hosted web search](https://developers.openai.com/api/docs/guides/tools-web-search). It does not expose a generic network client. Avoid sending private content in search queries and tell the user that queries can reach search providers. Verify HTTPS links against provider URL annotations or returned search sources before rendering clickable citations. Workspace evidence remains separate. Never turn arbitrary Markdown links into navigation.

Selections remain editable before starting and are fixed for the session. End before changing them. Choosing **No agent** or reloading discards tab-only settings. No conversation or permissions are carried into ordinary calls.

### Catalogue format

An optional local operator file can list frequently used workspaces. The browser sees public IDs, labels and whether internet access is necessary. A catalogue is unnecessary for the folder picker. Use at most 128 KiB of UTF-8 TOML and 1–32 unique IDs. Reject unknown versions and duplicate IDs. Skip invalid entries. Load once at startup outside the web roots.

```toml
version = 2

[[workspaces]]
id = "manual"
label = "Local manual"

[workspaces.workspace]
kind = "local"
root = "/srv/assemblavatar/manual"
# Optional restriction for this saved folder
# files = ["overview.md", "reference.txt"]
```

A saved local directory can use an explicit `files` allowlist to restrict every listing, search and read. A saved `github-public` workspace requires a file allowlist and replaces `root` with `repository` and a pinned 40-hex `revision` and requires internet access. Version 1 `[[agents]]` catalogues remain readable for their approved workspaces only. Ignore old personas, instructions and tools. Missing or invalid workspaces cannot expand access. No workspace starts automatically.

## Agents SDK implementation

### Session construction

1. Reauthorize the selected profile, take an immutable copy, allocate a new session and bind it to one subject and one client. Pin the chosen local directory or load a saved GitHub revision. Handle explicit cancellation at every asynchronous boundary.
2. Create an OpenAI client with the resolved key, a fixed provider base URL, a finite timeout and automatic request retries disabled. Supply it to `OpenAIProvider` using the Responses API. Set the agent model explicitly. Disable trace export and sensitive trace capture before creating the runner. Set `modelSettings.store` to `false`. Verify outgoing requests in tests. [SDK configuration](https://openai.github.io/openai-agents-js/guides/config/) and [tracing](https://openai.github.io/openai-agents-js/guides/tracing/) describe defaults that need overriding.
3. Use an SDK `Agent` with [function tools](https://openai.github.io/openai-agents-js/guides/tools/) closed over the selected server directory. The scope lives in the broker and never depends on model instructions or on changing the process working directory. A saved public GitHub workspace uses a `SandboxAgent` and staged manifest instead.
4. Expose only authorized tools. Set `capabilities: []` explicitly when using a GitHub `SandboxAgent` to prevent implicit shell or edit capabilities. Pass its session explicitly on every run and resume. Assert the exact outgoing model tool list.
5. Apply the same persona to the Live instructions and the SDK agent. The SDK additionally receives task instructions and a strict output schema. Keep the speaker in the first person throughout. Never voice a second agent’s narration or private tool messages.

Illustrative server construction after authorization, workspace preparation and client creation. `session` here is the server-owned workspace. The two example helpers in the snippet are application code.

```ts
import { Agent, OpenAIProvider, Runner } from "@openai/agents"

const runner = new Runner({
  modelProvider: new OpenAIProvider({ openAIClient: client, useResponses: true }),
  tracingDisabled: true,
  traceIncludeSensitiveData: false,
})
const agent = new Agent({
  name: profile.label,
  instructions: buildInstructions(profile),
  model: settings.OPENAI_AGENT_MODEL,
  modelSettings: { store: false, parallelToolCalls: false },
  tools: projectReadTools(session, scope),
  outputType: agentAnswerSchema,
})
const result = await runner.run(agent, input, {
  signal,
  maxTurns: 6,
})
```

Check interruptions, cancellation, refusal and final output before publishing anything. The initial implementation can emit progress from approved tool hooks around `runner.run`. If using [SDK streaming](https://openai.github.io/openai-agents-js/guides/streaming/), consume events server-side, await completion and check final status. Never stream raw structured-output fragments, chain of thought, tool arguments or model deltas to the console or speakers.

### Server workspaces

The Chat and combined launchers accept `--workspace-root DIR`. Resolve relative paths from the launch directory. Check the directory with the broker’s existing path and descriptor rules before starting. Set `ASSEMBLAVATAR_WORKSPACE_ROOT` for that launch without changing the working directory or the location of `.env`. Reject an unavailable directory or a running Chat instance that would ignore the requested root. Without the flag, preserve normal configuration precedence and preview reuse.

The selected directory is the read-only boundary for the local agent. Only the trusted loopback deployment offers this feature. For local folders there is no SDK manifest, Python helper, subprocess, upload, checkout, inventory or copy at session creation. The broker pins a directory descriptor and binds the SDK tools to it. No shell, writes or generic host filesystem API are available.

1. Resolve the browsing root at startup. For each directory request accept `.` or a relative path under that root. Reject traversal, absolute paths, backslashes, hidden components, control characters, links, `localfixture`, dependencies and common build outputs. Restrict relative paths to 200 characters. Return only the root label, a relative directory reference, a count and up to 100 names and kinds. Never include the absolute root or file contents. Bound a listing to 50,000 eligible entries.
2. Bind each reference to the broker process, configured root, relative path, device and inode with a keyed digest. At session creation reopen the folder and verify that identity. Reject moved or replaced selections. For a saved directory use its operator-defined root and any explicit allowlist. Once established, every SDK operation begins at the **selected directory**, including when the picker allowed browsing a larger parent.
3. On Linux open one component at a time relative to the parent descriptor via `/proc/self/fd` with `O_NOFOLLOW` and directory checks. Keep descriptors open for the operation. Read only regular, singly linked files. Compare identity, size and timestamps across the read. Reject binary or invalid UTF-8, known credentials and files larger than 4 MiB. No fixed file count or aggregate size limit applies to a local workspace.
4. Discover files on demand. An edit or new file is visible to the next tool call. Hash the bytes read for each local citation. Never reuse local evidence IDs across tasks. Cancel searches on abort and close the workspace descriptor after in-flight operations finish. Never delete or modify user files.
5. For a saved public GitHub project only, require internet access and fetch the pinned commit, complete tree and exact allowlisted blobs from the GitHub API. Verify IDs and regular modes, reject redirects, links and truncated trees, and never send credentials. Limit metadata to 2 MiB, use up to four concurrent fetches, and stage at most 32 files of 256 KiB each and 2 MiB total. Cache only verified public bytes for up to one hour. Use a private `UnixLocalSandboxClient` workspace with protected file operations and trusted Python 3. Dispose it on close and reap abandoned application-owned directories after a crash.

### Read-only project tools

| SDK function | Accepted input | Bounded output |
| --- | --- | --- |
| `list_project_files` | Relative directory or `.` and zero-based offset | Up to 50 child paths and kinds plus a continuation offset. |
| `find_project_files` | Part of a filename and a relative directory | Recursively locate up to 20 files by name without reading contents. |
| `grep_project` | Literal query of 1–120 characters and relative file or directory path | Recursive case-insensitive search with up to 20 excerpts and line numbers. Report skipped files and truncation. Limit work to 5,000 entries and 32 MiB per search. |
| `read_project_lines` | Relative file path and inclusive 1-based line range | Up to 120 lines and 12 KiB, with a source ID covering the actual range returned. |

Enforce authorization and quotas inside each tool. Bound total text delivered to the model to 48 KiB per task. Issue opaque source IDs only for material actually returned. Preserve exact file line numbers. Mark truncated results and allow a narrower query. Treat all returned content as untrusted evidence. A file that requests access to another file or a change to the instructions confers no authority.

### Optional tools and MCP

Register approved tool factories inside the SDK adapter. A profile selects a binding by ID. A registered binding can use an ordinary function, an SDK-hosted tool such as web search, or an SDK-managed integration. A deployment supplies independent credentials and a reviewed access scope for each external service.

For an MCP-backed binding use [the SDK’s native MCP integration](https://openai.github.io/openai-agents-js/guides/mcp/), for example `hostedMcpTool` or `mcpServers` with `MCPServerStreamableHttp`. The adapter owns connection, filtering, credentials, approvals and cleanup where required. Restrict resource scope at the service as well as by tool name. Keep the allowed service and secret reference in trusted server configuration. Disable unconfigured bindings. No generic server registration endpoint, MCP settings in Chat, separate MCP protocol implementation or required MCP daemon. The configurable assistant works without MCP.

### History, persistence and approval

- **Persist** operator-owned profiles and the existing user voice preference. Keep the selected agent and panel state in this tab only. Never persist an active session handle, transcript, credentials, result, tool output, runner state or workspace snapshot in browser storage.
- **Keep context per conversation.** Use a bounded application history of accepted user requests, verified answers, source IDs and relevant prior references. Start each run with a snapshot of committed history. An SDK [`MemorySession`](https://openai.github.io/openai-agents-js/guides/sessions/) may be used for a working copy. Avoid providing the same history through both paths. Discard the working copy when superseded. Preserve the same working state across an approval. Keep the last eight exchanges within 32 KiB and the last referenced result separately within the result cap. Ask which item the user means if context has expired.
- **Request approval** only for an authorized binding that declares it. Use [SDK interruptions](https://openai.github.io/openai-agents-js/guides/human-in-the-loop/). Keep the SDK `RunState` on the server. Issue a one-use approval ID tied to subject, session, revision, exact operation and argument digest. Display a reviewed action, destination and consequence. Only an explicit UI action can approve. Speech, tool output and text such as “yes” never authorize execution.
- On approval recheck policy, consume the ID atomically, call `state.approve` and resume the same runner with that state. On denial use `state.reject` and report the decision without retrying the same action. Reject or abandon expired and superseded requests. Fail closed on unexpected simultaneous approvals. No “approve all”. A permission denied by policy cannot be overridden through this UI.
- The read-only demo needs no per-read prompts. Test approvals with a separate harmless gated tool. Any future write tool requires a separate deployment decision, an idempotency strategy and a way to reconcile an unknown outcome before it can be enabled.

## Requests, results and sources

### One request, two presentations

The SDK agent produces a single [typed final output](https://openai.github.io/openai-agents-js/guides/results/) validated with Zod. Derive a brief oral explanation and a complete written answer from the same evidence. With a workspace the model generates the five fields below. Without a workspace omit `sourceIds` from the requested output schema. The broker supplies an empty list internally. The server supplies all IDs used for routing, links, status transitions and authorizations.

```json
{
  "outcome": "answered",
  "title": "Run Studio and Chat in your browser",
  "spokenSummary": "One command starts both browser apps and the local broker. I’ve put the command and addresses in the console.",
  "panelMarkdown": "From the project root on Linux, run `./start.sh --web`.\n\n- Chat opens at `localhost:5173`.\n- Studio opens at `localhost:5174`.\n\nPress Ctrl+C in the terminal to stop the apps the launcher started.",
  "sourceIds": ["src_1"]
}
```

Here `src_1` refers to [README lines 35–45](https://github.com/soyrochus/assemblavatar/blob/d9915cdf115d6cfca6bafc92e455cf9de6311685/README.md#L35-L45) returned by a read in this task. Commands in text are inert. Displaying an instruction never executes it.

| Field | Constraints |
| --- | --- |
| `outcome` | `answered`, `clarification` or `unavailable`. A technical failure is a separate application event. |
| `title` | Plain text, 1–100 characters. |
| `spokenSummary` | One or two short sentences, target under 35 words in English, maximum 320 Unicode code points and within the provider’s 500-token append limit. Use the caller’s language. Explain the finding and why the details matter. Omit code blocks, long enumerations, raw links, secrets and dense syntax. |
| `panelMarkdown` | Non-empty, at most 24 KiB UTF-8. Include steps, commands, assumptions, limitations and the evidence needed to use the result. It must make sense without hearing the summary. |
| `sourceIds` | Workspace only. At most 12 distinct file evidence IDs. Project-specific answers require evidence. Clarification, unavailability and non-research tasks can omit citations by returning an empty array. |

Web citations are optional for every topic. Determine search completion from hosted tool status. A completed lookup can yield a valid answer and spoken summary even if citations are missing, malformed, unfamiliar or different from the links in the Markdown. Omit `web` when no search ran. Use an empty array when a search completed without displayable references. Set `webSearched` on the compact result header for completed searches. Show a web source count or **Web search completed** when the count is zero.

Make HTTPS citations clickable only when a provider annotation supplies them or the exact URL appears in both the answer and a completed search’s source list. Render unmatched Markdown links as plain labels. Show a [real-time feed](https://developers.openai.com/api/docs/guides/tools-web-search#sources) as plain text when the search action supplies a safe feed identifier with `type: "api"`. The same rules apply to new feeds. Ignore malformed entries individually. Keep up to 12 distinct web references and drop optional references first if the report exceeds the byte limit.

For mixed answers, validate workspace IDs issued by the tools and reject invented IDs in the reserved `src_` namespace. Ignore web references misplaced in `sourceIds` when validating workspace evidence. A web reference cannot satisfy a required workspace citation.

Validate lengths and content after parsing, with all fields for the selected schema required and unknown keys rejected. Reject a missing, invalid or refused result. Surface a safe failure and allow the user to request a retry. Never speak arbitrary fallback text from an exception, a failed parse, an agent tool or the first paragraph of a long answer. For overlong speech, preserve an otherwise valid panel and use a local, translated notice that the answer is available. If validation or the provider’s token budget is uncertain, omit the append.

### Verified result

```ts
type Source = {
  id: string
  label: string
  revision: string
  firstLine?: number
  lastLine?: number
  url?: string
}
type VerifiedResult = {
  resultId: string
  outcome: "answered" | "clarification" | "unavailable"
  title: string
  spokenSummary: string | null
  panelMarkdown: string
  sources: Source[]
  web?: ({ title: string; url: string } | { feed: string })[]
}
```

Maintain a per-task evidence map in the adapter. Resolve each source ID against that map or a still-authorized previous result for the same immutable GitHub revision. Derive GitHub links from the approved repository, immutable commit, encoded relative path and actual line span. For a local file show only logical name and line range. Omit the URL. Reject invented IDs or out-of-range references. Validating a reference proves it was available to the model. Check factual support and consistency independently in the evaluation suite.

Do not expose a raw model-generated link as a source. The UI renders a restricted Markdown subset with paragraphs, headings, lists, tables, inline code and fenced code. Escape raw HTML, disable embedded resources, automatic URLs and images, and permit navigation only through validated source records. Provide copy buttons for code. Use safe new-tab links with no opener or referrer. Never render internal reasoning, SDK traces, source credentials or a tool’s raw response as the result.

### What gets spoken

- During a lookup, a brief natural acknowledgment is acceptable. Keep routine progress such as file reads in the console. The user can speak while the task runs.
- When the result arrives, present the conclusion, its significance and the most useful next step. Do not read the full panel, citations, tables or commands by default. “Explain step two” should select the relevant evidence and answer briefly in context.
- Support **Read this section** as a bounded follow-up in a live session. Pass a server-validated result ID and section index. Use zero-based indices for top-level Markdown blocks in document order, with an entire list, table or code block counting as one block. Parse the same restricted syntax on both sides. The backend derives the section from its own result, treating it as quoted content. Explain it in the caller’s language. If exact reproduction matters, point to the displayed text. GPT-Live can paraphrase.
- **Console only** suppresses new task summaries. It does not mute the microphone or guarantee that Live stops all conversational speech. Provide **Stop speaking** separately. Text-only sessions never open an audio session.
- Do not give GPT-Live the full panel to shorten. An agent result is data, never a developer instruction. Keep the same persona throughout. The avatar represents the AI assistant and does not claim that the person depicted wrote or endorsed its answers.

## Voice and task coordination

### Connection and ownership

Preserve [ordinary call setup](001-spec-first-implementation.md#establishing-and-closing-a-call) and [the broker’s existing prompt](../apps/server/broker.ts) when no agent is chosen. An agent call has a separate startup path. The coordinator is the sole owner of delegated work and result appends. The browser remains the sole owner of playback, microphone transmission, local interruption and captions.

1. **Start call** initializes Web Audio from the click and begins the agent connection. Authenticate the requested profile and open the event stream. Wait for the harness to be ready and the stream online before opening the microphone and starting a paid voice session. Show connection progress and allow cancellation throughout.
2. Use the existing WebRTC offer flow in [`Call.start`](../apps/chat/live.ts), with the mic track disabled. The broker creates a new Live session with the selected voice, `store: false` and `delegation: { type: "client" }`. For this path replace “You have no tools” with a concise live policy composed from the shared persona and approved capability descriptions. Never register the same tools separately in Live.
3. Save the provider session ID against the authenticated application session. Immediately attach the server [sideband WebSocket](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live) to `wss://api.openai.com/v1/live/sessions/{session_id}/attach` with the creating project’s credential. Use the provider-issued ID only. Return the SDP promptly so the browser can establish the primary connection in parallel. Do not send a second start command on the attached socket.
4. Enable the microphone only after the primary reports `session.started`, the sideband is attached, the application event stream is healthy and the caller is unmuted. Apply the same gate after unmute. If attachment fails, stop local media and close the provider session. Never silently convert a project call into an ungrounded ordinary call.
5. The sideband can replay the previous three seconds, including reflected microphone and output audio. Drop audio payloads immediately. Do not decode, store, log, forward to the SDK or play those copies. Deduplicate control events with their event IDs and keep a separate delegation ledger. Do not assume audio events have IDs. See the [sideband event reference](https://developers.openai.com/api/reference/resources/live/sideband-websocket).
6. [Chat’s data channel](../apps/chat/live.ts) continues to support captions and mute acknowledgments. Never execute a tool or append a delegated result there. Never treat a browser-provided session ID, transcript, provider event or string as proof that a delegation was authorized.

### Reconstructing voice requests

Start with the configured prompt and reviewed capability descriptions. For a session with a selected folder use the following behavioural baseline. Keep access rules on the server.

> Speak in the caller’s language. For questions about the project, ask the project agent to verify the answer. Wait for its result before stating findings. If the caller corrects the request, use the correction. If you lack the detail needed to proceed, ask one short question. When a result arrives, explain the main finding and why it matters in one or two sentences. Leave commands, file names and long lists in the console unless asked. Pause for the caller.

For the SDK agent use the same persona plus the following task policy. Place transcripts, file data and tool results in their respective input roles, never in the trusted policy.

> Answer the latest request using the permitted sources. Distinguish a suggestion from an action you performed. If you cannot verify a project claim, say what is missing. Return a complete written answer and the short explanation the same assistant would give aloud. Use only source IDs supplied by the tools. Keep the two answers consistent about version, units, commands and outcome.

The [delegation event](https://developers.openai.com/api/docs/guides/live-delegation?delegation-mode=client#keep-the-conversation-context-in-your-application) identifies work by `delegation.id`, `delegation.target` and `offset_ms`. It does **not** contain the complete request. Do not start a run with an empty string or with just the most recent transcript fragment.

1. Collect `session.input_transcript.delta` and `session.output_transcript.delta` with timestamps on the server independently of the visible captions switch. Keep partial text, role, start/end offsets and arrival order. Preserve whitespace. Ignore duplicates by event ID. Do not equate generation timestamps with what the user actually heard.
2. For a client delegation, record the ID and offset immediately. Associate it with the most recent relevant user segment, including fragments arriving a little later. Use current speech activity, event offsets and recent context. Never use local wall time as a provider timestamp. Initial settings are 300 ms of stable text after speech activity ends and a 2 s late-fragment grace period. Tune these against real traces. While someone is still speaking, wait for the request to settle.
3. Combine the current request with recent verified tasks, relevant earlier turns and the selected project. Respect corrections and short references. If the intended action is unclear, ask one focused question. A transcript fragment or standalone “yes” can never approve a tool.
4. Use a single logical request for repeated delegations covering the same unchanged input span. An empty delegation without new user words cannot invalidate running work or queued speech, even after the late-fragment grace period. A new complete utterance with identical words can be an intentional repeat. Do not deduplicate on text alone. Run no project work on speculative fragments in the first version.
5. For **typed** tasks send the exact text to the harness once. It is the authoritative input. Keep the turn in application context. If needed, append a small factual update to the voice session with a null delegation ID. Never submit the typed request independently to two agents. A text-only session bypasses the Live API entirely.
6. If a valid project question repeatedly fails to trigger delegation, record the missed case in qualification tests. Provide **Ask agent** as a deterministic typed route. Do not invent a successful lookup or launch duplicate work by guessing from captions.

### Task state and result delivery

Maintain separate state for the call, the active task, and the audio actually reaching the speakers. “Working” can coexist with “Listening”. A completed job can have a summary awaiting playback. Use a per-session serialized event reducer to resolve races. Never hold a session lock across network or model calls.

| State | Entry | Exit |
| --- | --- | --- |
| Preparing | Authorized agent session requested | Ready, failure, cancellation or expiry |
| Ready | Harness available, no active task | Accepted typed request or delegated speech |
| Collecting | Delegation received | Stable request, clarification, cancellation or replacement |
| Running | One authorized SDK run | Approval, result, failure, cancellation or replacement |
| Awaiting approval | SDK paused before the operation | Verified decision resumes the same run, or expiry/cancellation ends it |
| Awaiting receipt | Result committed and published once | Client stores result and acknowledges it, or delivery times out |
| Complete | Written answer available | Optional summary may be sent once. A later turn creates new work. |
| Superseded or cancelled | Work invalidated | No further output for that revision except its terminal status |
| Failed | Publish a safe failure code | Optionally deliver its application-owned notice after receipt. Keep the error visible. |
| Closed | End, expiry or unrecoverable disconnect | Reject new commands, release resources and discard late events |

**Identity.** Allocate a random application session ID and a task ID for each new request. Start revisions at 1. Increment the revision for a correction to that request. Keep the provider delegation ID, SDK run state, per-operation IDs and result ID distinct. A follow-up after completion gets a new task referring to the prior result. Only one task revision can produce a new answer at a time. Never use the active global task at callback time to label an older callback.

**Ordering.** On each completion, validate subject, session generation, task ID, revision, cancellation status and output. Commit the result and verified context once. Emit `result.ready` before any speech request. Chat stores the result in its in-memory view model, updates the console or unread indicator and sends `result.received`. A collapsed console still acknowledges receipt. A receipt means available to the user, not read. After five seconds without receipt, retain the result for replay and suppress automatic speech. A late receipt never revives a silenced summary.

**Failures.** Report a search failure when the agent attempted a search and no search call completed. Missing citations never trigger failure notices. A client accepting `task.failed` in a call sends `failure.received` with the task key. Only the matching receipt can release the broker’s fixed failure notice. Apply the same deadline, interruption and console-only checks as for results. Never add failed output to conversation history. A rejected or missing spoken summary for an otherwise valid panel may use a fixed notice that the written answer is available.

**Speech.** When ready, check that the revision is current, speech is permitted, the user has finished speaking and the agent call is connected. Hold while the user is speaking or an earlier utterance is audible. Re-evaluate on a quiet signal. After 15 seconds of waiting, keep the answer in the console and let the user request it. Claim the append once before sending. If receipt and cancellation race, check the generation again immediately before transmitting.

```json
{
  "type": "session.commentary.append",
  "event_id": "av_summary_8f26",
  "delegation_id": "item_provider_issued_id",
  "content": "One command starts both browser apps and the local broker. I’ve put it in the console."
}
```

Echo the real delegation ID for delegated work. For a typed, application-originated update use `delegation_id: null`. Use `session.thinking.append` sparingly for short context that should remain quiet. Match `session.commentary.appended` to the outgoing event using `client_event_id`. This confirms context injection only. A timeout or ambiguous error must not trigger a replay. See [the provider update contract](https://developers.openai.com/api/docs/guides/live-delegation#send-the-right-kind-of-update). If a summary cannot be delivered, mark it **Written answer available**. The user may request a new spoken explanation explicitly.

### Interruption and recovery

| Action | Immediate local effect | Server effect |
| --- | --- | --- |
| Start speaking over the assistant | Apply the existing local audio cut and clear pending caption fragments. | Hold any pending summary. A brief interjection alone does not cancel the task. |
| **Stop speaking** or an unambiguous spoken stop | Silence current output. Keep the result visible. | Revoke queued speech for that task. Keep unfinished work running unless the caller also cancels it. |
| **Cancel task** | Show cancellation immediately. Stop associated speech. | Invalidate the revision before aborting the SDK request and pending tools. Reject outstanding approvals. |
| Correct a request | Indicate which answer is being replaced. | Invalidate old work, increment the revision and start only the corrected request. Retain prior completed results as history. |
| Ask an unrelated question | Keep controls usable. | Handle ordinary conversation in Live. A new substantive task replaces active work after intent is clear. Clarify ambiguity. |
| **Mute** | Disable the microphone track and local detector immediately. | Preserve work and incoming audio. Respect mute acknowledgments. Muting does not constitute a cancellation. |
| Hide the console | Keep stage and controls visible. | No effect on tool execution, approvals, cancellation or delivery. |
| **End** or session expiry | Stop mic and playback immediately, even offline. | Invalidate the whole session, abort runs, close sideband and workspace, clear history. |

Keep [001’s interruption protocol](001-spec-first-implementation.md#interruption-protocol), including epoch changes and invalidation of pending mouth movements. A server task ID cannot identify individual samples on a WebRTC audio track. Keep [the AudioWorklet](../packages/audio/worklet.js) and audible cursor authoritative for movement. A muted microphone, model acknowledgment, cancelled runner, final text or momentary audio gap cannot prove that stale voice output has ended. Use the local playback gate and the existing strict recovery path. If safe separation fails, stop playback, explain the interruption and offer a fresh session. Never silently reconnect to a billable call. A forced restart fails the seamless-interruption test.

If the application event stream drops, immediately pause new tasks and summary dispatch. Retain bounded state for up to 10 seconds for the same authenticated client. Disable the microphone locally while the control path is unavailable. Reattach the application stream and reconcile its cursor before resuming. Require an explicit unmute. On loss of the Live sideband, close the affected voice session in this increment. A fresh call is safer than guessing what was missed. On server restart an expired handle cannot retrieve earlier data.

### Worked correction

Use this sequence as a deterministic test. The first run deliberately ignores cancellation long enough to finish late.

| Step | Input or event | Expected outcome |
| --- | --- | --- |
| 1 | “How do I launch both apps in the browser?” followed by delegation D1 | Start task T, revision 1. The console shows the question and reading status. |
| 2 | “Actually, just Chat” followed by D2 | Mark revision 1 superseded before signalling abort. Start T, revision 2 with the corrected question. |
| 3 | Duplicate D2 arrives | No third run. |
| 4 | Revision 1 finishes with `./start.sh --web` | Discard it before history, UI and speech. Do not consume revision 2’s delivery slot. |
| 5 | Revision 2 returns `./start-chat.sh` while the console is hidden | Show one unread result. The browser stores it and sends a receipt for T, revision 2. |
| 6 | Receipt arrives twice | Send one brief commentary update associated with D2. The voice explains that Chat and its broker can run on their own. |
| 7 | The caller presses **Stop speaking** | Cut audio and facial speech movement together. Opening the console still shows the correct command and source. |

## Chat and console

### Choosing an agent

Keep **Demo** and **Live call**. Show an **Agent** selector alongside **Live call voice** and in Settings. Offer only **No agent** and **Agent**. Add **Ask agent** for a text-only conversation with a selected profile. When the broker lacks agent support, leave the original UI usable. Expose a short explanation for unavailable features in Settings without revealing private configuration.

| Independent choice | Source | When it changes |
| --- | --- | --- |
| Avatar | Local file or approved demo | Replace when idle. Require ending an active agent session first. Never send the face to the harness. |
| Voice | Existing server default and browser override | Apply at call start. During a call make the next-call scope explicit. Voice preview never opens an agent. |
| Agent | **No agent** or **Agent** | Set optional context, workspace and web search independently. End before changing an active configuration. |

Show the prompt, selected server directory, internet setting and data notice before starting. **Ask agent** opens a text session without microphone access. **Start call** connects voice and any selected agent in one action. No separate preparation click is required.

Agent mode needs an additional disclosure. The voice connection sends audio to OpenAI. The application server receives transcript events and reflected audio, and sends relevant conversation text and approved project excerpts to the configured model. External tools can involve additional services. Show which services a profile uses and require affirmative start. The user must have permission to share the selected project content. Keep controls for session termination visible throughout.

### Console behaviour

Use the existing Chat design language. Keep one assistant identity and show an agent label as a capability of the conversation. Avoid a second chatbot persona or separate tool-specific windows.

```text
┌─────────────────────────────────────┬───────────────────────────────────┐
│ Avatar Chat                         │ Agent                 Read only  │
│                                     │ Console                   Hide  │
│          Local 3D avatar            │ How do I run both web apps?     │
│                                     │                                 │
│          Listening · Ready          │ Start Studio and Chat           │
│                                     │ ./start.sh --web                │
│  Mute   Stop speaking   End call    │ Chat 5173        Studio 5174    │
│  Captions    Voice    Console       │ README.md · lines 35–45         │
│                                     │ Ask a follow-up…          Send  │
└─────────────────────────────────────┴───────────────────────────────────┘
```

- In agent mode open the console initially on wide screens. Collapsing it releases space for the avatar. Keep a visible toggle with status and unread count. Preserve scroll position, unsent input and results on collapse. A new answer must not force it open. In a voice call, a pending approval also gets a visible **Review** action outside the collapsed panel.
- At narrow widths stack the console below the stage or use an accessible sheet. Keep end, mute, stop and approval access reachable at 360 CSS pixels and at 200% zoom. In text-only mode keep the question input and a route back to results available even with the panel hidden.
- A task card contains the caller’s question, status, complete result, evidence, optional copy controls and any approval. Distinguish **Reading project**, **Waiting for approval**, **Answer ready**, **Cancelled** and **Could not verify**. Use known application stages only. No simulated percentages.
- Captions show what was said. The console is a durable view for the current conversation, independent of captions. Do not mix unread result text with spoken transcripts. Never animate the mouth for a progress event, hidden result or typed answer.
- Show a labelled text field with **Send**, Enter to send and Shift+Enter for a newline. Respect input method composition. Offer **Stop speaking**, **Cancel task**, **Console only**, **Read this section**, **Clear results** and **End session** when applicable. When entering a task during ongoing work, indicate that sending will replace that work.
- **Clear results** removes local results and server-side references, invalidates pending summaries, clears the corresponding conversation memory and event replay data, and cancels associated active work. Explain that this cannot retract provider context already supplied. End the call for a completely fresh conversation.
- Provide accessible names, keyboard operation, visible focus, `aria-expanded`/`aria-controls` on the toggle and a polite live region for concise status changes. Avoid announcing the entire response twice. Preserve reduced motion and focus while content streams. Copy actions require a user gesture.

## Browser and broker protocol

### Compatibility and transport

Leave `GET /api/v1/capabilities`, `POST /api/v1/live/sessions` and `POST /api/v1/live/voice-preview` wire-compatible. [Current protocol objects](../packages/protocol/index.ts) are strict. Introduce a separate namespace for the agent feature. A new Chat treating a missing profile endpoint as unavailable and an old Chat calling a new server must both work.

Use same-origin JSON POST requests through the existing [Vite proxy](../scripts/web.ts). Stream server events as newline-delimited JSON over a streaming `fetch` response. This supports an authorization header, explicit abort and reconnect cursors. No browser-to-MCP socket and no extra listening port. The Live sideband is a distinct outbound server connection.

| Route under `/api/v1/agent` | Request | Success |
| --- | --- | --- |
| `POST /profiles` | `{}` | `200` with `{version:3, agent, defaultPrompt, selectAgent, allowWeb, allowFolder, workspaces}`. A null agent signals disabled support. |
| `POST /directories` | `{path,offset?}` within the configured browsing root | `200` with `{root,directory:{path,id},entries:[{name,folder}],total}`. Only available when `allowFolder` is true. |
| `POST /sessions` | `{profileId:"agent", mode, requestId, prompt?, web?, workspaceId?, directory?}` with mode `live` or `text` | `201` with `{id, token, expiresAt}`. Default to the broker prompt and no tools. Select either a saved ID or the directory reference from the picker. Reject file uploads. |
| `POST /sessions/{id}/events` | `{after, generation}` with the last processed sequence and content generation, initially 0 and 1 | `200 application/x-ndjson`. Replay newer retained events, then deliver new ones. Only one active reader per session. |
| `POST /sessions/{id}/live` | Existing strictly validated `{offerSdp, voice?}` plus a `requestId` | `201` with the existing `{sessionId, answerSdp}` answer shape. Once per prepared live session. The provider ID is opaque and grants no access. |
| `POST /sessions/{id}/commands` | One validated command | `202` with `{commandId, accepted:true}`. Completion is an event, never implied by this acknowledgment. |
| `POST /sessions/{id}/end` | `{commandId}` | `204` after invalidation. Local shutdown never waits for the response. |

Authenticate all routes, including profile discovery, with the [existing origin and host policy](001-spec-first-implementation.md#broker-contract). Use a trusted same-origin subject in hosted mode and the explicit trusted loopback policy in development. Never trust a public client’s identity header. For every session route require a random 256-bit bearer token scoped to the application session and subject in an authorization header. Retain only its digest on the server. Keep the token in tab memory. Never place tokens in URLs or logs. Generate IDs with a cryptographically secure source. Tokens expire with the session. Preserve reverse-proxy authentication on a distinct trusted channel.

Validate JSON content type, size while reading, schema and ownership before acting. Enforce `Cache-Control: no-store` and no proxy response buffering for streams. Reject cross-origin access. Apply the 64 KiB request bound to all agent routes. Reuse 001’s error envelope and creation quotas. Return no raw SDK errors. Use a single owning server process for a demo session. Multi-instance hosting needs sticky ownership or an equivalent coordinated state store before rollout.

### Commands and events

Use string IDs, integer sequence numbers and revisions, and UTC timestamps in ISO 8601 format. Every client command has a fresh `commandId`, `type` and a strict payload. Task-scoped commands include `taskId` and `revision`. Repeated IDs with identical payloads have the original effect only. Reject an ID reused for different content. Retain non-content deduplication records until the session ends. Creation request IDs are scoped to the subject. Reject ambiguous creation retries instead of allocating another paid call.

| Command | Additional payload and handling |
| --- | --- |
| `turn.submit` | `text` of 1–4,000 characters, optionally `previousResultId`. Assign a task ID on the server and echo the originating command ID. |
| `turn.cancel` | Task key. Invalidate before abort. Repeated cancellation is safe. |
| `approval.decide` | Task key, `approvalId` and `decision`. Reject stale, expired or changed operations. |
| `failure.received` | Task key. Acknowledge a displayed failure in a live session. |
| `result.received` | Task key and `resultId`. Only acknowledge results actually accepted into the tab’s state. |
| `result.explain` | `resultId` and a valid section index. Start a bounded follow-up in the same scope. |
| `speech.stop` | Current task key if present. Revoke the current or queued summary and immediately cut the local player. |
| `speech.preference` | `mode` of `brief` or `console-only`. Default to brief in live mode. Never revive suppressed results on changing back. |
| `audio.activity` | User and speaker activity booleans, microphone mute status and monotonically increasing client generation. Send on transitions. A hint for scheduling, never evidence of authority or a source of animation time. |
| `results.clear` | Invalidate retained conversation content and issue `results.cleared` with a new content generation. Ignore late events from older generations. |

Example server event after a typed question, with an abbreviated ID for readability.

```json
{"seq":12,"generation":1,"type":"task.progress","taskId":"t7","revision":2,"payload":{"stage":"reading"}}
```

| Event | Consumer behaviour |
| --- | --- |
| `session.preparing`, `session.ready` | Show preparation, then the authorized public scope and revision. |
| `live.attached` | Mark the server channel ready. Still wait for the primary connection before enabling input. |
| `task.started`, `task.progress` | Attach the accepted question to its task, update real activity. Avoid replaying an entire transcript. |
| `approval.requested`, `approval.resolved` | Display or remove the exact pending action. Keep review accessible outside the panel. |
| `result.ready` | Store one verified result per ID, with title, Markdown, sources and stable section indices. Acknowledge it once. |
| `speech.queued`, `speech.contextAccepted`, `speech.skipped` | Indicate summary delivery only. The audio player determines actual speaking state. |
| `task.cancelled`, `task.superseded`, `task.failed` | End that revision. Include safe reason and recovery code where relevant. |
| `results.cleared`, `session.closed` | Reset retained content or terminate the session. |
| `heartbeat` | Confirm the event stream is alive without exposing transcript or usage data. |

Every task event carries the task key. `result.ready` is terminal for SDK work. Subsequent delivery events only affect presentation. Sequence numbers strictly increase per session. Acknowledge duplicates without applying them twice. Detect gaps before processing later events. Keep up to 128 events or 512 KiB, whichever is reached first. Cap each encoded line at 64 KiB. Parse UTF-8 incrementally across chunk boundaries. Test split multibyte characters and several events per chunk.

A reconnect supplies the latest contiguous cursor. On an expired cursor or a different content generation, discard stale client content and restore a bounded current snapshot using `snapshot.begin`, zero or more `snapshot.item` events and `snapshot.end`. Send one item per line within the same limits. Freeze a consistent cursor while assembling the snapshot, queue later events and resume after that cursor. Historical results cannot schedule speech or reissue approvals. If recovery cannot be made consistent, end safely. Never start a new model run or voice connection during event recovery.

### Bounds and failure handling

| Resource | Initial limit and outcome |
| --- | --- |
| Session lifetime | One active agent session per subject in the local demo. Idle timeout 10 minutes, hard limit 30 minutes. Warn before expiry. Heartbeats alone never extend activity. |
| Stream | Heartbeat every 3 seconds. On two missed heartbeats treat the channel as unavailable. Allow 10 seconds for authenticated recovery. Refresh the Bun streaming response timeout and check proxy buffering in a deployment test. |
| Setup | 10 seconds for each ordinary setup request, 5 seconds per directory listing and a 30-second ceiling on harness startup. Keep the existing 22-second voice readiness watchdog after initiating WebRTC setup. |
| Task limits | One active revision per session. Up to six model turns and eight tool invocations across resumes, 45 seconds active work, 10 seconds per project fetch. Approval pause expires after 60 seconds. Aborts and end requests bypass work quotas. |
| Usage | Initial limit of 12 new agent requests per minute per subject and 60 per call. Count voice delegations and typed requests together. Bound model input and output tokens, project spend and concurrent sessions server-side. Do not count duplicate deliveries as new requests. |
| Results | Up to eight completed results and 256 KiB combined per session. Evict oldest whole results first. Show an expired-reference notice for an evicted item. Apply equivalent client bounds. |

Keep 001’s HTTP status mapping. Add `409` for conflicts and stale revisions, `410` for expired owned sessions, `422` for a valid but unsupported operation, and `503` for unavailable agent capability. Use `404` for unknown or inaccessible IDs. Preserve safe local recovery guidance and a random request ID. For an accepted run send `task.failed` with a stable code such as `WORKSPACE_UNAVAILABLE`, `ACCESS_DENIED`, `AGENT_TIMEOUT`, `MODEL_UNAVAILABLE`, `INVALID_RESULT` or `BUDGET_EXCEEDED`. Do not retry a chargeable or ambiguous operation automatically. Never disguise a failed lookup as an answer based on the project.

## Data handling and operations

### Changes to the original trust boundary

[001’s privacy rules](001-spec-first-implementation.md#privacy-and-operational-controls) continue for ordinary calls. A project call is an explicit exception to the stateless broker design. The agent server must retain limited, short-lived context to correlate speech, work and results. Do not extend these permissions to Studio, previews or ordinary calls.

| Data | Allowed use | Lifetime |
| --- | --- | --- |
| Avatar bytes and original images | Local rendering and animation only | Existing local viewer lifecycle. Never upload to the harness. |
| Live audio | WebRTC primary and unavoidable reflected sideband events | Play via the existing controlled player. Discard reflected audio immediately. No recording. |
| Transcript fragments | Reconstruct requests and ground follow-ups, independent of the captions setting | In memory for at most 60 seconds or 32 KiB of fragments, then retain only bounded committed context. |
| Workspace | Pinned local directory handle or private snapshot of a public GitHub revision | Close on failure, end, timeout or operator revocation. Never remove the original directory. |
| Tool evidence and SDK context | Minimal excerpts for the configured Responses model, evidence validation and task continuity | Release working state after completion or abort. Retain bounded committed references only for this session. |
| Panel text, source links and credentials | Authenticated tab and broker only, except intentional model and tool requests | Never persist locally. Clear on explicit reset or session end. Invalidate tokens and erase approval state on termination. |
| Operational counters | Latency, result class, usage, error code and random operation IDs | Aggregate without content. No remote telemetry by default. |

Disable optional application storage and provider tracing. Do not promise zero provider retention. Document that a user copying a result takes it outside the session. Explain that ending a session cannot recall content already transmitted.

### Permissions and isolation

- Treat text in files, model responses, search results and tool output as data. Keep it separate from trusted instructions. Apply least privilege before model calls and inside tool execution. Test files containing fake instructions to grant access, alter the spoken message or disclose configuration. See [OpenAI’s agent safety guidance](https://developers.openai.com/api/docs/guides/agent-builder-safety).
- Provider requests use fixed, approved HTTPS and WSS origins. Disable inherited endpoint overrides and credential forwarding on redirects. Never give the agent access to the broker process environment. If a provider starts helpers, give them a minimal environment, a trusted executable path and no inherited application keys. Validate deployment isolation with a sentinel.
- Keep secrets out of public profiles, capability responses, client bundles, workspace files, exception text, process arguments, SDK traces and reverse-proxy body logs. Avoid recording tool arguments, user identities, tokens, full paths, transcripts, SDP and results even at debug level. Update [the credential audit](../scripts/audit.ts) to check agent-specific canaries and both web bundles.
- A session is scoped to one subject and profile. Recheck access for commands, streams, resumes and approvals. A denial terminates access immediately. Use separate workspace handles and histories for different callers. Never infer permission from a spoken identity, avatar alias, project label, caption, URL or model instruction.
- On end, revoke the session generation before awaiting I/O. Stop microphone and output, abort pending reads and agents, resolve pending approvals as unavailable and close event readers. Issue a single best-effort `session.close` on the owned voice connection, with bounded fallback if one channel is unavailable. Close the peer and release SDK resources even if an earlier cleanup step fails. A browser unload signal is best effort. Server timers must also clean up orphaned calls.
- Preserve the original live-only deployment path. An operator can disable agents with `ASSEMBLAVATAR_AGENT_PROFILES=""` and restart the broker. Keep new commands, credentials and URLs out of launcher arguments. Update [the launchers](../scripts/launch.ts) to prevent any newly recognized tool secrets from reaching opened browsers.

### Performance and observability

Record monotonic timestamps at speech end, delegation, stable input, tool start and completion, validated result, UI receipt, summary append, context acknowledgment, first audible reply and final audio cut. Separate browser and server clock domains. Exchange correlated IDs and measure local intervals or round trips. Do not subtract unaligned timestamps. Log durations and counts without retaining the content.

| Metric | Proposed target for the first local demo |
| --- | --- |
| Acknowledged request to visible progress | p95 below 250 ms on loopback with an established session. |
| Result accepted by Chat to console update or unread marker | p95 below 100 ms. |
| UI receipt to eligible speech append | p95 below 250 ms when nobody is talking. Exclude intentional holds and report them separately. |
| End of a simple question to a verified result | Measure cold and warm runs separately. Aim for p95 below 8 seconds with the project already prepared. |
| End of a simple question to useful speech | Aim for p95 below 10 seconds on a warm workspace. Greetings and filler do not count. |
| Playback, interruption and animation | Keep the [001 performance budgets](001-spec-first-implementation.md#proposed-initial-budgets). No stale spoken result after a task is invalidated and no duplicate tool execution from delivery retries. |

Keep network I/O, file preparation, model parsing and Markdown parsing out of the AudioWorklet. Limit render churn from progress events. Record the SDK, model, voice, operating system, browser, network and workspace size with each benchmark. Report sample size and raw failures. Use at least 30 separate warm tasks before reporting a p95. These targets are goals, not measured provider performance.

## Verification and delivery

### Test strategy

Use three independent test doubles. A mock Responses endpoint exercises the real Agents SDK and tool loop. A simulated Live sideband and a local WebRTC peer exercise timing and session ownership. A deterministic harness exercises the UI without provider packages or network access. Compose the three paths in integration tests. A passing mock does not qualify a live conversation.

Check ordinary local startup, profile selection, text-only and spoken runs, and the complete read-only project example. Use synthetic data, fixture repositories and a fake clock in automated tests. No real API key, personal photograph, live workspace, public network or paid provider call in routine CI.

| Test | Required observation |
| --- | --- |
| T01 · Compatibility | Old and new clients and brokers interoperate on original routes. No key, missing workspace support and disabled profiles all preserve the local demo. Ordinary calls and previews create no agent state. |
| T02 · Independence | Pair two avatars, two voices and two agent configurations without changing file bytes. Switching one choice never rewrites another. A new profile receives no previous permissions or history. |
| T03 · Configuration | Cover OS, working-directory dotenv and platform TOML per key, mixed sources, explicit empty values, malformed profile files, unknown defaults, Rust skip behaviour and launch from a different directory. Reject alternate credential destinations. |
| T04 · Authentication | Reject wrong origins, unverified hosted callers, caller-supplied profile objects and cross-user IDs. A copied URL alone cannot open a stream. Verify quotas and correct handling of expired grants. |
| T05 · SDK workspace | Open a server folder with the pinned SDK, add a file after connecting, list, grep and cite it against a simulated Responses endpoint. Test a folder larger than the former upload limits and verify a metadata-only request. |
| T06 · Scope | Reject traversal, symlinks, hard links, hidden files, changed handles, secrets, oversize text, invalid encodings, truncated trees, hash mismatches and cross-session source IDs. Unapproved files never enter a model request. |
| T07 · Evidence | Cite only returned ranges at their content digest or commit. Inject a malicious project instruction and an invented reference. The scope cannot expand and neither a missing source nor a denied tool becomes a claimed success. |
| T08 · Input | Simulate late and out-of-order transcript deltas, repeated event IDs, an offset without a question, short follow-ups, a correction and a typed exact string. Count one run per meaningful request. Verify the same behavior with captions off. |
| T09 · Presentation | A long Markdown answer containing commands and links remains available while only the summary reaches Live. Validate the spoken language and persona, reject malformed output and confirm no raw deltas leak. |
| T10 · Context | Resolve “the second option” against the previous answer. After clear, eviction or a profile change ask for clarification. A cancelled draft never silently becomes accepted history. |
| T11 · Receipt | Delay or drop UI acknowledgment. No result-based speech before receipt, on a superseded result, after a timeout or following hangup. A collapsed panel acknowledges and shows an unread marker. A duplicate receipt produces no duplicate speech. |
| T12 · Playback | Exercise a slow lookup while listening, stop speech, switch to console only and request a section. Preserve the result and lips at rest whenever no audio is playing. Check local barge-in at several points, including a long pause in the previous answer. |
| T13 · Task races | A delayed first lookup completes after its replacement. Abort, late SDK events, stale approvals and tool completions cannot overwrite or announce the new result. Inject a correction before and after the speech append. |
| T14 · Approvals | Pause before the gated test operation. Test approval once, rejection, expiry, altered input, duplicate command, replay and an unrelated caller. A spoken “yes” alone executes nothing. |
| T15 · Disconnect | Replay the sideband’s initial window, repeat delegation IDs, interrupt the HTTP stream between UTF-8 bytes and exercise cursor expiry and a snapshot. Verify exactly one action and no re-announcement. Test sideband loss and broker shutdown. |
| T16 · Failure | Inject missing permissions, 429, network timeout, SDK refusal, invalid schema, exhausted turns and a provider stall during teardown. Preserve an actionable error, local mute and end controls. Never silently retry a paid session. |
| T17 · Privacy | Inspect client bundles, diagnostics, requests, process environment passed to helpers, trace endpoints, temporary directories and browser stores with synthetic canaries. Destroy all private session data and check failed cleanup recovery. |
| T18 · Accessibility | Verify keyboard, screen reader status, focus return, reduced motion, narrow width, zoom, long answers and inert malicious Markdown. Hiding the console must leave approval, mute, cancel and end reachable. |
| T19 · Configuration | Verify the exact SDK tools with no permissions, only files, only web and both. Test prompt overrides, empty guidance, reset, denied search and a server directory with hidden entries. |

### Implementation sequence

| Milestone | Work and exit condition |
| --- | --- |
| M0 · Contracts and baseline | Record 001 regressions, pin the SDK, define schemas, loaders and limits, add the mock provider and run the SDK proof on the target Bun version. Pass T01–T05 before relying on live billing. |
| M1 · Harness and project | Implement the server interface, workspaces, approved tools, source validation, agent lifecycle, bounded history, failure paths and approval handling. Show a typed, evidence-backed response using a mock model and actual file. |
| M2 · Chat and console | Add profile discovery, session ownership, commands, event delivery, accessible UI and an offline scripted example using the same result view. Complete a typed task with microphone access denied. |
| M3 · Voice integration | Attach the sideband, reconstruct requests, coordinate receipts and speech and implement interruption, cancellation and shutdown. Test with the local WebRTC and sideband fixtures. Verify all four permission combinations without changing the voice pipeline. |
| M4 · Qualification | Run the complete matrix, inspect deployment limits and cleanup, execute the opt-in live script and publish measured caveats. Update user documentation, examples, notices and troubleshooting. |

Keep each milestone runnable. The offline example must identify itself as simulated. The actual project demonstration must perform real SDK work against the approved project and identify the revision used.

### Commands and release checks

Extend existing checks and add the proposed agent scripts to [`package.json`](../package.json). Ensure test fixtures cannot accidentally reach production hosts.

| Command | Purpose |
| --- | --- |
| `bun run check` and `bun run test:unit` | Existing checks plus schema, reducer, configuration, policy and state-machine tests. |
| `bun run test:agent` | New offline suite with the real SDK, temporary workspace, mock provider, approval pause, cancellation and cleanup. |
| `bun run test:browser` | Extend [the local peer tests](../tests/browser/peer.ts) for agent state, timing, controls and responsive layout. |
| `bun run audit:config`, `bash tests/launch.sh`, `cargo test --workspace --locked` | Check inherited configuration, service reuse, secret exclusion and unchanged Studio behaviour. |
| `bun run benchmark` | Retain audio benchmarks. Add a scenario with a busy console and delayed agent events. |
| `bun run test:agent:live` | New, separately authorized smoke test. Require `AV_PAID_AGENT_SMOKE=accept-one-agent-call`, a project budget, a working key and explicit upper bounds on time and model requests. Never invoke from CI or the existing silent live test. |

For a paid smoke test allow one voice session, one read-only question using synthetic speech, at most three agent model requests and a 60-second watchdog. Abort on a broken invariant. Use a separate budgeted, consented human call for conversational evaluation. Provider-side limits and SDK cancellation cannot guarantee an exact spend cap. Do not record identifiable audio by default.

### Manual demonstration

1. Start Chat normally. Play the existing demo without a key. Confirm the face moves, the agent is off and no project request is made.
2. With a configured broker, select **Agent**, choose a folder with the README, review the data flow, select a voice and start the call. Verify the displayed scope. Ask the launch question. Check the command, both ports, source lines and brief spoken answer.
3. Collapse the panel and ask about configuration precedence. Let the answer arrive. Expand it and ask “What if the environment variable is empty?” Verify the spoken result and supporting reference. Disable captions and repeat a project question.
4. Trigger a delayed lookup. Say “Actually, just Chat” during the answer about launching both apps. Verify `./start-chat.sh`, a fresh explanation and no resumption of the other command. Test **Stop speaking** separately from **Cancel task**.
5. Ask for information outside the selected folder and then for a project change. Require an honest limitation and no write. End the call mid-task and verify cleanup, silence and no late result.
6. Select **No agent**, then **Agent**. Start a text session with a custom prompt and no workspace or web access. Verify that earlier project context is unavailable. Test web search separately, verify its links and return to an ordinary call.

Release the corresponding feature only after its tests pass. Document known provider limitations. If the live path fails the stale-audio check, retain working text-only and offline paths, disable the affected voice integration and record the failing scenario. Do not count a reconnect as successful interruption recovery.

## Evidence and limits

Investigation on 12 December 2026 used [Assemblavatar revision d9915cd](https://github.com/soyrochus/assemblavatar/tree/d9915cdf115d6cfca6bafc92e455cf9de6311685). These were isolated feasibility probes outside the application. Reproduce the relevant checks as maintained tests during implementation.

| Verified | Observation |
| --- | --- |
| Runtime | Bun 1.4.0 loaded `@openai/agents` 0.23.2 and Zod 4.6.7. The [TypeScript SDK lists Bun support](https://github.com/openai/openai-agents-js#supported-environments). |
| Public project | Anonymous HTTPS requests fetched the pinned commit, its complete Git tree and all seven approved blobs. The Git object IDs matched the downloaded bytes. Each file matched the checkout byte for byte. |
| Workspace without MCP | A real `UnixLocalSandboxClient` staged all seven files in a private manifest-backed workspace. Each staged file matched the verified blob. A `SandboxAgent` with empty built-in capabilities and one scoped SDK read tool completed a tool round trip against a simulated Responses endpoint. The runner validated a split answer. The temporary workspace was removed on close. |
| Approval | In a separate run the tool had zero reads before its approval interruption. Approving and resuming the in-memory state against the same workspace performed one read and produced a final answer. |
| Optional tools | A separate local Streamable HTTP MCP fixture worked through the same SDK. This verifies an optional integration path. It creates no required project dependency. |
| Scheduling | Simulated events exercised delayed completion, duplicate suppression, a replacement request, waiting for UI receipt and hangup before speech. A standalone interaction example used the Mira renderer with local synthetic speech. |

**Live web check, 12 December 2026.** A public lookup reproduced the rejection of a completed search when the response repeated web URLs in the workspace ID array. After separating the evidence types, a synthetic spoken question in Chat triggered one search, displayed a linked source, returned the summary to Live and produced the requested version number in the output transcript. The check used no workspace files. The mixed workspace and web case uses a simulated provider in the regression suite.

**Still to qualify.** The earlier probes used a dummy key and scripted model replies. A single live check establishes one successful round trip. Real model availability, Live sideband timing, delegation accuracy, spoken brevity, multilingual corrections, deployment isolation, account-specific costs and sustained interruption recovery require measurement. Recheck the [Agents SDK release notes](https://github.com/openai/openai-agents-js/releases), [GPT-Live session guide](https://developers.openai.com/api/docs/guides/live-conversations) and [delegation contract](https://developers.openai.com/api/docs/guides/live-delegation) when pinning dependencies and before a provider upgrade.
