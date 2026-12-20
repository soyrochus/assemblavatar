# Assemblavatar

[![Code license MIT](https://img.shields.io/badge/code_license-MIT-238636)](LICENSE)
[![Author's avatar for non-commercial use](https://img.shields.io/badge/avatar-non--commercial-b45309)](#authors-avatar--non-commercial-use-license)
[![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](package.json)
[![Rust 1.100](https://img.shields.io/badge/Rust-1.100-CE422B?logo=rust&logoColor=white)](rust-toolchain.toml)
[![Bun 1.4](https://img.shields.io/badge/Bun-1.4-14151A?logo=bun&logoColor=white)](package.json)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-087E8B?logo=tauri&logoColor=white)](apps/studio/src-tauri/Cargo.toml)
[![Three.js r187](https://img.shields.io/badge/Three.js-r187-6047DB?logo=threedotjs&logoColor=white)](apps/studio/package.json)

**Give your AI a face.**

Assemblavatar is a shared TypeScript library for adding expressive 3D avatars to apps powered by large language models (LLMs). Create an avatar once, then use it for voice conversations with a model or as an optional visual interface for an existing agent harness.

Imagine building a language tutor. Your agent harness tracks the learner’s progress and chooses the next exercise. Your app passes the tutor’s spoken reply to Assemblavatar, which animates the face in time with the audio. The learner sees the same familiar face even if you switch models or voices.

| Studio · Pose controls | Chat · Voice controls |
| :---: | :---: |
| [![Studio showing the Smile preset and facial controls](docs/screenshots/studio.png)](docs/screenshots/studio.png) | [![Chat ready for a live call with Vesper selected and the voice preview available](docs/screenshots/chat.png)](docs/screenshots/chat.png) |

Both screenshots show [Iwan van der Kleijn’s avatar](avatars/soyrochus.avatar), available under a [separate non-commercial license](#authors-avatar--non-commercial-use-license).

## How it fits together

- **[Studio](apps/studio)** lets you create an avatar from a single front-facing photo. You can add more views or refine the portrait with OpenAI. Tune expressions, preview speech and export a portable `.avatar` file.
- **[The runtime](packages/runtime)** combines lip and jaw movement with expressions, blinks and subtle head movements. Both Studio and Chat use the same runtime and [Three.js renderer](packages/renderer) to animate the avatar locally.
- **[Chat](apps/chat)** shows how to use the library in a conversation. [Choose a Chat mode](#choose-a-chat-mode) to try the offline demo, talk directly to GPT-Live or [ask an agent](#ask-an-agent) by voice or text. During a call you can [share a camera or screen](#share-a-camera-or-screen). The agent can consult a project, search the web and show detailed answers with sources while the avatar speaks briefly.

To build your own interface, see how [Chat loads an avatar](apps/chat/main.tsx) and [connects a live audio track](apps/chat/live.ts) to the [audio player](packages/audio). If your model returns text, use text-to-speech to generate the audio first.

Assemblavatar is a development preview. See the [photo workflow and current limitations](specs/decisions/0002-photo-studio.md).

## Run locally

From the repository root on Linux, run `./start.sh` to open Chat in your default browser and launch desktop Studio. Choose **Play demo** in Chat to try it without an OpenAI key.

| Command                     | Opens                                             |
| --------------------------- | ------------------------------------------------- |
| `./start.sh`              | Chat, its local broker and desktop Studio         |
| `./start-chat.sh`         | [Chat](http://localhost:5173) and its local broker |
| `./start-chat.sh --workspace-root "$HOME/src"` | Chat with [server browsing](#choose-a-server-workspace) rooted at your `src` directory |
| `./start-studio.sh`       | Desktop Studio                                    |
| `./start-studio.sh --web` | [Studio browser preview](http://localhost:5174)    |
| `./start.sh --web`        | Both browser apps and the local broker            |

Add `--no-open` to print web addresses without opening browser tabs. The launchers reuse running previews with their existing settings. When you specify `--workspace-root`, stop any running Chat launcher first with Ctrl+C. Closing desktop Studio also stops Chat if the same command started it.

You can invoke the scripts by path from another trusted directory. They read `.env` from the directory you launched them in. The first launch installs missing Bun dependencies from the lockfile and builds the native editor if needed. Subsequent desktop launches use the existing release binary. Run `bun run build:studio` after source changes, or use the development commands below.

### Prerequisites and development commands

On Ubuntu x86-64 install Bun 1.4.0, rustup with Rust 1.100.0, a native compiler, pkg-config, OpenSSL, GTK 3 and WebKitGTK 4.1 development libraries. The [Linux test workflow](.github/workflows/check.yml) lists the build packages. Use a graphical session with WebGL 2 for the editor. The first dependency installation needs registry access or a populated cache. Studio development and builds fetch two [pinned MediaPipe models](models/vision.json) from Google if missing. The installer contains the verified models. No downloads are required for local creation in the installed app.

```sh
bun install --frozen-lockfile
bun run setup:vision
cargo build --workspace --locked
bun run dev
```

Open [Chat](http://localhost:5173) and choose **Play demo**. Switch questions during playback or turn captions on. Start `bun run dev:studio` in another terminal for the desktop editor. For browser-only inspection, `bun run dev:studio:web` serves a [Studio preview](http://localhost:5174) with photo import, local reconstruction, calibration and export. Use desktop Studio for saved projects, advanced manual fitting and OpenAI edits.

`bun run dev` runs the loopback session broker and Chat. To manage them separately use `bun run dev:chat` and `bun run dev:server`. Chat without a broker still supports file preview and demo speech. Stop a running development server with Ctrl+C before starting another instance on the same port.

### Try a round trip

1. Open Studio. Use **Choose photos** and **Create 3D avatar** or **Try demo** for a supplied example. Edit the alias, choose **Smile** and change a slider. Drag to orbit, scroll to zoom, try Mesh and switch back to Front. Play the calibration clip. Test Vowel O, lip closure and both blinks.
2. Select **Export avatar**. Review the notices and the fitted mouth contact measurements where available. Confirm only the checks and permissions that apply. Save the file.
3. In Chat, choose **Load avatar** or drop the file. The model stays local. Use **Avatar details** to inspect credits or restore the original demo. A ready-made [demo package](apps/chat/public/mira.avatar) is included.
4. In Chat, select **Demo** and **Play demo** to hear the avatar speak, or choose one of the live options below.

### Choose a Chat mode

Open [Chat](http://localhost:5173) with `./start-chat.sh`. You can use the built-in avatar in every mode. **Live call** is also where you start a text-only agent session.

| What you want to do | What to select | What happens |
| --- | --- | --- |
| Try the avatar offline | **Demo** → **Play demo** | Plays prerecorded answers. No key or microphone required. |
| Talk directly to the model | **Live call** → **No agent** → **Start call** | GPT-Live handles the conversation. The agent’s workspace and web search tools are unavailable. |
| Ask the agent by text | **Live call** → **Agent** → **Ask agent** | Opens the console for typed questions and written answers. The microphone stays closed. |
| Talk to the agent | **Live call** → **Agent** → **Start call** | Speak or type. Hear a short summary and open the full report and sources in the console. |

For all three online options, set `OPENAI_API_KEY` in the [broker configuration](#configuration). If Chat is already running, stop the launcher with Ctrl+C, run `./start-chat.sh` again and reload the page. Calls, agent requests and searches can incur charges. During a call, **Mute** stops microphone transmission and **Captions** toggles the text on the avatar.

While the avatar speaks, Chat can briefly lower the volume to check for speech. A local detector compares the microphone with room noise and playback echo. A confirmed interruption stops the old reply. **Stop speaking** works manually even if detection is unavailable.

Open **Settings → Microphone diagnostics** during a call to check input level, background level, speech confidence and recent local decisions. The last 20 decisions stay in memory until the call ends. The detector saves no audio. Nearby voices can still interrupt the avatar. Use **Mute** while listening in a crowded room.

### Share a camera or screen

GPT-Live-1.2 calls start with microphone audio only. Once the call connects, choose **Share camera** or **Share screen** below the avatar. Approve access in the browser. Try showing a handwritten sentence and asking for a hint, then correcting it while the avatar watches.

The preview shows the view sent to OpenAI. **Mute** affects the microphone only. Chat never requests system audio. Choose **Stop sharing** before switching sources or to continue by voice. Ending the call or losing the agent connection releases the shared view. Reconnecting never restarts sharing.

**Privacy and cost.** Share only what you intend to show, including any visible faces, notifications or other windows. Video goes directly to OpenAI over WebRTC. Chat saves no frames. Descriptions can appear in transcripts and [saved agent conversations](#conversation-history). Stopping prevents new frames. Earlier views can remain in the conversation until you end the call. [Live pricing](https://developers.openai.com/api/docs/models/gpt-live-1.2) is higher while sharing video. Agent and tool usage is billed separately.

In an agent call, Live can discuss the view. The workspace agent receives text and has no video feed. Say or type the exact error or filename when you want the agent to investigate. Text on screen cannot authorise a search or expand the agent’s permissions. Zoom in on small text and check important details yourself. Live may miss quick changes.

See the [offline sharing tests and performance limits](specs/decisions/0005-visual-conversation.md) for what has been verified.

### Choose the live voice

Open **Live call** or **Settings** in Chat and use **Live call voice**. **Default** follows the broker's `OPENAI_LIVE_VOICE` setting, which falls back to `marin`. Selecting a named preset saves its ID in this browser when storage is available. Choose **Default** to clear that preference. Other users, avatar files, the configured model and the prerecorded demo are unaffected.

The dropdown includes **Feminine** and **Masculine** where [OpenAI documents a presentation](https://developers.openai.com/api/docs/guides/live-conversations#voice-options). Listen to any listed preset with **Preview voice** before calling. The sample uses the listed language, or English for the standard voices.

**New previews use GPT-Live credits.** The broker opens a brief [GPT-Live WebSocket session](https://developers.openai.com/api/reference/resources/live/primary-websocket) and requests a greeting using generated silence. The microphone stays closed. Each successful sample stays in memory in the current tab until reload or closure, so you can switch voices and replay it without another charge. Cancelling stops the preview, but a submitted request may already have incurred charges.

During a call, **Voice for next call** lets you choose a new voice while keeping the current conversation going. End the call and start another when you are ready. [GPT-Live sets the voice at session creation](https://developers.openai.com/api/docs/guides/live-conversations#voice-options). Changing the selection alone never starts a call.

With GPT-Live-1.2, try Senda or Lino for Spanish from Spain. **Reply timing** controls how soon the avatar responds during pauses. Choose **Patient** for more thinking time, **Balanced** for the default or **Quick** for shorter exchanges. The choice lasts until you reload or close the tab. Changes during a call apply to the next call. Speaking speed and microphone sensitivity stay the same.

### Ask an agent

The [OpenAI Agents SDK for TypeScript](https://openai.github.io/openai-agents-js/) runs in the local Bun broker and uses the same OpenAI key as GPT-Live. Typed requests go directly to the agent. During a call, GPT-Live can answer conversational remarks itself and delegate tasks such as checking a file or looking up current information. The agent returns a written report and a short summary for the avatar.

Select **Agent** under **Live call** or **Settings**. You can use a workspace, web search or both. Leave the workspace empty and web search off for a session labelled **Conversation only**.

| Before starting the session | Example |
| --- | --- |
| **Prompt** — give the agent background or instructions for voice and text. Clear the field to remove your guidance or choose **Reset prompt** to restore the broker default. | “Explain technical terms in plain English. Lead with the decision I need to make.” |
| **Workspace** — choose **Browse server** → a [server folder](#choose-a-server-workspace) → **Use this folder**. The agent can list, search and read files there. It cannot edit files or run shell commands. | “Read the meeting notes and list the unresolved decisions. Cite the relevant lines.” |
| **Enable internet access** — allow the agent to search public information. You can leave the workspace empty. | “Search the web for the latest stable Bun release. Cite the official release notes.” |
| **Workspace** and **Enable internet access** — select the Assemblavatar repository and enable search. | “Which Bun version does this project pin? Compare it with the latest stable release and cite both sources.” |

Choose **Ask agent** or **Start call** when ready. To change the prompt or permissions, choose **End session** or **End call** first. Selecting **No agent** resets the agent options.

#### How internet access works

**Enable internet access** starts unchecked. Both text and voice sessions still contact OpenAI. Checking the box lets the agent use [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search) when needed. The agent can still answer without searching. Search queries can reach search providers, so keep confidential details out of web requests.

**Did the agent search?** At the top of the console, **Web search** describes the session’s permissions. After the agent searches, the status shows a web source count or **Web search completed** if there are no displayable citations. Chat still presents the answer and can speak its summary. A failed search gets a separate error message.

When references are available, open **Sources** and look under **Web sources**. Chat makes only HTTPS links matched to the search provider’s results clickable. [Live data feeds](https://developers.openai.com/api/docs/guides/tools-web-search#sources) can appear by name without a public URL, such as **Weather feed via OpenAI**. The source list tells you what the agent consulted. Check the original material to confirm individual claims.

If the checkbox is disabled, check [`ASSEMBLAVATAR_AGENT_ALLOW_WEB`](#configure-the-harness) on the broker. Its default of `true` lets users choose whether to enable search. If the **Agent** selector is missing, check that Chat is using the local broker with a configured API key and an enabled agent model and catalogue.

#### Use the agent console

The console shows your messages, the avatar’s replies, task status and agent reports. It follows spoken exchanges even when **Captions** is off. On a narrow screen, select **Console** to open it.

- **Show complete answer** opens the full report. **Sources** shows the cited file lines, web links and data feeds when available. Choose **Follow up** on an earlier report to include it in your next typed question.
- During a call, **Read this section** asks for a short explanation of one block. **Console only** suppresses spoken task summaries and failure notices. **Stop speaking** interrupts audio. **Cancel task** stops work in progress. Submitting a new task replaces pending work.
- Scroll up to pause automatic scrolling. **Jump to latest** returns to the newest messages. **Hide console** preserves your unsent draft and stops history downloads while the avatar can still speak.

#### Conversation history

By default the local broker keeps agent history in memory until the session ends. The console loads 20 entries at a time and keeps up to 60 on screen, with one report or source list open at a time. The agent gets limited recent context and summaries of earlier answers. You can still select any report from the current session.

To save completed conversations on the broker, set `ASSEMBLAVATAR_CHAT_HISTORY_DAYS=7` in your environment or working-directory `.env`, or set `ASSEMBLAVATAR_CHAT_HISTORY_DAYS = 7` in your user configuration. Restart Chat. Choose 1–365 days. Zero, an empty value or an invalid value uses session memory. The setting applies to all agent conversations on this broker. If the private directory is unavailable or accessible through workspace tools, Chat shows that history lasts only until the session ends.

**Saved conversations** opens read-only history for the same browser without starting the microphone, an agent or workspace access. You can inspect and delete individual conversations. Clearing site cookies loses access to existing archives from that browser. **Clear results** during a session removes its timeline and reports and cancels pending work.

On Linux the database lives at `$XDG_DATA_HOME/assemblavatar/chat/history.sqlite` or `~/.local/share/assemblavatar/chat/history.sqlite`. It can contain sensitive transcripts, answers and citations. It is readable by the local OS account and is not encrypted by the app. No audio or avatar media is stored in this database. The broker removes expired conversations when persistent storage is active. Turning retention off leaves existing archives on disk. Delete unwanted conversations before disabling it. See the [conversation history specification](specs/003-specs-conversation-history.md).

#### Choose a server workspace

On Linux, **Browse server** starts in the Assemblavatar application directory by default, even if you launch Chat from another directory. To browse other projects, set the top folder for this launch with `--workspace-root`. Both `./start-chat.sh` and `./start.sh` accept this option.

```sh
./start-chat.sh --workspace-root "$HOME/src"
```

In Chat, select **Agent** → **Browse server**, open a project, then choose **Use this folder**. If you choose `$HOME/src/project-a`, the agent can search that project and its subfolders. Sibling projects stay outside the session. Choosing the root itself gives the agent access to eligible files across the whole tree.

The flag accepts an absolute path or a path relative to the directory you launched from. It sets `ASSEMBLAVATAR_WORKSPACE_ROOT` for this launch and leaves the working directory and `.env` lookup unchanged. Without the flag, the [usual configuration order](#configuration) applies. In the environment, `.env` or `config.toml`, set `ASSEMBLAVATAR_WORKSPACE_ROOT` to an absolute path such as `/home/alex/src`, to `.` for the launch directory, or to an empty value to disable browsing. Separately configured saved workspaces remain available.

The browser requests one level of names at a time and sends a directory reference when you start. There is no file upload, indexing step or temporary copy. The agent uses read-only tools on the broker machine to list directories, find files by name, search for literal text and read line ranges. A new search sees files added or edited during the session. The agent cannot run shell commands or change files.

Choose a directory whose contents you have permission to share. The tools read UTF-8 text up to 4 MiB per file. They skip hidden paths, links, common credential files, `localfixture`, dependency trees and common build outputs. These filters cannot identify every secret. For the precise limits see the [workspace specification](specs/002-spec-incorporate-agent-sdk.md#server-workspaces).

**Privacy and access.** OpenAI receives your prompt, requests, relevant conversation and tool results, which may include relative filenames and excerpts. In a call the broker also receives transcripts and reflected audio from Live. It discards the audio. Chat renders your avatar locally. Sharing a screen can reveal the avatar and any visible photos. End the session for fresh provider context or to change settings. Choices stay in tab memory until you select **No agent** or reload. Ending a session cannot recall data already sent or copied. Provider policies and charges apply.

#### Configure the harness

These optional settings use the [normal precedence](#configuration). Restart the broker to apply changes. Keep the default prompt free of secrets because Chat displays it.

```toml
OPENAI_AGENT_MODEL = "gpt-5.4-mini"
ASSEMBLAVATAR_DEFAULT_AGENT = "agent"
ASSEMBLAVATAR_AGENT_PROMPT = "Be clear and concise. Ask when a request is unclear."
ASSEMBLAVATAR_AGENT_ALLOW_WEB = true
```

Leave `ASSEMBLAVATAR_DEFAULT_AGENT` empty for **No agent**. A suggested selection never starts a session. Set `ASSEMBLAVATAR_AGENT_ALLOW_WEB=false` to disable web search for everyone using the broker. Allowing the option still requires the user to switch it on. An empty `OPENAI_AGENT_MODEL` or `ASSEMBLAVATAR_AGENT_PROFILES` disables the harness.

The default `ASSEMBLAVATAR_AGENT_PROFILES=builtin` needs no file. An absolute path optionally exposes [saved workspaces](specs/002-spec-incorporate-agent-sdk.md#catalogue-format). Saved local folders use the same live read-only tools. An existing file allowlist still limits access. Pinned public GitHub workspaces require internet access and use a separate temporary snapshot. Existing version 1 catalogues contribute only workspace IDs, labels and approved files. Their role prompts and tools no longer apply.

Agents are enabled only for the trusted local demo. The [SDK adapter](apps/server/agent/openai/index.ts) controls tool registration. Use its native MCP support for integrations that need it. Chat needs no MCP server.

### Create from photos

1. Choose or drop up to eight JPEG or PNG photos of one person. Confirm you have permission to use their likeness. The first is the front view. Choose a well-lit photo taken at eye level, with eyes open and lips gently closed. Use the role menu to change the front view or mark a photo as an expression or evaluation reference.
2. **Keep likeness** starts from the original photo. For an optional edit in desktop Studio, select **Improve the portrait** to adjust lighting, colour and background. Choose **Make changes** to write a specific request, such as “Give me short silver hair and keep my glasses and freckles.”
3. Review the photos selected for the edit. The current appearance is the primary reference. You can add up to three more original front or side views. Confirm the selection and choose **Generate preview**. Each request also needs approval in the desktop dialog. Review the result beside the input and discard or accept it. You can save the generated PNG or select the original front photo and choose **Use for appearance** to switch back.
4. You can request additional side views or expressions one at a time. Generated angles are estimates for visual review. Only real, sufficiently turned views contribute to depth. Expression references guide individual movement presets. Evaluation views stay out of automatic fitting and remote edits.
5. Choose **Create 3D avatar** and play the speech preview. Check the smile, teeth, blinks and a slight turn before exporting. Use **Photos** to revisit the references. For the earlier stylised template and manual landmark comparison, use **Advanced · manual fitting** in desktop Studio.

The portrait looks best from the front. Facial depth, the outline of hair and clothing, teeth and movement are approximations. The avatar contains an identifiable texture that recipients can extract. Check the outline for unwanted details and share only with permission. Use the matching version of Chat to open these files.

**Save** stores private, immutable revisions under the platform's local app data path for `com.assemblavatar.studio/projects`. On Linux this normally resolves to `~/.local/share/com.assemblavatar.studio/projects`. A saved project can contain a sensitive likeness. It is local and is not encrypted by Studio. Optionally store sanitized real crops in one expiring sidecar for 24 hours or seven days. Expiry is enforced on loading and during periodic cleanup while running. **Avatar details** permits source purge or revocation and project removal. **Projects** lists saved avatars and permits deletion. Deleting a project cannot remove external originals, exports, backups or material already transmitted.

Desktop Studio sends only the selected, re-encoded images and edit instructions to OpenAI after confirmation. The images can include visible backgrounds. Charges may apply. Discarding a result cannot retract a request. Never paste an API key into the editor or Chat.

## Configuration

Each host resolves its own applicable keys independently at startup. The first present value wins.

1. OS environment of the launched process.
2. Exactly `.env` in its startup working directory. No parent search, mode files or variable interpolation.
3. Per-user `config.toml` in the platform configuration directory.

| Platform | Location                                                                                  |
| -------- | ----------------------------------------------------------------------------------------- |
| Linux    | `$XDG_CONFIG_HOME/assemblavatar/config.toml` or `~/.config/assemblavatar/config.toml` |
| macOS    | `~/Library/Application Support/Assemblavatar/config.toml`                               |
| Windows  | `%APPDATA%\Assemblavatar\config.toml`                                                   |

An explicitly empty `OPENAI_API_KEY` disables provider access in that process even when a lower source contains a key. No key is required for local work. Keep secrets private to the account running the app. Use a trusted working directory. Never use a `VITE_` variable for a secret. The [dotenv example](.env.example) lists the recognized keys. The [settings registry](packages/config/settings.json) includes defaults and limits. Restart after changing settings. An installed desktop shortcut may use a different working directory from a terminal.

Desktop Studio uses `gpt-image-2.5-sunburst` by default when a key is available. You can set `OPENAI_IMAGE_MODEL` to another [compatible image editing model](https://developers.openai.com/api/reference/resources/images/methods/edit) or an empty string to disable editing. Replace the TOML placeholder privately.

```toml
OPENAI_API_KEY = "replace-locally"
OPENAI_LIVE_MODEL = "gpt-live-1.2"
OPENAI_LIVE_VOICE = "marin"
ASSEMBLAVATAR_PORT = 8787
ASSEMBLAVATAR_LOOKAHEAD_MS = 80
```

Chat defaults to `gpt-live-1.2` for direct calls, agent calls and voice previews. An explicit `OPENAI_LIVE_MODEL` takes precedence. Set it to `gpt-live-1.1` and restart the broker for the previous audio-only setup. Other model IDs and older brokers also use the original voice list without video or reply timing. If a saved voice is unavailable, Chat uses the server default and keeps your preference for compatible calls.

For the broker, the development origin defaults to `http://localhost:5173`. For hosting, serve `apps/chat/dist` on HTTPS, configure the exact `ASSEMBLAVATAR_CHAT_ORIGIN` and proxy the same-origin `/api/v1/` routes to the loopback broker. Use an authenticating reverse proxy that strips any client-supplied `X-Verified-Subject` and injects a verified identity. Preserve Origin and Fetch Metadata, enforce CSRF protection and per-client quotas, disable request body logging and set provider spend controls. Do not expose a development server or rely on the internal rate limiter for a public multi-instance deployment. No hosted deployment is included.

## Build and verification

| Command                             | Result                                                                                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run setup:vision`            | Prepare the two verified face models before running checks in a fresh checkout                                                                                    |
| `bun run check`                   | TypeScript, lint, formatting, schema drift, registered assets, generator and workspace checks                                                                     |
| `bun run test:unit`               | Offline component and integration cases                                                                                                                           |
| `bun run test:agent`              | Real SDK with simulated Responses, workspace checks, approval, cancellation, delivery and replay |
| `cargo test --workspace --locked` | Native configuration, fitting, image, revision and expiry cases                                                                                                   |
| `bun run audit:config`            | Separate Bun startup and credential sentinel check in both UI bundles                                                                                             |
| `bash tests/launch.sh`            | Start both browser apps from a temporary directory, check settings and reuse. Requires free ports 5173, 5174 and 17887                                            |
| `bun run test:browser`            | Build and test offline transfer, animation and local WebRTC in Chromium with synthetic media                                                                      |
| `bun run test:desktop`            | Linux Xvfb smoke test with disposable config and storage. Requires D-Bus, Xvfb and software OpenGL                                                                |
| `bun run benchmark`               | Five-minute synthetic worklet runs at two sample rates and five delays. Writes `reports/replay.json`                                                            |
| `bun run build`                   | Vite web bundles under `apps/*/dist`, notices and inventories. Requires the host Cargo dependencies in cache                                                    |
| `bun run build:studio`            | Tauri release binary under `target/release`                                                                                                                     |
| `bun run bundle:deb`              | Unsigned Linux package under `target/release/bundle/deb`                                                                                                        |
| `bash tests/desktop/package.sh`   | Launch an extracted Debian package on a temporary X display and capture `reports/desktop.png` for inspection. Requires FFmpeg and the desktop test dependencies |

Use `bun x playwright install chromium` if needed or point `CHROMIUM_PATH` to a compatible executable. Native tests run on the Tauri system webview. A fresh copy of the app has no remote provider enabled.

### Troubleshooting

- For disabled live calls check the broker's startup message and the public `/api/v1/capabilities` response. Check the launch directory with `pwd`, check the configured origin against the address bar and restart the broker after rotating a key. Avoid sending shell variables or configuration files in a bug report.
- Missing sharing controls? Check `videoInput` in `/api/v1/capabilities?live=2`, browser capture support and WebRTC H.264 availability. An audio-only connection can still work. If setup with video fails, **Retry with audio only** starts a new call on request. The first attempt may already have incurred charges. See the [visual conversation specification](specs/005-specs-gpt-live-1.2-and-visual-conversation.md) for the separate opt-in live trial.
- For a missing 3D view check WebGL 2 support, graphics acceleration and the system WebKitGTK version, then choose **Retry**. For voice, use HTTPS or localhost and check the browser's audio and microphone permissions.
- To import a raw GLB, use indexed triangles, embedded material data and named morph targets for `jawOpen`, `lipClose`, `lipRound`, `lipSpread`, `smile`, `blinkL` and `blinkR`. The [GLB reader](packages/avatar-format/glb.ts) lists the supported subset. No additional face model installation is needed.

`bun run test:agent:live` is an optional paid check on Linux with Chromium and `libespeak-ng.so.1`. Set a project budget first. It uses a synthetic README and requires explicit OS settings `AV_PAID_AGENT_SMOKE=accept-one-agent-call` and `AV_AGENT_BUDGET_CONFIRMED=yes`. It allows one synthetic voice question, one Live session, up to three Responses requests and a 60-second watchdog. A pass confirms a verified result and delivery to Live. Assess actual speech quality and timing separately. These limits cannot guarantee an exact spend.

`bun run test:live` is separate. It requires the OS opt-in `AV_PAID_SMOKE=accept-one-session`, authorized project access and a configured budget. It attempts one billable, silent WebRTC session and closes it. The browser watchdog is 30 seconds. This does not enforce a dollar limit or evaluate voice quality. For conversation testing follow the [five-minute protocol](specs/001-spec-first-implementation.md#five-minute-script) with a consenting participant and local capture.

## Principles of Participation

Everyone is invited and welcome to contribute: open issues, propose pull requests, share ideas, or help improve documentation. Participation is open to all, regardless of background or viewpoint.

This project follows the [FOSS Pluralism Manifesto](./FOSS_PLURALISM_MANIFESTO.md), which affirms respect for people, freedom to critique ideas, and space for diverse perspectives.

## License and Copyright

Copyright (c) 2026, Iwan van der Kleijn

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.

[MIT](LICENSE) covers original code. [Asset descriptors](models/assets.json) cover the included procedural head and synthetic rehearsal clips. The [Studio model register](models/vision.json) records the separately licensed MediaPipe assets. No DECA or FLAME model files are required or distributed. A file's asset credits and a person's permission have independent scopes. The software licence does not grant likeness, third-party model or hosted service rights.

Use `bun scripts/demo.ts` to regenerate Mira. The optional `python3 scripts/fixtures.py` uses a local eSpeak NG library to render the original text to PCM. Listen to and review regenerated fixtures before refreshing the recorded hashes. The release build fails if registered bytes change. Use `bun scripts/schemas.ts` after deliberate format changes and run the compatibility suite. The [format sources](packages/avatar-format) enforce semantic and binary checks beyond the JSON schemas.

See the [implementation spec](specs/001-spec-first-implementation.md) and [original product blueprint](specs/docs/Assemblavatar.json).

### Author's Avatar — Non-Commercial Use License

Copyright © 2026 Iwan van der Kleijn. All rights reserved.

The file `avatars/soyrochus.avatar` depicts the likeness of the author of Assemblavatar, Iwan van der Kleijn, and is expressly excluded from the project's MIT License.

The author grants permission to freely use, reproduce, modify and redistribute this avatar for non-commercial purposes, including personal, educational, research, artistic and experimental use, subject to the following conditions.

- **Attribution.** Appropriate credit must be given to Iwan van der Kleijn and the Assemblavatar project.
- **No commercial use.** The avatar may not be used for commercial purposes, advertising, marketing, product promotion or the promotion of any commercial interest.
- **No political use.** The avatar may not be used to promote, endorse, oppose or otherwise support any political party, candidate, movement, campaign, ideology or political cause.
- **No impersonation or misrepresentation.** The avatar may not be used to deceive others or to suggest that the author has made statements, expressed opinions or endorsed activities that he has not personally authorized.
- **Preservation of terms.** These conditions apply equally to modified versions, derivative works and generated audiovisual content featuring the author's likeness. Redistributed copies of the avatar must retain this license notice.

The author retains all applicable rights to his name, image, likeness and identity. No permission beyond that expressly granted above is implied.

These restrictions apply exclusively to the author's avatar and do not affect the MIT License governing the Assemblavatar software.
