# Assemblavatar

Studio edits a 3D head and writes a portable `.avatar` file. Chat opens the file locally, animates it from audio and offers either a scripted demo or a GPT-Live call. Both use the same TypeScript animation engine and Three.js renderer. This is a working development preview. See [verification and limitations](specs/decisions/0001-preview.md) for what has actually been exercised.

## Run locally

From the repository root on Linux, run `./start.sh` to open Chat in your default browser and launch desktop Studio. Choose **Play demo** in Chat to try it without an OpenAI key.

| Command | Opens |
| --- | --- |
| `./start.sh` | Chat, its local broker and desktop Studio |
| `./start-chat.sh` | [Chat](http://localhost:5173) and its local broker |
| `./start-studio.sh` | Desktop Studio |
| `./start-studio.sh --web` | [Studio browser preview](http://localhost:5174) |
| `./start.sh --web` | Both browser apps and the local broker |

Add `--no-open` to print web addresses without opening browser tabs. The launchers reuse running previews with their existing settings. Press Ctrl+C to stop the apps started by that command. Closing desktop Studio also stops Chat if the same command started it.

You can invoke the scripts by path from another trusted directory. They read `.env` from the directory you launched them in. The first launch installs missing Bun dependencies from the lockfile and builds the native editor if needed. Subsequent desktop launches use the existing release binary. Run `bun run build:studio` after source changes, or use the development commands below.

### Prerequisites and development commands

On Ubuntu x86-64 install Bun 1.4.0, rustup with Rust 1.100.0, a native compiler, pkg-config, OpenSSL, GTK 3 and WebKitGTK 4.1 development libraries. The [Linux test workflow](.github/workflows/check.yml) lists the build packages. Use a graphical session with WebGL 2 for the editor. The first dependency installation needs registry access or a populated cache.

```sh
bun install --frozen-lockfile
cargo build --workspace --locked
bun run dev
```

Open [Chat](http://localhost:5173) and choose **Play demo**. Switch questions during playback or turn captions on. Start `bun run dev:studio` in another terminal for the desktop editor. For browser-only inspection, `bun run dev:studio:web` serves a [Studio preview](http://localhost:5174) with calibration and file downloads. Native projects, fitting and image editing require the desktop application.

`bun run dev` runs the loopback session broker and Chat. To manage them separately use `bun run dev:chat` and `bun run dev:server`. Chat without a broker still supports file preview and demo speech. Stop a running development server with Ctrl+C before starting another instance on the same port.

### Try a round trip

1. Open Studio. Edit the alias next to the **Demo head** label. Choose Smile and change a slider. Drag to orbit, scroll to zoom, try Mesh and switch back to Front. Play the calibration clip. Test Vowel O, lip closure and both blinks.
2. Select **Export avatar**. Review the notices and the fitted mouth contact measurements where available. Confirm only the checks and permissions that apply. Save the file.
3. In Chat, choose **Load avatar** or drop the file. The model stays local. Use **Avatar details** to inspect credits or restore the original demo. A ready-made [demo package](apps/chat/public/mira.avatar) is included.
4. For a live call, configure the broker, restart it and choose **Live call**. Start and end a call deliberately. Use the mute button to stop live microphone transmission. Audio, captions and the browser copy of the avatar are transient. Charges and provider data policies can apply.

### Experimental photo fitting

In desktop Studio choose **References**. Use only material you have permission to process. Choose a front view, centre the head and correct the nine points in the indicated order. Left and right here refer to the displayed image. Click to place a point or enter its pixel coordinates. Add extra real views with a signed yaw estimate. Use positive yaw when the nose moves toward screen right. Reserve an independent **Evaluation** view to score the fit. Do not mix subjects. The user must check quality, visible features and the number of people.

**Fit neutral head** estimates proportions and the local colour palette on the original stylised template. View the side profile, inspect the front overlay and adjust expressions. **Rig details** shows each view's alignment error. With extra angles and an Evaluation view it also compares a front-only fit to the combined fit on that withheld view. The scores are saved with the private project. Lower error indicates closer landmark alignment. Judge resemblance separately.

Groups of corresponding skin colours are sampled locally. The source remains in memory by default. Editing fitted identity references requires a new fit or discarding those edits. An Expression reference proposes a control strength after manual review. Synthetic candidates can only serve as expression references.

**Save** stores private, immutable revisions under the platform's local app data path for `com.assemblavatar.studio/projects`. On Linux this normally resolves to `~/.local/share/com.assemblavatar.studio/projects`. A saved project can contain a sensitive likeness. It is local and is not encrypted by Studio. Optionally store sanitized real crops in one expiring sidecar for 24 hours or seven days. Expiry is enforced on loading and during periodic cleanup while running. **Rig details** permits source purge or revocation and project removal. **Projects** lists saved heads and permits deletion. Deleting a project cannot remove external originals, exports, backups or material already transmitted.

The optional image-edit action requires an enabled model, a credential in the native process and separate consent for a specific crop. It sends one sanitized crop to OpenAI Images after confirmation. Closing the review can discard the result but cannot retract a sent request. Never paste an API key into the editor or Chat.

## Configuration

Each host resolves its own applicable keys independently at startup. The first present value wins.

1. OS environment of the launched process.
2. Exactly `.env` in its startup working directory. No parent search, mode files or variable interpolation.
3. Per-user `config.toml` in the platform configuration directory.

| Platform | Location |
| --- | --- |
| Linux | `$XDG_CONFIG_HOME/assemblavatar/config.toml` or `~/.config/assemblavatar/config.toml` |
| macOS | `~/Library/Application Support/Assemblavatar/config.toml` |
| Windows | `%APPDATA%\Assemblavatar\config.toml` |

An explicitly empty `OPENAI_API_KEY` disables provider access in that process even when a lower source contains a key. No key is required for local work. Keep secrets private to the account running the app. Use a trusted working directory. Never use a `VITE_` variable for a secret. The [dotenv example](.env.example) lists the recognized keys. The [settings registry](packages/config/settings.json) includes defaults and limits. Restart after changing settings. An installed desktop shortcut may use a different working directory from a terminal.

A minimal TOML example follows. Replace the placeholder privately. An image model is optional and must support the image edits endpoint.

```toml
OPENAI_API_KEY = "replace-locally"
OPENAI_LIVE_MODEL = "gpt-live-1.1"
OPENAI_LIVE_VOICE = "marin"
ASSEMBLAVATAR_PORT = 8787
ASSEMBLAVATAR_LOOKAHEAD_MS = 80
```

For the broker, the development origin defaults to `http://localhost:5173`. For hosting, serve `apps/chat/dist` on HTTPS, configure the exact `ASSEMBLAVATAR_CHAT_ORIGIN` and proxy the same-origin `/api/v1/` routes to the loopback broker. Use an authenticating reverse proxy that strips any client-supplied `X-Verified-Subject` and injects a verified identity. Preserve Origin and Fetch Metadata, enforce CSRF protection and per-client quotas, disable request body logging and set provider spend controls. Do not expose a development server or rely on the internal rate limiter for a public multi-instance deployment. No hosted deployment is included.

## Build and verification

| Command | Result |
| --- | --- |
| `bun run check` | TypeScript, lint, formatting, schema drift, registered assets, generator and workspace checks |
| `bun run test:unit` | Offline component and integration cases |
| `cargo test --workspace --locked` | Native configuration, fitting, image, revision and expiry cases |
| `bun run audit:config` | Separate Bun startup and credential sentinel check in both UI bundles |
| `bash tests/launch.sh` | Start both browser apps from a temporary directory, check settings and reuse. Requires free ports 5173, 5174 and 17887 |
| `bun run test:browser` | Build and test offline transfer, animation and local WebRTC in Chromium with synthetic media |
| `bun run test:desktop` | Linux Xvfb smoke test with disposable config and storage. Requires D-Bus, Xvfb and software OpenGL |
| `bun run benchmark` | Five-minute synthetic worklet runs at two sample rates and five delays. Writes `reports/replay.json` |
| `bun run build` | Vite web bundles under `apps/*/dist`, notices and inventories. Requires the host Cargo dependencies in cache |
| `bun run build:studio` | Tauri release binary under `target/release` |
| `bun run bundle:deb` | Unsigned Linux package under `target/release/bundle/deb` |
| `bash tests/desktop/package.sh` | Launch an extracted Debian package on a temporary X display and capture `reports/desktop.png` for inspection. Requires FFmpeg and the desktop test dependencies |

Use `bun x playwright install chromium` if needed or point `CHROMIUM_PATH` to a compatible executable. Native tests run on the Tauri system webview. A fresh copy of the app has no remote provider enabled.

### Troubleshooting

- For disabled live calls check the broker's startup message and the public `/api/v1/capabilities` response. Check the launch directory with `pwd`, check the configured origin against the address bar and restart the broker after rotating a key. Avoid sending shell variables or configuration files in a bug report.
- For a missing 3D view check WebGL 2 support, graphics acceleration and the system WebKitGTK version, then choose **Retry**. For voice, use HTTPS or localhost and check the browser's audio and microphone permissions.
- To import a raw GLB, use indexed triangles, embedded material data and named morph targets for `jawOpen`, `lipClose`, `lipRound`, `lipSpread`, `smile`, `blinkL` and `blinkR`. The [GLB reader](packages/avatar-format/glb.ts) lists the supported subset. No additional face model installation is needed.

`bun run test:live` is separate. It requires the OS opt-in `AV_PAID_SMOKE=accept-one-session`, authorized project access and a configured budget. It attempts one billable, silent WebRTC session and closes it. The browser watchdog is 30 seconds. This does not enforce a dollar limit or evaluate voice quality. For conversation testing follow the [five-minute protocol](specs/implementation.md#five-minute-script) with a consenting participant and local capture.

## Code, assets and rights

[MIT](LICENSE) covers original code. [Asset descriptors](models/assets.json) cover the included procedural head and synthetic rehearsal clips. No DECA or FLAME model files are required or distributed. A file's asset credits and a person's permission have independent scopes. The software licence does not grant likeness, third-party model or hosted service rights.

Use `bun scripts/demo.ts` to regenerate Mira. The optional `python3 scripts/fixtures.py` uses a local eSpeak NG library to render the original text to PCM. Listen to and review regenerated fixtures before refreshing the recorded hashes. The release build fails if registered bytes change. Use `bun scripts/schemas.ts` after deliberate format changes and run the compatibility suite. The [format sources](packages/avatar-format) enforce semantic and binary checks beyond the JSON schemas.

See the [implementation spec](specs/implementation.md) and [original product blueprint](specs/docs/Assemblavatar.json).
