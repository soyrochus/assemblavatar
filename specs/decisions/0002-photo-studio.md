# Photo creation in Studio

**12 December 2026** · This decision updates the photo workflow, offline models and editing defaults in the [original implementation plan](../001-spec-first-implementation.md) and [initial preview](0001-preview.md). The [user guide](../../README.md#create-from-photos) describes the steps in the editor.

## Intended result

The starting point is a recognisable talking portrait. A person with a single photograph should be able to import it, see their own face, test speech and save a file for Chat. Keep the original appearance by default. Give deliberate appearance changes a separate prompt and require a decision on each result. Keep the sample head, manual landmark editor and existing model importer accessible.

## What contributes to the result

| Input | Effect |
| --- | --- |
| Real front photo | Required basis for facial geometry. Also supplies appearance until a different portrait is selected. |
| Real additional views | The detector estimates the angle. A view between 10° and 65° off centre contributes bounded depth adjustments in an eye-centred coordinate system. |
| Approved enhancement or custom portrait | A separate face detection provides texture coordinates. Closed lips in the approved portrait bring the lips of the real front view together at rest. A person can switch back to the original. |
| Generated side view | Visual comparison only. An invented profile cannot establish actual measurements. |
| Expression | A local blendshape estimate sets the corresponding expression preset. A later example of the same expression replaces that preset. |
| Evaluation | Excluded from automatic fitting and remote edits. Used only for evaluation in the manual workflow. |

## Local implementation

Studio runs the MediaPipe face landmarker and selfie segmenter in its own webview. A browser preview can also create portraits locally. The WebAssembly runtime, task and segmentation model are part of the Studio build. The [setup script](../../scripts/vision.ts) downloads missing files when preparing the source build and checks pinned SHA-256 digests. The same digests are checked before inference. The models stay out of version control and are absent from Chat and avatar exports. The [model register](../../models/vision.json) records the source URLs and notices.

Google publishes model cards for the [face detector](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20%28Short%20Range%29.pdf), [face mesh](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf), [blendshapes](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf) and [selfie segmentation](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Selfie%20Segmentation.pdf). The Studio distribution includes the associated Apache 2.0 terms and notices. No DECA or FLAME component is used.

The [portrait builder](../../apps/studio/vision/portrait.ts) uses 468 facial points, an additional surface around the head and shoulders, a segmented photographic texture, an inset mouth and seven movement controls. Rendering uses the photograph's baked light and a narrow field of view. A masked material preserves the outline. Keep the matching Chat build with the exported file, since the first preview reader rejected masked materials.

The [mouth lining](../../packages/renderer/mouth.ts) follows both inner lip contours in every movement target. The upper teeth stay fixed behind the moving lips. Their shape and shading are estimates based on mouth width and curvature. Studio and Chat also fit this lining in memory when opening the original fixed-mouth portrait format. Existing files are unchanged. Rebuilding from photos embeds the new geometry in the export.

## Optional OpenAI preparation

The native application resolves each setting from OS environment, startup working directory `.env`, then user `config.toml`, followed by built-in defaults. The default image model is `gpt-image-2.5-sunburst`. An explicitly empty key or model disables image editing. The editor receives the model name and availability. The key stays in the native process.

Studio requests one image per confirmation. The [native adapter](../../apps/studio/src-tauri/src/portraits.rs) sends one to four decoded and re-encoded PNGs with the requested edit to [OpenAI Images edits](https://developers.openai.com/api/reference/resources/images/methods/edit). The user selects additional references individually. A custom edit requires a nonempty prompt, and the other tools reject any custom text. The application does not retry automatically. Discarding an image after submission cannot undo a transfer or charge. Review the [image generation guide](https://developers.openai.com/api/docs/guides/image-generation) when changing models.

## Verification and limits

The [browser test](../../tests/browser/portrait.ts) uses a fictional subject from the supplied blueprint. It checks creation, export, offline Chat import and a simulated native image-edit review flow. The [Linux webview test](../../apps/studio/smoke.ts) exercises local detection, encoding, decoding and texture loading. Neither test sends a portrait to a provider. The scripted Chat demo uses the supplied voice. A live conversation and a paid request through the installed app require separate testing.

A subject must judge resemblance at rest and in speech. Lip contact measurements check three point pairs during a closed sound with a smile. They cannot establish perceptual quality. The avatar works best near the front. Behind the head, under occlusions and at large angles there is insufficient visual information. Teeth, eyelids, glasses, hair, lighting and shoulder motion remain approximate. Keep edits optional and retain the original sources privately.

Portable files contain a recoverable, identifiable image of the subject on the model. Segmentation can leave background details in that material. The original source files, filenames, custom prompt and API key are excluded. Export permission is independent of permission to process reference photos.
