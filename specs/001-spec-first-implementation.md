# Assemblavatar implementation specification

**Revision 0.1 · 12 December 2026 · Design for implementation**

**Source of product behaviour** — [Assemblavatar product blueprint v1.0](docs/Assemblavatar.json). Use the [interactive mockup](docs/Assemblavatar.html) and [PDF](docs/Assemblavatar.pdf) for visual intent. The portraits, example conversation, motion curves and slider values are illustrative. Obtain separate production assets and measure actual behaviour.

**First demonstration** — Open Chat with a licensed, expressive 3D head. Speak for five minutes. Interrupt it halfway through an answer. The sound and the mouth must stop together, and the next answer must start without replaying the old one. Demonstrate this before spending time on the accuracy of a reconstructed face.

**Complete product** — With permission, a person imports a front photograph into desktop Studio, optionally adds other angles, reviews a fitted head, calibrates expressions and exports one portable file. A fresh browser loads that file locally and animates the same head during a voice conversation. Neither photographs nor reconstruction software are needed in Chat.

## Contents

1. [Scope and decisions](#scope-and-decisions)
2. [Architecture and repository](#architecture-and-repository)
3. [Configuration](#configuration)
4. [Licensing and asset provenance](#licensing-and-asset-provenance)
5. [Portable avatar format](#portable-avatar-format)
6. [Runtime and renderer](#runtime-and-renderer)
7. [Audio and facial motion](#audio-and-facial-motion)
8. [Chat and voice sessions](#chat-and-voice-sessions)
9. [Desktop Studio](#desktop-studio)
10. [Reconstruction and expressions](#reconstruction-and-expressions)
11. [Privacy and operational controls](#privacy-and-operational-controls)
12. [Verification and performance](#verification-and-performance)
13. [Delivery plan](#delivery-plan)
14. [Release checklist](#release-checklist)

## Scope and decisions

### Reading this specification

- **Required** behaviours are the product contract. A failed requirement blocks the milestone that claims it.
- **Defaults** are proposed engineering choices for a first implementation. These include file limits, operating systems, model candidates, timings and quality thresholds. Change a default with a recorded reason, updated fixtures and the relevant measurements.
- **Experiments** have explicit exit conditions. Their results are unknown. An experiment cannot silently become a production dependency.

This document defines work to build. Commands, paths, interfaces, example files and performance budgets below are proposed targets. No implementation or benchmark is implied.

### Product boundaries

| ID | Required outcome | Primary implementation | Acceptance |
| --- | --- | --- | --- |
| AV-01 | A five-minute two-way call with pauses and interruption | Chat, audio, runtime, voice broker | V01–V04 |
| AV-02 | One portable avatar plays locally with identical calibrated controls in both apps | Format, runtime, renderer, Studio export | V05–V08 |
| AV-03 | A real front view is enough to start. Extra angles constrain the same neutral head | Studio, reconstruction provider | V09–V10 |
| AV-04 | Expressions preserve identity and can be inspected, corrected and rejected | Studio, fitting and mixer | V08, V10–V11 |
| AV-05 | Users control capture, reuse, external editing, retention and deletion | Studio, Chat, native storage | V11–V13 |
| AV-06 | Original software can be published under MIT with independently tracked asset terms | All packages and release process | V14 |
| AV-07 | The product remains usable when a permission, connection, model or graphics capability fails | Both apps and broker | V04, V06, V12, V15 |
| AV-08 | Broker and Studio resolve each setting in the specified order and never expose the key to a UI | Configuration loaders and launchers | V16 |

Two user-facing applications share one embedded SDK. A small Bun service creates live sessions. There is no avatar hosting service in v1. The conversation uses a supported synthetic voice. The likeness supplies appearance only. Voice cloning, webcam puppeteering, full bodies, group calls, cross-device project sync, training foundation models and an avatar marketplace are outside v1.

### Technology decisions

| Area | Decision | Reason and boundary |
| --- | --- | --- |
| Workspace | [Bun workspaces](https://bun.sh/docs/pm/workspaces), TypeScript strict mode, Vite, Cargo workspace | Use Bun for JavaScript dependencies, scripts, unit tests and the broker. Vite builds browser and webview assets. Cargo owns native crates. |
| Desktop | Tauri 2, React, TypeScript, Rust | React owns editing state. Rust owns local files, long jobs and privileged operations through scoped commands. |
| Browser | React, TypeScript, WebRTC, Web Audio, AudioWorklet | Browser APIs handle permission, streaming, the playback clock and device changes. Bun runs on the development machine and server. |
| Drawing | Three.js with WebGL 2 and a shared camera and material setup | Both apps render the same GLB through the same component. Verify hardware support at startup. |
| Shared engine | A TypeScript SDK with a deterministic reference mixer | Both hosts consume the same package. Keep host APIs outside the mixer. |
| Native and WebAssembly | Rust for desktop geometry and native jobs. Rust compiled to WASM for measured runtime bottlenecks | Benchmark the complete call path before adding a second implementation. Keep the public SDK stable. |
| Likeness | Independent local reconstruction with replaceable providers | Evaluate FLAME 2023 Open first. Preserve a working pre-rigged path throughout. |
| Distribution | MIT for independently authored software, separate asset terms | Exclude DECA code, weights and generated fixtures. Review every distributed model and export path. |

**Initial validation matrix.** Start on Ubuntu x86-64 with the Tauri system webview and a current desktop Chromium browser. Add Firefox, Safari and the Windows and macOS desktop builds as named release targets after measuring them. Record OS, webview, GPU, driver, browser version, screen refresh and audio device per run. A passing Chromium test cannot certify a Tauri webview. A touch-friendly Chat layout is required. Mobile voice support requires its own device results.

## Architecture and repository

### What crosses each boundary

```text
Desktop device
  real references -> private project -> local fitting -> calibrated rig
                              |                               |
                    optional selected edit                preview SDK
                              |                               |
                         OpenAI Images                 validated .avatar
                                                              |
                                                 user transfers one file
                                                              |
Browser device                                                v
  microphone ---- WebRTC ----> GPT-Live            Chat -> local SDK -> WebGL
  speakers <---- delayed audio graph <---- remote track     ^      |
                          |                                |      |
                          +---- local speech analysis -----+      |
                          +---- output clock ---------------------+

  Chat ---- SDP offer ----> Bun broker ---- session creation ----> OpenAI
       <--- SDP answer ----            <--- session answer ------
```

Studio preview and package validation work offline once the app and approved assets are installed. Chat can preview a local file without microphone access or contacting the broker after the app assets load. A call requires network access. The service never receives an avatar, source images, a database reference to a person, or the call's media stream. Audio goes directly between the browser and the voice provider. The optional Studio image path is specified separately.

### Proposed layout

```text
apps/
  chat/                   browser UI, call controller, WebRTC adapter
  studio/                 desktop UI and project editor
    src-tauri/            native shell, permissions, file and job commands
  server/                 Bun session broker
packages/
  avatar-format/          versioned schemas, reader, writer, validation reports
  runtime/                public SDK, control evaluation, motion composition
  renderer/               Three.js adapter, scene presets and resource ownership
  audio/                  worklets, sample clock, speech estimator, replay adapter
  protocol/               broker request and response types, error codes
  config/                 Bun loader, shared setting definitions and test vectors
  ui/                     shared accessible controls and theme tokens
crates/
  config/                 native configuration loader for Studio
  geometry/               landmark alignment, fitting and mesh checks
  reconstruction/         native provider contract, job driver and import adapters
  animation/              optional profiled Rust kernels
  wasm/                   optional bindings for selected kernels
models/                   approved asset descriptors, checksums and notices
tests/
  fixtures/               synthetic inputs and cleared redistributable fixtures
  integration/            offline playback, package and cross-host tests
  browser/                Chat flows and fake media devices
  desktop/                installed Studio flows on the system webview
  benchmarks/             repeatable call and reconstruction measurements
specs/                    this document and future decision records
```

- `avatar-format` has no UI, Tauri or Three.js dependency. Its reader is the authoritative validator in both apps. The desktop exporter also checks the completed bytes before saving.
- `runtime` consumes validated rig data and pure timing inputs. `audio` supplies timed control samples. `renderer` applies frames to the validated scene. Only hosts coordinate these components. Never import an application into a package.
- Keep provider-specific events in adapters. The Bun service imports `protocol` and server-only configuration. No broker key or native module may enter the web bundle.
- Use `workspace:*` for internal packages. Pin Bun and Rust toolchains and commit `bun.lock` and `Cargo.lock` at bootstrap. Add optional crates when their experiments justify them. Keep model binaries, personal projects, API keys and private captures outside version control.
- Version the SDK, package format and editable desktop project independently. Record compatibility in fixtures. Changing a UI label must not force a file migration.

### Development interface

Define the following root scripts in the bootstrap milestone. A clean checkout must have a useful offline mode without credentials or downloaded face models.

| Command | Contract |
| --- | --- |
| `bun install --frozen-lockfile` | Install the locked workspace after the initial lockfile exists. |
| `bun run dev:chat` | Start the local Chat UI with a cleared rig and deterministic replay available. |
| `bun run dev:server` | Start a loopback-only broker. Report live capability as unavailable when unconfigured. |
| `bun run dev:studio` | Start Tauri with the Vite editor and native commands. |
| `bun run check` | Format and lint checks, strict types, schema drift and import boundary checks. |
| `bun run test:unit` | Run Bun tests for workspace packages and broker with network disabled. |
| `cargo test --workspace --locked` | Verify native crates, fixtures and cancellation. |
| `bun run test:browser`, `bun run test:desktop` | Run Playwright in real browsers and a native webview smoke harness respectively. |
| `bun run test:live` | Explicit opt-in with a test project, consent, runtime cap and cost ceiling. Never run on an ordinary pull request. |
| `bun run build` | Produce versioned production bundles and a dependency and asset inventory. Desktop packaging runs on each target OS. |

## Configuration

### Resolution order

**Resolve each setting independently, highest priority first.** The same rules apply to the OpenAI API key and all other application parameters. Both the Bun server and the Rust host capture their inherited environment and real working directory at process launch. Standalone browser code receives only the explicitly public subset from its host.

| Priority | Source | Rule |
| --- | --- | --- |
| 1 | OS environment variables | Read a snapshot of the inherited process environment before any dotenv loader runs. |
| 2 | `.env` in the present working directory | Read exactly `<startup cwd>/.env` using the OS working directory API. Never walk upwards or search the executable, project, avatar or home directory for extra dotenv files. |
| 3 | Platform-specific local configuration | Read one per-user `config.toml` from the directory below. Use the same keys as the environment. |

Use built-in defaults only for optional settings absent from all three sources. There is no default API key. A setting from a higher priority source overrides only that setting. Do not copy file entries into the environment. Pass the resolved key explicitly to the provider client so SDK defaults cannot bypass this order. Resolve the file location using OS directory information from the process itself. A value in a file cannot redirect configuration discovery.

| System | Configuration file |
| --- | --- |
| Linux | `$XDG_CONFIG_HOME/assemblavatar/config.toml` when the variable contains an absolute path, otherwise `$HOME/.config/assemblavatar/config.toml` |
| macOS | `$HOME/Library/Application Support/Assemblavatar/config.toml` |
| Windows | `%APPDATA%\Assemblavatar\config.toml` using the roaming application data known folder |

Follow the [XDG base directory rules](https://specifications.freedesktop.org/basedir/latest/) and [platform configuration directories](https://docs.rs/dirs/latest/dirs/fn.config_dir.html). A service uses the account running it. A desktop shortcut can have a different working directory from a terminal. Opening a project must never change where settings are read. Document the effective working directory in local troubleshooting without publishing user paths to remote logs.

### Settings registry

All names are uppercase. Both loaders consume the same versioned registry and conformance fixtures. A process validates values for the settings it uses. Register any new configurable parameter here with its consumer, type, range, exposure and fallback. Apply the same three-source lookup. Values controlling rights, per-action consent and microphone activation cannot be supplied by configuration.

| Key | Consumer | Type, constraint and fallback |
| --- | --- | --- |
| `OPENAI_API_KEY` | Broker, native Studio | Secret string. Missing or explicitly empty disables provider calls in that process. No baked-in credentials. |
| `OPENAI_LIVE_MODEL` | Broker | Approved GPT-Live model ID. Initial candidate `gpt-live-1.1`, subject to project access and contract tests. |
| `OPENAI_LIVE_VOICE` | Broker | Default preset, initially `marin`. A named selection in Chat overrides it for the requested session. |
| `OPENAI_IMAGE_MODEL` | Native Studio | Compatible image-edit model ID. Absent or empty disables optional remote editing. |
| `ASSEMBLAVATAR_PORT` | Broker | Integer 1–65535, default 8787. Listen on loopback by default. |
| `ASSEMBLAVATAR_CHAT_ORIGIN` | Broker | Single trusted web origin. Default `http://localhost:5173` for development. Require HTTPS outside loopback. |
| `ASSEMBLAVATAR_LOOKAHEAD_MS` | Broker and Studio | Integer 0–200, initial 80. Public playback value. Include the resolved value in benchmark records. |
| `ASSEMBLAVATAR_MODEL_DIR` | Native Studio | Absolute directory containing reviewed assets. Default `models/` under the user's application data directory. |
| `ASSEMBLAVATAR_LOG_LEVEL` | Both hosts | One of `error`, `warn`, `info`, `debug`. Default `info`. Redaction applies at all levels. |

The registered endpoints for credentialed calls are fixed to the provider. Keep launch-time configuration (such as the choice of trusted origin) out of user-importable files. Untrusted working directories must never supply executable commands, alternate credential destinations or dynamic libraries. Treat the launch directory as trusted configuration input and keep it separate from imported projects.

### Parsing and startup

1. Disable [Bun's automatic dotenv loading](https://bun.sh/docs/runtime/environment-variables) in the workspace with `env = false` in `bunfig.toml`. Use `bun run --no-env-file <entrypoint>` for standalone launches. Ensure parent scripts, tests and Tauri launchers also preserve the original environment and working directory. Disable Vite env-file discovery for UI builds with [`envDir: false`](https://vite.dev/config/shared-options.html#envdir). Never prefix credentials with `VITE_` or inject the full environment into a bundle. See [Vite environment handling](https://vite.dev/guide/env-and-mode).
2. Read UTF-8 files. Missing files are normal. For dotenv support one `NAME=value` per line, optional surrounding single or double quotes, blank lines and whole-line comments beginning with `#`. Trim unquoted outer whitespace. Preserve literal inner characters including `$`, `#` and `=`. Disallow interpolation, command execution, duplicate keys and multiline values. Ignore unrelated environment names. Report unknown Assemblavatar keys locally.
3. TOML uses flat top-level names, quoted strings and native integers. Reject malformed files and duplicate keys with a safe diagnostic giving source, key when known and line number. Never echo the offending line. For a required read failure or ambiguous syntax, disable affected configuration-dependent operations pending correction. Preserve offline preview.
4. For each key select the first **present** entry, then validate and convert it. An explicit empty key suppresses lower credentials. An invalid selected number or enum yields `CONFIG_INVALID` without falling through. Ignore overridden, syntactically valid values. Only report the winning source as `os`, `dotenv`, `file`, `default` or `unset`. Restart to apply changes.
5. Keep real files untracked. Provide secret-free templates, restrict configuration containing credentials to the owning account and exclude it from logs, installers, project backups and crash reports. Never persist an OS key into either file. Studio reads its own configuration locally. A Chat user never needs a local copy of the broker's key.

### Example resolution

An illustrative per-user `config.toml` might contain the following settings. The credential shown is a placeholder. Set the key in any one of the three sources. In a shell use `export OPENAI_API_KEY="your-private-key"` or in `.env` use `OPENAI_API_KEY=your-private-key`. Use a secret manager or a private file to avoid saving a real key in shell history.

```toml
OPENAI_API_KEY = "replace-with-a-private-key"
OPENAI_LIVE_VOICE = "marin"
ASSEMBLAVATAR_PORT = 8787
ASSEMBLAVATAR_LOOKAHEAD_MS = 120
```

In the launch directory, `.env` supplies two overrides.

```dotenv
ASSEMBLAVATAR_PORT=8899
ASSEMBLAVATAR_LOOKAHEAD_MS=100
```

If the OS supplies `OPENAI_API_KEY` and `ASSEMBLAVATAR_LOOKAHEAD_MS=60`, use the OS credential and 60 ms, port 8899 from `.env` and voice `marin` from TOML. Both loaders must produce the same result for shared keys. Test the reverse by removing overrides one source at a time.

## Licensing and asset provenance

### Distribution rule

Publish original Assemblavatar source under the [MIT licence](https://opensource.org/license/mit). Include the copyright and permission notice in source and distributed copies. Identify the copyright holder before publication. Scope the repository licence to the code and documentation we can license. List third-party packages, model files, sample audio, heads, textures, fonts and other assets separately. The licence for an application does not grant rights to the person depicted or to everything a user exports.

| Material | Policy for Assemblavatar |
| --- | --- |
| Independently written Studio, Chat, broker, SDK, format code, Rust and WASM | MIT. Keep third-party notices and verify dependency terms in both source and compiled bundles. |
| [DECA](https://github.com/yfeng95/DECA/blob/master/LICENSE) | Literature reference only. Exclude its implementation, translations, training artefacts, weights, demo files, generated meshes and training targets from development, tests and releases. An optional service or plugin would still require rights for the intended use. |
| [FLAME 2020 and standard 2023](https://flame.is.tue.mpg.de/modellicense.html) | Exclude. The [DECA setup script](https://github.com/yfeng95/DECA/blob/master/fetch_data.sh) fetches 2020. Avoid all implicit downloads and model substitutions. |
| [FLAME 2023 Open](https://flame.is.tue.mpg.de/) | First candidate for a parametric head. Pin the exact Open release and digest. The project identifies `flame2023_Open.pkl` separately. It supplies a head model. Photo fitting still needs an independent implementation. |
| Landmarks, teeth, eyes, hair, textures, voices, evaluation sets and motion estimators | Review code, data and weights individually. A permissive repository licence alone is insufficient evidence about model files. |
| User exports | Attach applicable asset notices and modification history to the package. Keep permissions for a person's likeness private. Never label all exported heads MIT by default. |

The [Open model terms](https://flame.is.tue.mpg.de/modellicense.html) refer to [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and also state content restrictions and a publication citation condition. Preserve attribution, licence link, source, applicable notices and indication of changes. Resolve the additional wording and the rights for fitted meshes, morph targets, converted assets, sublicensing and downstream commercial use with qualified review before relying on them for distribution. Track whether the chosen release permits local evaluation, bundling and export separately. Never silently apply these model terms to independent MIT code.

### Asset admission procedure

1. Create a versioned descriptor with asset ID, exact version, origin URL, creator, SHA-256, retrieval date, licence text or snapshot reference, requested uses, attribution, modification record and review decision. Include upstream dependencies and rights evidence for derived assets.
2. Record separate decisions for evaluation, internal development, redistribution, commercial use, modification, inclusion in avatars and model training. Each is `approved`, `denied` or `unknown`. Fail the affected action on unknown or denied rights. No training on user material is planned.
3. Accept only the reviewed digest. Convert any necessary trusted research format in a separate offline build process with fixed inputs and no secrets. Ship bounded, typed numeric arrays and metadata. No runtime deserialization of arbitrary Python pickles or downloaded executables.
4. Include applicable notices in the installer, web credits, package manifest and human-readable export review. Keep linked legal text available offline where required. For licences requiring verbatim text embed it in the manifest notice field.
5. Test a release from an empty cache. It must run with a cleared demo rig even if every optional model is unavailable. A missing permission blocks the affected asset or feature. Publish independent modules separately when their own checks pass.

**Fallback.** Use an original or commissioned rig with documented redistribution and avatar-export rights. If no reconstruction provider clears the review, ship a clearly described rig preview and calibration milestone. Keep the photo-to-avatar milestone open.

## Portable avatar format

### Container v1.0

A `.avatar` file is a self-contained, unencrypted ZIP with exactly three case-sensitive root entries. Use the store method for v1. Textures are already compressed. This keeps validation and memory limits predictable. The extension is a convenience. Inspect the bytes on import. The project format is separate.

| Entry | Purpose | Initial maximum |
| --- | --- | --- |
| `manifest.json` | Format compatibility, component digests, controls and attribution | 256 KiB |
| `controls.json` | Ordered bindings, bounds, speech poses and expression presets | 256 KiB |
| `model.glb` | Embedded geometry, morph deltas, materials and textures | 32 MiB |

Limit the entire archive to 33 MiB. Write in the order above with fixed ZIP timestamps, stable key ordering, UTF-8 JSON, no comments, extras, platform metadata or hidden files. Hash exact uncompressed entry bytes with SHA-256. The manifest contains hashes of the other two entries only. Repeated exports of the same frozen revision with identical settings and tool versions must be byte-identical. Treat hashes as consistency checks. They do not authenticate the author.

### Manifest

The following example describes a fictitious original demo rig. The all-zero digests indicate example values. Replace them with computed hashes in real fixtures.

```json
{
  "format": "assemblavatar",
  "version": "1.0",
  "name": "Demo head",
  "requiredControls": [
    "jawOpen", "lipClose", "lipRound", "lipSpread",
    "smile", "blinkL", "blinkR"
  ],
  "sha256": {
    "model.glb": "0000000000000000000000000000000000000000000000000000000000000000",
    "controls.json": "0000000000000000000000000000000000000000000000000000000000000000"
  },
  "assets": [
    {
      "id": "demo-head-v1",
      "credit": "Example artist",
      "license": "CC-BY-4.0",
      "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
      "source": "https://example.org/demo-head",
      "changes": "Fitted the jaw and added expression targets",
      "notice": "Illustrative attribution for this example only."
    }
  ]
}
```

- Define JSON Schema 2020-12 contracts in `packages/avatar-format/schemas/1.0/`. Generate TypeScript types from them. Use a second pass for cross-file rules. Reject duplicate JSON keys, non-finite numbers, invalid UTF-8, nesting deeper than 16 levels and unknown fields. Validate version before choosing a schema.
- The displayed alias is 1–64 Unicode characters without control characters. Make the default a neutral alias. No project paths, source hashes, EXIF, consent records, biometric scores, provider credentials or personal contact fields. Present all public credits before export.
- `requiredControls` is a unique array, includes the seven baseline identifiers and may require additional registered controls. Both digest strings are exactly 64 lowercase hex characters. `assets` contains 1–64 unique records. Every record has the fields above. Use a stable original-asset ID as `source` if there is no public source. A custom licence uses a descriptive identifier and applicable notice. Permit an empty `licenseUrl` for original private material. Render all fields as text. Never retrieve a URL during load.
- Accept only tested format versions. Unsupported major or minor versions fail with `UNSUPPORTED_VERSION` and report the versions supported. Extend the compatibility table only with read fixtures. Newer Studio can migrate a copy and retain the original. Never guess a control mapping.

### Control map

The order of `channels` also defines the order of every vector in `speech` and `presets`. This complete minimal binding uses a single mesh. Production bindings can drive several meshes per channel.

```json
{
  "channels": [
    {"id":"jawOpen",   "max":1, "targets":[[0,0,1]]},
    {"id":"lipClose",  "max":1, "targets":[[0,1,1]]},
    {"id":"lipRound",  "max":1, "targets":[[0,2,1]]},
    {"id":"lipSpread", "max":1, "targets":[[0,3,1]]},
    {"id":"smile",     "max":1, "targets":[[0,4,1]]},
    {"id":"blinkL",    "max":1, "targets":[[0,5,1]]},
    {"id":"blinkR",    "max":1, "targets":[[0,6,1]]}
  ],
  "speech": {
    "rest": [0,0,0,0,0,0,0],
    "closed": [0,1,0,0,0,0,0],
    "open": [0.65,0,0,0,0,0,0],
    "round": [0.38,0,0.86,0,0,0,0],
    "wide": [0.2,0,0,0.7,0,0,0]
  },
  "presets": {
    "Neutral": [0,0,0,0,0,0,0],
    "Smile": [0.18,0,0.02,0,0.83,0,0],
    "Vowel O": [0.38,0,0.86,0,0.01,0,0],
    "Listening": [0,0,0,0,0.04,0,0]
  }
}
```

The Vowel O preset includes the blueprint’s 1% smile. The speech-only `round` vector leaves smile under the expression layer’s control.

Each tuple is `[meshIndex, morphTargetIndex, gain]` with zero-based integer indices into the original GLB and positive finite gain ≤ 2. Require at least one valid target per channel, no duplicate tuple for the same channel and no unbound required channel. Bind by index before Three.js renaming. Apply the same target index to every primitive of the mesh. Morph names are for diagnostics. Revalidate on any topology change.

Use 7–13 unique channels. Register optional `browRaise`, `cheekRaise`, `gazeLeft`, `gazeRight`, `gazeUp` and `gazeDown` in v1. Left and right refer to the subject. Reject unknown identifiers. Missing optional gaze controls disable eye motion. A restrained head turn still works through the root transform. `max` is in (0,1]. Zero is neutral. All vector entries are finite normalized weights in [0,1], bounded by that channel's maximum. Require all five speech vectors above, exactly zero `rest`, and a working closure pose. Speech may affect only `jawOpen`, `lipClose`, `lipRound` and `lipSpread`, regardless of vector order. Require the four named presets including a zero `Neutral`. Allow up to 32 named presets. Use the same validation for authored and imported data.

### GLB profile and safe loading

Implement a restricted profile of the [glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html). The Studio rig importer can normalize a wider set of trusted authoring inputs. The portable reader stays strict.

1. Preflight archive size, entry count and central and local headers before allocating scene resources. Reject absolute or nested names, duplicates, overlaps, links, trailing payloads, ZIP64, descriptors, encryption and compression. Verify sizes, bounds, CRC and hashes. Parse in memory or a worker. Never extract into the filesystem.
2. Require GLB 2.0 with one JSON chunk, one internal binary buffer, one connected default scene, finite transforms, metres, +Y up, face toward +Z. One instance per mesh. Bake rig transforms and neutral weights into a rest mesh. Accept triangle primitives, morph target position and normal deltas, embedded PNG or JPEG textures by buffer view and core metallic-roughness materials. Reject URIs including data URIs, custom extensions, embedded scripts, external resources, skins, animation clips and cameras in v1. Use facial morphs and root transforms.
3. Check every index, byte offset, stride, count, alignment and accessor span before decoding, including computed end offsets. Reject sparse accessors and malformed graphs. Bound totals to 64 nodes, 16 meshes, 32 primitives, 100,000 base vertices, 200,000 triangles, 32 morphs per mesh, 8 textures, 4,096 pixels per dimension and 16 million decoded pixels combined. Check decoded vertex, target, index and RGBA data against a combined 192 MiB budget before allocation. Include buffer and GPU overhead separately in profiling.
4. Require the same target count and order for all primitives of a mesh. Check correspondence with base vertices, finite attributes, normals, UVs where textured and zero initial morph weights. Strip unneeded extras on export. Allow only optional `mesh.extras.targetNames` consistent with target length. Rebuild used buffers and re-encode baked textures without metadata. Reject unsupported features with actionable errors.
5. Pass validated bytes to the [Three.js GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) with external resource resolution disabled. Allow only internally created, tracked blob URLs where the loader needs them. Dispose on cancellation. Swap the active avatar only after the new scene passes the first render. Retain the previous one on error.

**Export verification.** Build from an allowlist of rig attributes and newly baked texture atlases. Do not copy project directories or opaque input chunks. Compare the final entry set and metadata with the allowlist. Inspect textures visually and check for source markers, stray images, full input frames, unused data and embedded thumbnails. Reopen using the Chat reader before committing the file. A derived texture still depicts a person. Explain this to the user.


## Runtime and renderer

### SDK boundary

Expose one host-independent interface. The sketch below defines the minimum operations and units. Include opaque validated rig and view types in the implementation. Use a single render loop per active viewport.

```ts
type Epoch = number
type Speech = {
  epoch: Epoch
  sample: number
  pose: readonly [number, number, number, number, number]
}
type FrameInput = {
  epoch: Epoch
  audibleSample: number | null
  sceneTimeMs: number
  expression: Float32Array
  reducedMotion: boolean
}
type RigFrame = {
  weights: readonly Float32Array[]
  headRotation: readonly [number, number, number, number]
}
interface AvatarRuntime {
  begin(epoch: Epoch, sampleRateHz: number, seed: number): void
  enqueue(samples: readonly Speech[]): void
  sample(input: FrameInput): RigFrame
  interrupt(nextEpoch: Epoch): void
  dispose(): void
}
```

- A factory takes a validated package or an in-memory Studio rig that has passed the same binding checks. It returns an isolated runtime. A second instance cannot share mutable face or audio state.
- `begin` installs a monotonically increasing playback generation, called an epoch, and a sample rate. Sample indices count mono source frames from zero within that epoch. `enqueue` accepts ordered, bounded batches of probability vectors in `rest, closed, open, round, wide` order. All values are finite and nonnegative. Normalize positive sums. Invalid or missing data falls back to rest with a counter.
- `sample` interpolates the speech track at the audible sample. A null cursor suppresses speech. Scene time drives deterministic idle motion and is independent of audio gaps. Expression length matches the rig. The returned arrays are borrowed until the next sample. One array per GLB mesh follows target order. Rotation is a unit quaternion in `x,y,z,w` order relative to rest.
- `interrupt` invalidates the prior epoch, clears speech history and smoothing, and leaves gaze, blinks and the selected expression under UI control. Discard delayed audio work, captions, poses and rendering notifications from older epochs. Ignore duplicate or backwards resets. Dispose releases owned queues and invalidates callbacks. Repeated disposal is safe.
- Use typed arrays and a bounded ring of time-stamped poses. Keep interpolation, smoothing and clamping out of React. React may present state changes and low-rate diagnostics. The worklet and renderer must never depend on component renders for timing.

### Evaluating a face

1. **Speech.** Form the weighted sum of the five calibrated vectors. Smooth in sample time using a fixed analysis hop, initially 20 ms attack and 45 ms release. Test a rapid closed-to-round transition. Anticipation belongs in the estimator. Do not advance the playback clock a second time.
2. **Expression.** Apply the authored expression and idle layers. At rest use the selected expression directly. During speech interpolate from expression mouth controls toward speech using detected activity. Keep cheeks, brows, smile and eye controls independently adjustable.
3. **Contact.** Let `c` be normalized closure strength. Suppress jaw opening and lip spreading by `1 − c`. Permit preparatory rounding only where contact is preserved. Limit the smile's lip separation using the calibrated closure test. Closure must dominate at a full bilabial sound even when smiling. If a rig breaks contact at that combination, correct its targets or reduce its calibrated limit before release.
4. **Motion.** Apply blinks, gaze and near-neutral head rotation with seeded timing. Start with infrequent blinks, small gaze shifts and a listening tilt under 4°. Suppress decorative motions in reduced-motion mode. Preserve intentional blinks and speech. Do not drive the face from the user's microphone.
5. **Bindings.** Clamp each channel to `[0,max]`, accumulate `weight × gain` for each bound target and clamp each target to `[0,1]`. Reset targets each frame. Reject non-finite output and render the last safe neutral pose. Pausing and replaying a clip with the same trace and seed must yield identical control samples.

### Shared viewport

Use one camera, lighting, colour management, environment and tone mapping preset version across both hosts. Fit the camera to the neutral head bounds with eye line and chin visible, preserve aspect ratio and allow Studio orbit, zoom and reset. Apply uniform root motion to all meshes. Distinguish the wireframe overlay from a pose. Give Chat a fixed framing option and a visible AI avatar label. Exclude all Studio guides from the export.

Set a pixel-ratio ceiling, initially 2. Reduce render resolution and optional material effects before compromising audio. Pause rendering when hidden. If audio processing is suspended, invalidate queued output and require an explicit resume or a new connection. On WebGL loss, mute output, stop capture, end the call safely and offer to rebuild the scene from validated local bytes. Release geometry, materials, textures, animation handles, workers, object URLs and audio nodes on replacement or teardown.

### When to use WASM

First benchmark a typed-array TypeScript implementation in both hosts. Profile estimator and mixer separately from GPU draw time and audio scheduling. If a CPU stage breaks its frame budget, prototype the isolated Rust function on the same recorded traces. Pass contiguous float buffers with a versioned layout in batches. Include module startup, copying, memory growth and calls across the boundary in the measurement.

Enable a WASM path only if it resolves a measured budget failure or saves at least 20% at p95 for the affected stage without worsening total frame time or adding audio dropouts. Require the same output within `1e-4` per control and preserve the TypeScript fallback. Do not run native IPC per animation frame.

## Audio and facial motion

### Single path to the speakers

Use the same processing graph for a decoded remote track, a Studio calibration clip and an offline test stream. A remote track must have exactly one audible output. Never attach an additional autoplaying media element that bypasses the controllable delay.

```text
remote PCM -> input tap -> bounded delay -> output gate -> audio destination
                 |                              |
                 +-> estimator worker           +-> output frame ledger
                          |                                |
                          +---- timed speech poses --------+-> frame sampler
local mic  -> echo-controlled capture -> local speech detector and WebRTC sender
```

Run the gate, sample counter and delay in an AudioWorklet. Copy analysis windows into a bounded pool of transferable buffers for a worker. Preallocate worklet state, process the actual block length, avoid blocking, promises, logging and per-block heap allocations. Support variable [render quantum lengths](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process). A worker backlog drops obsolete analysis jobs before it can delay audio.

### Mapping sample position to a frame

1. At graph creation read the actual `AudioContext.sampleRate`. Downmix the assistant track for analysis. Track the original sample range across any resampling. Use integer sample counters and a carried fractional remainder. Convert milliseconds to frames once per interval. At 48 kHz, 80 ms is 3,840 frames.
2. Each block records `epoch, outputContextFrame, sourceFrame, frameCount` for frames actually submitted after the delay. Mark silence inserted for priming, mute or underrun as unmapped. Split a block at discontinuities. The bounded ledger spans the device latency and at least two seconds of recent output.
3. At render, use [getOutputTimestamp()](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/getOutputTimestamp) to estimate the output context frame at the intended display time. With times in milliseconds, use `round(rate × (contextTime + (displayMs − performanceTime) / 1000))`. Limit extrapolation to available mapped frames. Without a usable timestamp use a measured offset from `currentTime`, flag the fallback and validate it on that device. Never subtract the same output latency twice.
4. Map the output frame through the matching ledger range to the source sample. Interpolate between matching speech samples. For unmapped frames return rest. If analysis is late, decay to rest within 60 ms and count the gap. Never pause or rewind the voice to catch up with animation.
5. On suspension, rate or device change, interruption or restart, reset the delay, ledger, resampler phase and analysis queue under a fresh epoch. Mute or insert silence until the new mapping is primed. Never reuse samples across an epoch boundary.

Use a 500 ms maximum software buffer and an initial 80 ms delay. Compare 0, 40, 80, 100 and 120 ms against the same clips and devices. Select the smallest delay that passes the sync and turn-taking tests. At zero delay use a causal estimator. Bound future context by the configured delay minus measured worker time. If overloaded, lower estimator complexity. Never silently grow the delay.

### Speech estimator

The first measurable baseline operates on mono PCM at 16 kHz, 25 ms windows and 10 ms hops. Estimate the noise floor, energy and spectral features. Gate silence, estimate jaw openness from normalized energy and log confidence. This baseline checks timing. It cannot certify distinct mouth shapes.

The release estimator must distinguish silence, sealed lips, open vowels, rounded vowels and spread vowels. Compare a compact licensed local model with a feature-based classifier on the same consented, annotated clips. Resample probabilities onto source-frame indices. Blend transitions using available future context. Require stable closure on /m/, /b/ and /p/, rounded /o/ and /u/, open /a/ and spread /i/. Check varied voices, levels, background noise and fast speech. Captions are an accessibility feature and cannot supply phoneme timing.

Use the blueprint's “Mo” curve as a **synthetic mixer fixture**. At 0 ms the mouth is closed. At 80 ms rounding has started. At 160 ms the example reaches jaw 0.38 and rounding 0.86. At 320 ms both are zero. Import all nine points from `sections[id=runtime].series` for interpolation tests. Test the estimator separately with independently labelled speech. Do not score it against invented timings.


## Chat and voice sessions

### Browser experience

1. **Start.** Offer an approved demo or a local file picker and drop zone. Show loading progress, model credits, the chosen display alias and a neutral preview. Explain where voice is sent, that the face renders locally, and that this is AI-generated speech. A local preview needs no provider credential.
2. **Call.** A user gesture starts audio and requests the microphone. Show connection status, speaking or listening state, mute, captions and end call. Keep the face visible above controls at 360 CSS pixels width. Support keyboard navigation, visible focus, high contrast and reduced motion. Announce state changes without repeatedly reading partial transcripts.
3. **During speech.** Continue capturing user speech for interruption unless muted. Show separate speaker labels and a bounded live caption region. Preserve the active avatar through connection errors. Never switch faces mid-call without ending the old session.
4. **End.** Immediately silence output and stop forwarding microphone content. Close provider and local resources, remove session captions from memory and return to the local preview. Support starting a new call with the same avatar.

### Broker contract

The browser uses same-origin routes in production and a fixed development proxy to Bun. The routes below belong to Assemblavatar. Provider fields are translated by a versioned server adapter. Use [GPT-Live WebRTC setup](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live) and [session management](https://developers.openai.com/api/docs/guides/live-conversations) as the provider contract. Verify project access and current fields with a short, opt-in test before implementing the full call.

| Route | Request | Success | Constraints |
| --- | --- | --- | --- |
| `GET /api/v1/capabilities` | No body | `200` with `liveAvailable`, `lookaheadMs`, `defaultVoice` and `voicePreview` | Return the configured preset ID only if listed in the shared voice catalogue, otherwise null. Fall back to local preview and 80 ms offline if unreachable. |
| `POST /api/v1/live/voice-preview` | JSON `{"voice":"halo"}` | `200` with up to six seconds of mono PCM16LE at 24 kHz | Require a listed voice ID. Use the same origin and access checks as a call. Limit previews to five per minute per user, with shared IP and project limits. |
| `POST /api/v1/live/sessions` | JSON `{"offerSdp":"…"}` with optional `voice` preset ID | `201` with `{"sessionId":"…","answerSdp":"…"}` | Validate the optional voice against the shared catalogue. Authenticate and authorize caller, validate origin, cap body at 64 KiB, enforce session creation limits, return `Cache-Control: no-store`. |
| `GET /healthz` | No body | `200` with `{"ok":true}` | Process liveness only. No configuration or upstream details. |

Initial hosted deployments use a trusted same-origin authentication layer with a verified subject and CSRF protection. Reject missing identity on hosted session creation. Permit local development without an account on loopback with an exact origin check. Do not rely on CORS alone. Start with five session creation attempts per minute per subject and bounded per-IP and project quotas. Set provider budget limits. Cap broker requests at ten seconds. Never retry a billable creation automatically after an ambiguous failure.

**Errors** use `{"error":{"code":"LIVE_UNAVAILABLE","retryable":false,"requestId":"…"}}`. Use 400 for invalid SDP shape, 401/403 for authorization or origin, 413 for size, 429 with retry guidance for quotas, 503 for missing configuration, 502 for provider rejection and 504 for timeouts. Avoid raw upstream bodies, offers, answers, tokens and provider IDs in errors and logs.

### Voice samples

Show regional influence and presentation where [documented by OpenAI](https://developers.openai.com/api/docs/guides/live-conversations#voice-options). Leave unspecified presentations unlabelled. The user must choose **Preview voice** to request a sample. Display the cost notice in advance and disable sampling while a call or demo is active.

Use the configured model and selected preset over a [primary WebSocket](https://developers.openai.com/api/reference/resources/live/primary-websocket). Send a fixed greeting instruction and silent audio frames from the broker. Accept no user prompt, microphone stream or avatar data. Close on quiet after speech, cancellation, error, the sample length cap or a ten-second timeout. Keep successful samples only in tab memory for replay through the normal player. Return `Cache-Control: no-store`. Never retry automatically.

### Establishing and closing a call

1. Check browser capabilities, secure context and local rig. Resume the audio context from the start gesture. Request audio with echo cancellation and noise suppression where available. Do not request video. Local input detection must observe the same microphone that the user controls.
2. Create an `RTCPeerConnection`, attach the microphone track, register the remote track listener and create the `oai-events` data channel before the offer. Keep the microphone track disabled until connection consent and initialization complete. Set local SDP and wait for ICE gathering within a bounded timeout. Send the offer and any explicit voice selection to the broker. Changes in Chat during a call apply to the next call.
3. The server reads its own resolved key, model and default voice. Submit `POST /v1/live/sessions` with `transport.type = webrtc`, the offer SDP, the configured model, the validated voice or default, concise voice instructions, `store: false` and no tool access. Use client delegation with no actions. Do not let a caller provide endpoint, model, tools or instructions. Map `session.id` and `transport.sdp` into the broker response. Keep the session identifier opaque.
4. Set the answer as the remote description. Wait for `session.started` before sending commands. HTTP creation already started the session. Connect the incoming media track only to the controlled graph. Use the negotiated WebRTC format. On denial, timeout, unsupported device or startup failure, tear down partially allocated resources and offer retry or offline replay.
5. On End register the final listener, close local output, disable capture and send `session.close` when possible. Await `session.closed` for up to two seconds while discarding media. Then stop tracks, close the peer and context and dispose callbacks even on timeout. Mark final usage unknown on lost acknowledgement. On navigation or device loss run best-effort cleanup immediately. Never reconnect a microphone without a deliberate user action.

### Conversation controller

Keep connection lifecycle (`preview → connecting → connected → closing → preview`, with a recoverable error path) separate from the following presentation state. Ignore events for a stale connection. Mute and captions are independent toggles. “Thinking” describes a pause visible to the user. It makes no claim about model internals.

| Current state | Event | Action | Next state |
| --- | --- | --- | --- |
| Idle | Local speech onset | Mark the user segment, relax mouth | Listening |
| Listening | Local speech ends | Continue idle motion and wait for output | Thinking |
| Thinking | User resumes before audible output | Suppress any pending answer and invalidate its prebuffer | Listening |
| Idle or Thinking | Eligible assistant speech reaches the output cursor | Start speech-driven movement | Speaking |
| Speaking | User speech confirmed | Cut local output and invalidate old speech | Interrupted |
| Interrupted | Gate closed and old queue discarded | Attend to the user with lips at rest | Listening |
| Thinking after interruption | A new eligible segment reaches the output cursor | Start a fresh pose track with a slight smile | Replying |
| Replying | First 300 ms of new speech elapsed | Continue the same segment | Speaking |
| Speaking or Replying | Assistant falls silent and audible tail drains | Release to rest | Idle |
| Any connected state | End, fatal media error or lost connection | Invalidate all pending work and close | Preview or error |

Apply interruption to Replying and to queued speech before its first audible frame. A state label never opens or closes the audio gate by itself. Use a short silence hold for Idle, initially 300 ms, so word gaps do not flicker the UI. A prolonged wait offers end and retry without inventing spoken messages.

### Interruption protocol

Implement this as a testable local operation. [GPT-Live playback guidance](https://developers.openai.com/api/docs/guides/voice-server-controls?api=live) places playback control in the application. A continuous remote track does not provide a response ID for every decoded sample. Local generation numbers can reject queued work, but cannot prove the identity of new samples on that same track.

1. Detect near-end speech on the echo-controlled input. Initial tuning uses 10 ms frames and at least three voiced frames in a four-frame window. Check headset, speakers and double-talk separately. Include a keyboard-accessible interrupt action as a fallback. Muted input never triggers speech.
2. At the first confirmed onset, close the output gate in the worklet at the next block boundary with a short ramp of at most 5 ms. Increment the epoch and clear delayed PCM, pending phonemes, pose smoothing, stale caption fragments and the output ledger. Signal the runtime immediately and keep the mic live. Count audio already submitted to hardware in measured stop latency.
3. Tag each asynchronous callback with the connection and epoch captured **when scheduled**. Discard old results before they reach a queue. Request cancellation only if the active adapter supports it. An acknowledgement never reopens the gate. The fixture adapter must support explicit cancellation.
4. While interrupted, keep reading and discarding remote samples. Use local output speech detection to segment the stream. For the WebRTC experiment require a post-cut quiet interval of at least 200 ms, end of user speech and a subsequent clean onset. Keep a bounded lookback of eligible post-gap samples so the first consonant survives. A pause can occur inside an old answer. Treat this as a heuristic and test that failure directly.
5. **Release condition.** Never relabel a known old segment. If a distinct answer cannot be established, keep playback closed and offer a fresh session with a clear explanation that context may be lost. In the strict fallback, replace the peer before admitting new media and ask the user to repeat the interrupted question if necessary. A restarted call does not count as passing the seamless interruption test. If real calls resume stale answers, block that release and evaluate a transport with explicit turn identity and cancellation. Record the decision before switching providers or changing the privacy path.

**Captions.** Group `session.input_transcript.delta` and `session.output_transcript.delta` by speaker and approximate session intervals. Preserve fragments and spacing, deduplicate known event IDs and keep only a bounded window. Do not infer word-level alignment or playback completion from text. Suppress unplayed assistant text on interruption. When stale and new fragments cannot be separated, discard ambiguous text. The application cannot retract speech already heard or assume discarded audio was removed from the provider's context.

**Mute.** Stop transmitting live mic samples immediately and disable local detection. Use provider mute and unmute commands where available and handle acknowledgements separately. On unmute failure remain locally muted and explain the retry. Incoming speech continues while muted. End call always works offline.


## Desktop Studio

### Workbench and state

Use a project list and a persistent editor with a reference strip, large 3D viewport, pose selector, inspector, progress region and export summary. Support keyboard navigation, labelled percentage inputs, numeric entry, undo and redo, reset by control and comparison with the last saved revision. Keep user edits visible when a job fails.

| Step | User action and visible feedback | State that must exist to proceed |
| --- | --- | --- |
| Create | Name a private project and choose an approved demo, compatible pre-rigged GLB or photo workflow | A writable project and an explicit choice of starting material |
| Import | Confirm permitted use, select Front and optional Angle views, rotate, crop, mark evaluation-only views, review quality warnings | At least one accepted frontal real image for reconstruction, or a validated rig for calibration |
| Fit | Start, cancel or repeat a local fit. Orbit and inspect the reference overlay, profile, wireframe, coverage and uncertainty | A reviewed neutral mesh and locked vertex correspondence |
| Expressions | Compare a real or separately requested generated reference with its fitted pose and the neutral head | Explicit accept, adjust or reject for each candidate |
| Calibrate | Test Neutral, Smile, Vowel O, Listening, closure, blink and speech. Correct intersections and motion limits | All required channels bound, validated limits and contact checks, accepted preview |
| Export | Review alias, file size, material notices, source exclusion and intended reuse. Choose destination | Current checks pass for the exact revision and the package reopens correctly |

**State transitions.** Derive readiness from saved inputs and dependency hashes. Changing an accepted identity view invalidates the fit, expressions and export. Changing an expression invalidates dependent calibration checks. Changing the public alias invalidates only the export. Keep the prior valid revision for undo. A late job cannot overwrite newer edits. A pre-rigged workflow skips face inference while retaining the same validation, rights and calibration stages.

### Native storage and job contract

A private project is a directory under per-user application data or an explicitly chosen private location. Give each project an opaque random ID. Maintain a versioned `project.json`, immutable derived revisions, consent history, rights records and separate disposable caches. Keep opted-in references in a distinct directory. Never use a public alias as a path. Avoid modifying selected originals. Persist editor settings separately from provider configuration.

| Native operation | Input | Result and invariants |
| --- | --- | --- |
| `createProject` / `openProject` | User-selected directory handle, optional template ID | Validated summary, current revision, migration and recovery status. Back up before migrating. |
| `importViews` | Project ID, revision, picker tokens, role per image, retention and permission record | Sanitized local view IDs and a quality report. No ambient filesystem traversal. |
| `startFit` / `startExpressionFit` | Project, expected revision, provider descriptor and selected IDs | Job ID immediately. Process on a bounded worker. Use a single heavy job per project initially. |
| `cancelJob` | Project ID and active job ID | Idempotent cancellation. Clean temporary state. Keep last verified result. |
| `requestExpressionEdit` | Project revision, approved view IDs, pose and one-use consent token | A candidate marked synthetic. No automatic application. |
| `saveCalibration` | Expected revision and validated change set | New immutable revision and diagnostics. Reject stale edits with `REVISION_CONFLICT`. |
| `validateExport` / `saveExport` | Frozen revision, public alias and user-selected destination token for save | Validation report, then atomically saved package and digest. |
| `purgeSources` / `deleteProject` | Project ID and explicit deletion scope | Per-location deletion result, including errors and remaining external copies outside Studio's control. |

Native events carry `jobId, projectId, baseRevision, stage, progress, status` and a safe failure code. Emit progress no more than ten times per second. Each job yields exactly one terminal state of succeeded, cancelled or failed. Check cancellation between stages and solver iterations. Limit work by available memory. Terminate an unresponsive isolated worker after a grace period. Reject mismatched revisions, release temporary files and never present stale output as current.

Save into a sibling temporary file, validate, flush and atomically replace after checking destination and overwrite approval. Keep the last complete revision readable after a crash. On restart offer recovery of valid committed work and purge abandoned scratch files. A cancelled save or full disk must preserve the previous project and export.

### Calibration and export

- Show Front, Angle and Mesh alongside the same camera pose. Mark areas inferred from the template. Offer a 50% overlay and a side-by-side comparison. Track edits as typed changes in normalized units. Convert 38% to 0.38 at the UI boundary.
- Provide sliders for jaw, closure, smile, rounding, spread and each eyelid. Include linked and asymmetric blink tests. Use the same pose sampler for scrubbing a clip, looping, preview and live Chat. Test slow motion and neutral recovery. Offer a short cleared recording with “Mo”, smiles and pauses without a microphone or API key.
- Test full closure with smile, extreme rounding, jaw opening with teeth visible and blinks during gaze changes. Show a heat map for penetration or missing contact. Allow limiting gains and revising the fitted shape. If no permissible calibration resolves it, identify the offending pose and block that revision's export.
- Render a final preview from the newly serialized bytes. Require runtime-equivalent frames, a complete notice set and a zero-source audit. Display explicit warnings about likeness reuse. Provide a report suitable for local troubleshooting without private source paths.

## Reconstruction and expressions

### Provider contract and feasibility

Define a Rust trait behind the native job API. A provider reports its ID, version, supported views, asset digests, expected memory, hardware needs and deterministic mode. Its input is a set of sanitized views, landmark confidences, camera hints, approved local assets, settings and a cancellation token. It has no network access. Evaluation-only views stay in a separate evaluator.

A result contains one neutral indexed surface, UVs, per-view cameras, masks of supported regions, material atlases, labelled correspondence for eyes and mouth, expression deltas, fitting diagnostics and asset provenance. Convert this intermediate representation into the portable rig. Exclude shape coefficients, fitting bases, model weights, training data and source views from the package. A replacement provider must pass the same contract tests and export without changes in Chat.

Begin with three independent experiments.

| Experiment | Method | Proceed when |
| --- | --- | --- |
| R1. Model rights and representation | Review the exact FLAME 2023 Open assets, supporting landmark maps, any formats requiring conversion and independent substitute options | Every proposed use has a recorded outcome. At least one admissible head can be loaded and deformed offline. |
| R2. Neutral fit | Fit known synthetic projections and a cleared head, then real consented views. Compare single-view and multiple-view results on the same held-out profile | The provider converges on supported hardware, exposes uncertainty and meets V09. |
| R3. Animatable likeness | Transfer and manually adjust mouth, eyelids and cheeks on one locked surface. Preview a scripted call and ask the subject to evaluate resemblance | V08 and V10 pass. No unresolved contact or redistribution issue remains for that workflow. |

An optional local model runner may be isolated in a separate process if a library cannot run in Rust. Define a typed, length-bounded local interface, pinned dependencies, cleanup and cancellation first. Never require Python, fitting models or external inference services in Chat.


### Neutral fitting pipeline

1. **Prepare real views.** Start with a relatively frontal photo with relaxed lips. Optionally add left and right three-quarter or profile views. Decode JPEG and PNG locally with bounded dimensions, initially up to 24 megapixels and 20 MiB per file, eight accepted views per fit. Normalize orientation and colour. Strip metadata, assign roles and save crop-to-original transforms privately. Detect zero or multiple faces, blur, occlusion and extreme poses. Show a correction or reselection path. Never silently choose between people.
2. **Estimate correspondences.** Run an approved landmark detector locally or let the editor place and correct anchors. Store landmark confidence, visibility and semantic region. Initialize head pose, relative scale and translation per image from stable visible points. Use approximate focal length when the calibration is unknown. A single photograph cannot establish true metric depth. Show scale and unseen regions as estimates.
3. **Solve one identity.** Share identity parameters across all accepted neutral views. Optimize separate camera poses and small nuisance expressions. Start with a rigid fit, then alternate bounded identity and camera updates. The initial objective is the sum of robust confidence-weighted landmark reprojection error, visible silhouette mismatch, a shape prior and small expression and smoothness penalties. Normalize pixel distances by face size. Record scales, weights, residuals, iteration cap, convergence tolerance and seed with the result. Downweight occlusions and outliers. Flag divergent, singular or implausible fits for manual correction.
4. **Inspect depth.** Render the same estimate from every camera and as a side profile. Surface uncertainty for nose, ears, jaw and back of skull. Offer extra real views or a supported manual adjustment. Do not infer identity or geometry from generated reference images. Keep a reproducible single-view result for comparison.
5. **Bake materials.** Unwrap or reuse licensed UVs. Estimate colour consistently across views, exclude background, hair occlusions and strong highlights, and blend visible texels by confidence and angle. Fill unsupported areas with a documented neutral material. Provide eye, inner mouth and teeth surfaces with separate rights records. Avoid baking lighting or lip separation into the neutral skin. Inspect seams and mouth interiors in motion.
6. **Freeze topology.** Preserve neutral vertex order, triangle indices, material slots and UV seams for every expression. Fit identity once. Save a private topology digest and reject deltas computed against a different revision. Export only the fitted mesh and necessary motion deltas. Recompute normals, bounds and finite attribute checks after corrections.

For evaluation reserve a real view before any fitting. Give the evaluator only the completed mesh and withheld image. Estimate a rigid camera on a fixed anchor subset for comparison. Score separate landmarks and silhouettes without adjusting identity. Never let the held-out photo enter colour baking, model selection for that subject, fitting or expression creation.

### Expression acquisition and fitting

1. Prefer subject-provided real expression views. The initial set covers neutral, smile, lip seal, rounding, jaw opening, lip spread and blink. Listening combines expression and posture. Offer manual authoring for missing poses. Maintain a reference ID and source kind for every candidate.
2. For optional remote assistance, Studio displays the selected sanitized crops, destination, expression request, approximate operation count and disclosure that images will leave the device. Require separate affirmative permission for that exact request. Refusing must leave real references and manual editing usable.
3. The **native Rust host** obtains `OPENAI_API_KEY` and `OPENAI_IMAGE_MODEL` through the [configuration rules](#configuration). Call the [OpenAI Image Edits API](https://developers.openai.com/api/docs/guides/image-generation) directly with `POST /v1/images/edits`, a compatible model, selected image inputs and a bounded pose instruction. Request one raster candidate at a time. Never use a developer key packaged in Studio. Keep all credentials outside JavaScript. No image data passes through the Chat broker.
4. Verify response size and format. Treat each output as a suggestion. Label it generated and show it next to the original neutral reference. Require explicit acceptance before fitting. Reject changed identity, viewpoint, apparent age, geometry or unrelated visual edits. Give the user a retry with a fresh disclosure, a manual adjustment or discard. No automatic retry on a timeout or unknown billing outcome.
5. Estimate the candidate camera and expression while holding identity and topology fixed. Optimize constrained mouth, eye and brow regions. Penalize drift in stable landmarks and excessive spatial deformation. Prefer a sparse set of interpretable controls. Store a corrective delta where a calibrated pose needs it. Never transfer synthetic skin or photos into the identity texture.
6. Verify pose extremes, blends and transitions. Use labelled upper and lower lip pairs for closure, signed surface distance around the eye and teeth for penetration, and rendered inspection for visible gaps or interpenetration. Save calibration, author corrections and accepted deltas against the neutral revision. Rejection removes the candidate from active calculations.

## Privacy and operational controls

### Data lifecycle

Consent to use a likeness, consent to send selected photos for editing, permission to retain local references and permission to record a benchmark are separate decisions. Default all optional permissions to off. Record purpose, scope, timestamp, disclosure version and revocation privately. Never infer consent from owning a file. Show a clear AI identity label before calls. Block known unauthorized or deceptive likeness workflows and offer deletion.

| Data | Default handling | Retention and deletion |
| --- | --- | --- |
| Real photos and crops | Read locally after permission. Keep working copies transient. No analytics, cloud sync or background upload. | Purge transient data on close, cancellation of an unsaved import or recovery after a crash. Persist sanitized working copies only on explicit opt-in. Show an expiry choice and purge expired data at startup and while running. Leave user-owned originals untouched. |
| Generated references | Only the explicitly selected material goes to image editing. Rejected outputs are disposable. | Apply the same retention preference. Purge rejected candidates immediately. Cancelling an upload cannot guarantee deletion of data already received by the provider. |
| Project, fitted mesh and calibration | Private application storage with account-restricted access. Derived likenesses remain sensitive. | Keep saved revisions until deletion. Purge sources separately from project deletion. Mark unavailable references and allow reimport. Purge identity-bearing caches, thumbnails, temporary files and revision backups within the chosen deletion scope. |
| Export | User-chosen destination after explicit review. Include model credits and exclude private records. | An exported copy can travel independently. Explain that deletion from Studio cannot recall prior exports, remote copies or system backups. |
| Local Chat file | In-memory bytes, textures and validated scene only | Release on replacement or tab closure. No file or transcript in local storage, IndexedDB, service worker caches or network requests. |
| Calls | Audio to GPT-Live directly. No application recording by default. Keep rolling captions in memory only. | Clear on end. Disable optional session storage. Provider processing and retention require their own disclosure. Do not promise zero provider retention. |
| Test recordings | Separate opt-in with purpose, scope, location and deletion date. Prefer synthetic media. | Keep locally with a short expiry, initially seven days. Save aggregate performance statistics separately. Never commit identifiable captures. |

On revocation stop new processing, cancel affected jobs, disable affected exports and offer to purge project data. Explain the scope before deletion, distinguish sources from all derived data and report unsuccessful cleanup. Never claim secure erasure of backups or third-party storage. Before a hosted or public real-person deployment review actual data flows, applicable consent and likeness obligations, age scope, retention and current provider terms.

### Trust boundaries and error handling

- Constrain the desktop webview with [Tauri capabilities](https://v2.tauri.app/security/capabilities/). Allow only the editor's typed commands for the active project. Disable remote content in privileged windows, arbitrary shell access and unrestricted file reads. Validate canonical paths, project ownership and scoped picker tokens on the native side.
- Treat files, image responses, project metadata, captions, names, credit strings and provider payloads as untrusted data. Use text rendering, bounded parsers and an explicit content security policy. Ship local UI assets. Allow only the destinations needed for the active workflow. Do not resolve remote texture references.
- Emit structured diagnostics containing a random local operation ID, stage, duration, counters, configuration source labels and stable error codes. Exclude file contents, keys, raw configuration, paths, prompts, captions, audio, images, SDP, face measurements, session credentials and user names. No telemetry by default.
- Errors must give a recovery action. Examples include `ASSET_UNAVAILABLE` to select a cleared rig, `LOW_CONFIDENCE` to add or correct a view, `CONTACT_FAILED` to inspect a pose, `RIGHTS_UNRESOLVED` to identify the asset needing review and `CONFIG_INVALID` to identify the setting and restart. Keep the last usable avatar and project whenever possible.
- Keep the broker stateless for avatar and conversation content. Configure reverse proxies to avoid logging request or response bodies. Test cancellation, duplicate submissions, timeouts and rate limits. An offline user can always end a call locally.


## Verification and performance

### How to measure

Build a repeatable harness before tuning animation. Use seeded fake transport events, a known PCM stream, a virtual sample clock, an independent rendered frame capture and a second run with real devices. Include a licensed moving head with visible lips and separate test tones or markers. Keep fixtures independent of OpenAI access, personal images and candidate model downloads. Feed the exact same clip, pose timeline and initial camera through the web renderer and the installed Studio preview.

Use a 60 Hz reference display, 1280 × 720 render area at pixel ratio 1, a documented integrated GPU, and both headset and speaker paths. Record hardware, driver, runtime, browser, operating system, graph rate, output latency estimate, delay, asset digest, git revision and network conditions. Warm up for 15 seconds. Collect three complete five-minute trials per candidate configuration for final comparison. Show raw counts, median, p95 and worst observed times. For small samples show every failure. Record tuning results separately from the acceptance set.

For a live trial, obtain separate permission to capture a local loopback of presented audio and synchronized frames. Where the device cannot capture actual output reliably, use an external synchronized recording or mark the measurement unverified. Event logs alone cannot establish what was heard. Align audio and video using a known marker. Subtract measured capture offset once. Compare visible mouth landmarks with independent annotations, record signed errors and use absolute errors for the gate.

### Proposed initial budgets

These are engineering targets for the first supported matrix. They are subject to recorded revision after the first baseline. Privacy, package integrity and stale-response failures are not percentile budgets.

| Metric | Measurement | Initial threshold |
| --- | --- | --- |
| Display smoothness | Foreground animation frame interval during a five-minute call | p95 ≤ 22 ms on the reference display, p99 ≤ 50 ms |
| Audio processing | Processing time per worklet block divided by that block's duration | p99 below 50%, zero software overruns in clean replay |
| Lip timing | Absolute difference between labelled events and visible corresponding closure, release or vowel peak | Median ≤ 50 ms and p95 ≤ 100 ms on at least 60 annotated events. Report missing events as failures. |
| Local interruption | Confirmed local onset to end of old audible content and to release of the old speech pose | p95 ≤ 120 ms for each, difference between the two stops ≤ 50 ms |
| Perceived interruption | Actual annotated user onset to last audible sample of old answer | p95 ≤ 200 ms, zero stale resumptions |
| Turn delay | End of user speech to first audible new answer, and incremental delay over the no-lookahead run | Report provider and network variance separately. Added local p95 ≤ configured delay + 40 ms. |
| Package opening | Selection to first fully textured frame for a reference file ≤ 16 MiB | p95 ≤ 2 seconds across ten cold loads |
| Host parity | Maximum absolute difference per target at matching sample indices and seed | ≤ 0.0001, same control order, same neutral and no missing layers |
| Native responsiveness | Time to acknowledge cancellation, stop new work and return to the last valid revision | UI acknowledgement ≤ 100 ms, worker cancellation ≤ 2 seconds or isolate and report recovery |
| Resource lifecycle | Ten cycles of avatar load, call, end, replacement and teardown | No live mic tracks, leaked workers, extra contexts or unbounded growth of retained GPU resources |

Report time to first fit, peak RAM, CPU or GPU usage and correction time for one, three and five views on named hardware. Establish a practical fitting budget after R2. Never claim real-time reconstruction from the frame-rate measurement.

### Acceptance suite

| ID | Scenario and procedure | Pass condition |
| --- | --- | --- |
| V01 | Run the five-minute script below through fake media and then a real opt-in GPT-Live session. | The face remains animated, the participant can complete the call, timing budgets hold and the measurement report is complete. |
| V02 | Replay silence, whispered and loud passages, bilabial, open, rounded and spread sounds, “Mo”, fast changes, jitter, gaps and delayed analysis at 44.1 and 48 kHz. | Rest during silence, distinct sound classes, no drift, no catch-up replay. The nine injected example keyframes and interpolated positions match the fixture. |
| V03 | Trigger 100 deterministic interruptions at varied queue depths and at least ten interruptions per live trial. Deliver stale PCM, captions and worker results after reset. Include a long pause inside the cancelled answer, double-talk and a false positive test with speaker echo. | Both stop budgets pass. No stale speech, mouth pose or caption resumes. The actual new question receives its own answer. A forced reconnect is recorded as a seamless-call failure. |
| V04 | Deny microphone access, mute mid-sentence, unmute, revoke permission, disconnect, end during setup and repeat the call. | No transmission while muted, no leaked capture or duplicated audio, errors provide retry and the old session cannot mutate the new one. |
| V05 | Export twice from one frozen project. Copy only the output to a clean browser profile with the loaded app offline. | Identical export bytes, three expected entries, correct notices and hashes. The rig loads without source files, a model directory or the broker. |
| V06 | Exercise malformed containers, unsupported versions, duplicate keys, corrupt digests, absent targets, invalid accessors, hostile paths, remote URIs and oversized assets. | Rejection before rendering unsafe data. No external fetch or write, no persistent change to the previously active rig and specific error codes. |
| V07 | Compare Neutral, Smile, Vowel O, Listening, blink, gaze when supported and a timed speech trace in Studio and Chat. | Numeric parity passes. Review fixed-camera screenshots with platform tolerance for antialiasing. No material, orientation or framing regression. |
| V08 | Sweep mouth and eyelid limits individually and in combination with smile, gaze and speech. | No visible penetration or open lips at required closure. For calibrated meshes target a lip gap ≤ 1% of mouth width at the centre and adjacent labelled lip pairs. Flag conflicting rigs for correction. |
| V09 | Reconstruct the same consenting subjects once from one frontal view and once with additional real views, withholding the same independent angle from both runs. | Report per-subject normalized errors and coverage. Initial target for the multiple-view median is ≤ 5% of the held-out face-box diagonal on visible scoring landmarks and no regression against the single-view median. |
| V10 | Ask at least five consenting pilot subjects to judge a neutral turn, a smile and a speaking clip on a 1–5 resemblance scale without seeing the method label. | Initial pilot target is a median ≥ 4 for each condition. Log poor cases separately and require the individual subject's approval for their demonstration. A pilot cannot establish general population accuracy. |
| V11 | Decline editing, accept one selected view, revoke consent, reject a result and simulate timeout, moderation and offline mode. | Exactly the approved inputs leave the device once per confirmed request. No background retries or automatic acceptance. The neutral mesh and texture remain unchanged. |
| V12 | Inspect network and storage during import, offline preview, export, denied permissions, a call and a crash. Check keyboard navigation at 360 px and desktop widths with captions and reduced motion. | No unexpected destinations or content, accessible controls and clear teardown. No private inputs, metadata or cached photos in packages, browser storage or logs. |
| V13 | Test opt-in retention, expiry, purge, deletion, crash recovery, out-of-order jobs, cancellation and full disk. | Uncommitted edits cannot corrupt prior work. Managed copies are purged within the selected scope, externally owned originals survive and failed deletion is reported. |
| V14 | Build with a cleared asset set, then with absent notices, an unapproved digest, a restricted asset and an unknown export right. | Approved builds include notices and credits. Each negative case blocks the affected action. Independent offline playback still passes with a cleared fixture. |
| V15 | Disable WASM, remove a renderer feature, lose WebGL, suspend audio and compare the TypeScript fallback. | Deterministic reference results where supported. Unsupported paths show a clear reason and release resources without leaving a live microphone. |
| V16 | Run the configuration vectors below in both real launchers, direct processes and packaged Studio. | Exact per-key precedence, identical shared values, no secret exposure and a usable offline mode. |

### Five-minute script

| Time | Participant action | Evidence |
| --- | --- | --- |
| 0–60 s | Ask the avatar to walk through the design. Pause briefly, then add “Start with the desktop app.” | Listening and thinking respond to the continuation. Capture first-response latency. |
| 60–120 s | Interrupt “Open Studio and choose a front view…” with “Wait. Can I use just one photo?” | Audible and visual stops, answer to the new question, no continuation of the cancelled reply. Use exact phrases in replay and evaluate meaning in live mode. |
| 120–180 s | Request words containing closed lips, rounded vowels and wide smiles. Repeat on speakers. | Annotated speech events, natural transitions and absence of self-triggered interruption. |
| 180–240 s | Mute and unmute, toggle captions and interrupt early, mid-word and after a pause. | No outbound live samples while muted, correct speakers and stale captions discarded. |
| 240–300 s | Alternate short turns and long pauses. Interrupt repeatedly to reach the trial count. End during a response. | Stop measurements, no resumed speech, stable frame rate, clean teardown and exportable local summary. |

### Configuration conformance vectors

Use fake sentinel strings in temporary OS homes and working directories. Spawn subprocesses with a controlled environment and the same inputs for Rust and Bun. Clear inherited test credentials before each case. Test winning sources per field without logging sentinel values.

| OS | Working-directory `.env` | Local TOML | Expected |
| --- | --- | --- | --- |
| A | B | C | A from OS |
| absent | B | C | B from dotenv |
| absent | absent | C | C from file |
| absent | absent | absent | Live provider unavailable for a missing key, documented defaults for optional values |
| empty key | B | C | Disabled credential, no silent fallback |
| invalid port | valid port | valid port | `CONFIG_INVALID` on the selected OS value |

Also run the mixed example in [Configuration](#configuration), a missing home directory, platform path overrides, malformed TOML, duplicate keys, unreadable files, literal punctuation in secrets, a parent `.env`, a sibling `.env.local`, mode-specific dotenv files, a different launch directory and an opened project containing its own `.env`. Of the dotenv files, only the one in the startup working directory may participate. Run a production build with unique secret sentinels. Search distributed JavaScript, sourcemaps, installer resources, browser responses, logs, project files and exports. No sentinel or serialized configuration object may appear.


## Delivery plan

Build in small increments that can be demonstrated independently. Keep the approved rig and deterministic replay usable throughout. The three product demonstrations follow the blueprint in order. **Conversation** completes at M3, **portable avatar** at M5 and **photo-based likeness** at M7. M8 establishes which builds are ready to distribute. R1 can start alongside M0. Run R2 and R3 as early experiments once their prerequisites exist.

### M0 — Establish the project and decision records

**Depends on** this specification. **Exit** when a clean checkout runs offline, configuration works in both hosts and the sample material has documented rights.

- [ ] Create Bun and Cargo workspaces, build scripts, dependency boundaries, type checks, test harnesses, local templates and CI. Add the scoped MIT notice and asset register.
- [ ] Implement the shared settings registry, startup loaders and conformance tests V16. Exercise packaged launch conditions as soon as the shell exists.
- [ ] Prepare an original or cleared test rig, a reference PCM clip, annotated mouth events, a fake clock and a repeatable microphone/assistant trace. Verify permitted uses in V14.
- [ ] Record the initial hardware matrix, access to GPT-Live, native webview capabilities and broker origin policy. Begin R1. A lack of live access must be visible while offline work continues.

### M1 — Draw and control the first head

**Depends on** M0. **Exit** when a browser user can inspect and animate the cleared rig locally.

- [ ] Load a minimal in-memory rig through the shared renderer. Bind controls, display a neutral head and expose test sliders and the four presets. Make rendering independent of React update frequency.
- [ ] Implement the deterministic TypeScript mixer, speech pose inputs, seeded idle motion and switchable diagnostic overlays. Write component-level tests for limits, contacts and disposal.
- [ ] Establish browser performance and memory baselines. Capture the initial reference frames for V07 and V08. Prove a second load releases the first scene.

### M2 — Connect voice to animation

**Depends on** M1. **Exit** when an offline clip and a live reply follow the same playback clock.

- [ ] Implement the audio graph, output ledger, feature baseline, worker interface and fake transport. Verify that every audible path passes the gate.
- [ ] Implement the Bun broker, controlled WebRTC negotiation, mic permission, captions, mute and end. Exercise malformed requests with a fake upstream and run the live contract smoke test.
- [ ] Benchmark delay candidates, device rates and visible phoneme outcomes. Replace the energy-only baseline before claiming V02. Record the estimator licence and bundle cost.

### M3 — Demonstrate a conversation

**Depends on** M2. **Exit** on V01–V04 and the applicable timing and lifecycle budgets.

- [ ] Implement interruption, stale event rejection, recovery, double-talk handling and the connection and presentation state machines.
- [ ] Run deterministic edge cases first, then recorded live trials. Compare actual cut times with local event logs. Check continued understanding after an interruption.
- [ ] Decide whether the default transport meets the no-resumption requirement. If it fails, keep offline replay available and document a tested replacement plan. Record the chosen lookahead and any WASM findings.

### M4 — Freeze the shared SDK and package contract

**Depends on** the M1 bindings and M2 timing model. Prepare schemas during M2–M3. Freeze after M3 exposes the required control set.

- [ ] Publish internal typed SDK interfaces, format v1.0 schemas, GLB profile, error taxonomy and compatibility fixtures. Add a deterministic writer and bounded reader.
- [ ] Build a round-trip test using the cleared rig, a file with multiple meshes, and a negative fixture for each validation layer. Demonstrate local Chat import and viewing of asset credits.
- [ ] Pass the reader and writer portion of V05–V08 and V14. Profile format validation and loading before raising any limits.

### M5 — Demonstrate a portable avatar

**Depends on** M4 and native shell support. **Exit** on V05–V08, project recovery in V13 and the Studio portion of V16.

- [ ] Build the Tauri workbench, scoped native commands, project revision system, imported-rig workflow, controller calibration and offline speech preview.
- [ ] Implement final export checks, atomic save, notice presentation and deletion controls. Add a desktop harness that captures the actual webview output.
- [ ] Transfer just the exported file to a fresh browser session. Compare timed poses, materials, framing and notices. Repeat without model files or a provider key.

### M6 — Reconstruct one identity

**Depends on** M5, R1 clearance and a passing R2 experiment. **Exit** on V09, applicable V12–V14 and a reviewable neutral head in Studio.

- [ ] Implement consent, local import, role assignment, occlusion warnings, cancellable fitting and topology freeze. Separate the evaluator from the provider.
- [ ] Implement profile inspection, uncertainty overlays, texture baking, eyes and mouth surfaces. Persist reproducible fit reports and permit manual corrections.
- [ ] Compare one view with additional views under the same evaluation protocol. Decide whether to proceed, revise the solver or switch the provider.

### M7 — Preserve likeness through expression and speech

**Depends on** M6 and R3. **Exit** on V08–V11 and a fresh M5 round trip using a consented, fitted head.

- [ ] Fit real expressions and derive calibrated targets on the locked head. Add independent review, rejection and correction. Complete the entirely local path first.
- [ ] Integrate opt-in image editing when configured. Test selection boundaries, rejection, provider failures and consent revocation. Keep synthetic references out of geometry estimation for identity.
- [ ] Compare neutral and moving likeness with subjects. Run a five-minute call with an authorized reconstructed avatar. Recheck all package, attribution and privacy constraints.

### M8 — Qualify release builds

**Depends on** completed gates for advertised features. **Exit** on the release checklist below for each named target.

- [ ] Repeat tests on packaged desktop builds and deployed web assets under the actual production origin policy. Verify platform-specific directory handling, audio permissions and device loss.
- [ ] Implement only demonstrated performance optimizations. Verify TypeScript and any WASM paths against the same vectors. Document unsupported platforms and known limits.
- [ ] Produce the signed installers where applicable, web build, broker deployment guide, SDK package, format examples, migration policy, notices and test results. Practice rollback using the preceding compatible versions.

### Evidence and change control

Record each decision in `specs/decisions/` when it is made. Include the question, alternatives, experiment inputs, measurements, selected option, implications for rights and privacy, and rollback path. Prioritize the following decisions.

| Decision | Deadline | If unresolved |
| --- | --- | --- |
| Cleared rig, voice access and reference hardware | M0 | Use a synthetic rig and fake stream for development. Do not claim a live demonstration. |
| Voice isolation, output timing, estimator and buffer | M3 | Keep replay support. Block seamless-call release until measured. |
| Format compatibility and permitted profile | M4 | Use internal fixtures only. Avoid promising file compatibility. |
| FLAME 2023 Open use, supporting assets and export rights | Before each relevant R1 use and M6 distribution | Substitute a cleared provider or hold the photo feature. |
| Real-subject permission, local retention and remote processing | Before collecting real data | Continue with cleared artificial fixtures only. |
| Platforms, deployment authentication and actual performance budgets | M8 | Describe support only for verified targets and release approved components independently. |

## Release checklist

- [ ] A clean dependency install and reproducible build succeed for every claimed target. CI passes type, lint, native, unit, integration, format, browser and desktop checks. Live credentials remain isolated from routine CI.
- [ ] The feature matrix links AV-01 through AV-08 to dated V01–V16 reports. Record measured values and failed cases. Clearly label unverified features and exclude them from release claims.
- [ ] A five-minute call, a standalone avatar transfer and an approved moving likeness have each been demonstrated for the full product. A partial release names exactly which demonstrations passed.
- [ ] Privacy review covers data flows, disclosure, retention, withdrawal, deletion, costs and provider settings. Check the actual shipped files for unintended source material and secret sentinels.
- [ ] The MIT scope, dependency inventory, model versions, licence snapshots, modification notices, credits, sample rights and downstream export rights are complete for each artifact.
- [ ] Document setup with all three configuration sources, per-key precedence, OS paths, safe key rotation by process restart, optional model installation, offline operation, feature limitations and troubleshooting.
- [ ] Retain a known-good browser build, broker version and desktop installer. Test previously supported avatar fixtures and project migration on a copy. Roll back without overwriting user projects. Disable a failing provider independently of local preview and file loading.

