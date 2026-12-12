import { useState, useRef, useEffect } from "react"
import { invoke } from "@tauri-apps/api/core"
import {
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  FileUp,
  ImagePlus,
  LockKeyhole,
  Plus,
  RotateCw,
  ScanFace,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react"
import { Modal, saveBytes } from "@av/ui"
import { encode, decode, type Avatar } from "@av/avatar-format"
import { photo, native, pngBlob, body, type RefPhoto } from "./photos"
import "./create.css"

const options = {
  Enhance: "Improve the portrait",
  Left: "Left three-quarter view",
  Right: "Right three-quarter view",
  Smile: "Natural smile",
  "Vowel O": "Rounded lips · O",
  Listening: "Listening",
  Blink: "Eyes closed",
}
const failed: Record<string, string> = {
  ACCESS: "OpenAI could not authorize this edit. Check the key and image model access.",
  REJECTED: "OpenAI declined the request. Check the selected image, instructions and model.",
  REQUEST: "Could not reach OpenAI. Check your connection. No automatic retry was made.",
  TIMEOUT: "The request timed out. An edit may have been billed. Check usage before retrying.",
  QUOTA: "The OpenAI rate limit or usage budget was reached.",
  SIZE: "Use fewer or smaller images.",
  PROVIDER: "OpenAI did not return a usable portrait.",
  EDIT_DISABLED: "Check OPENAI_API_KEY and OPENAI_IMAGE_MODEL, then restart Studio.",
  PNG_EXTENSION: "Choose a filename ending in .png.",
  STORAGE: "Could not save your photo. Check the destination and available disk space.",
}
function label(p: RefPhoto) {
  if (p.role === "Portrait") return p.origin === "Custom" ? "Custom look" : "Enhanced"
  if (p.synthetic && p.role === "Angle") return p.origin + " view"
  return p.pose ?? p.role
}
function PhotoArt() {
  return (
    <svg className="photo-art" width="172" height="140" viewBox="0 0 172 140" aria-hidden="true">
      <g fill="#e1dcff" stroke="#b1a3f6" strokeWidth="1.4">
        <rect x="18" y="24" rx="14" width="85" height="105" transform="rotate(-13 60 77)" />
        <rect x="74" y="23" rx="14" width="83" height="105" transform="rotate(13 114 74)" />
      </g>
      <rect
        x="38"
        y="9"
        width="96"
        height="118"
        rx="16"
        stroke="#947fe9"
        strokeWidth="1.7"
        fill="white"
      />
      <path d="M48 113Q49 102 75 96L77 84H95L97 96Q123 102 124 113Z" fill="#dbd4ff" />
      <path d="M61 61C53 24 74 21 86 23C99 13 121 32 111 60L107 75H65Z" fill="#8371df" />
      <path
        d="M64 52Q79 47 86 35Q95 48 109 52L107 72Q103 84 86 90Q70 84 65 72Z"
        fill="#f2edff"
        stroke="#7561d9"
        strokeWidth="1.5"
      />
      <g fill="none" stroke="#7b67de" strokeWidth="1.7" strokeLinecap="round">
        <path d="M72 58Q76 55 80 58M92 58Q96 55 100 58M86 60L84 68L88 68M79 75Q86 80 93 75" />
        <path d="M58 48V40H66M106 40H114V48M58 79V87H66M114 79V87H106" />
      </g>
      <path d="M142 12L145 23L156 26L145 29L142 40L139 29L128 26L139 23Z" fill="#6249d9" />
    </svg>
  )
}
type Props = {
  refs: RefPhoto[]
  change: (next: RefPhoto[]) => void
  consent: string | null
  agree: () => void
  accept: (avatar: Avatar) => void
  advanced: () => void
  openAvatar: () => void
  caps: { editing: boolean; imageModel: string; valid: boolean }
}
export function Create({ refs, change, consent, agree, accept, advanced, openAvatar, caps }: Props) {
  const [selected, select] = useState(0),
    [drag, dragging] = useState(false),
    [busy, wait] = useState(""),
    [error, fail] = useState("")
  const [pending, hold] = useState<File[]>([]),
    [custom, choose] = useState(false),
    [prompt, write] = useState(""),
    [kind, pick] = useState("Enhance")
  const [additional, include] = useState<RefPhoto[]>([]),
    [candidate, review] = useState<RefPhoto>(),
    [confirmed, confirm] = useState(false)
  const [clear, ask] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    job = useRef(0)
  const current = refs[selected] ?? refs[0],
    front = refs.find((p) => p.role === "Front" && !p.synthetic),
    look = refs.find((p) => p.role === "Portrait" && p.chosen) ?? front
  const purpose = custom ? "Custom" : kind
  const sources = look
    ? [
        look,
        ...additional.filter(
          (p) => refs.includes(p) && p !== look && !p.synthetic && ["Front", "Angle"].includes(p.role),
        ),
      ]
    : []
  const extras = refs.filter((p) => p !== look && !p.synthetic && ["Front", "Angle"].includes(p.role))
  useEffect(
    () => () => {
      job.current++
    },
    [],
  )
  useEffect(() => {
    confirm(false)
  }, [purpose, prompt, additional, refs])
  function cancel() {
    job.current++
    wait("")
  }
  async function run(name: string, fn: (active: () => boolean) => Promise<void>) {
    const id = ++job.current,
      active = () => id === job.current
    wait(name)
    fail("")
    try {
      await fn(active)
    } catch (e) {
      if (active() && e !== "CANCELLED")
        fail(
          typeof e === "string"
            ? (failed[e] ?? "The image could not be processed.")
            : e instanceof Error
              ? e.message
              : "Try a different photo.",
        )
    } finally {
      if (active()) wait("")
    }
  }
  function importPhotos(files: File[]) {
    if (!files.length || busy || candidate) return
    if (files.length + refs.length > 12 || files.length + refs.filter((p) => !p.synthetic).length > 8) {
      fail("Choose up to eight originals and twelve photos in total.")
      return
    }
    if (!consent || !refs.length) {
      hold(files)
      return
    }
    void prepare(files)
  }
  function prepare(files: File[]) {
    hold([])
    return run("Preparing photos", async (active) => {
      const added: RefPhoto[] = []
      for (const file of files) {
        if (!active()) return
        const p = await photo(file, !front && !added.length ? "Front" : "Angle")
        added.push(p)
      }
      if (active()) {
        change([...refs, ...added])
        select(refs.length)
      }
    })
  }
  function update(p: RefPhoto) {
    change(refs.map((v) => (v === current ? p : v)))
  }
  function edit() {
    if (
      !caps.editing ||
      !confirmed ||
      !sources.length ||
      refs.length >= 12 ||
      (custom && !prompt.trim())
    )
      return
    confirm(false)
    void run("Preparing one image with OpenAI", async (active) => {
      const result = await invoke<string>("prepare_portrait", {
        images: sources.map(body),
        kind: purpose,
        changes: custom ? prompt.trim() : "",
      })
      if (!active()) return
      const role =
        custom || kind === "Enhance"
          ? "Portrait"
          : ["Left", "Right"].includes(kind)
            ? "Angle"
            : "Expression"
      const p = await photo(pngBlob(result), role, false, 1, true)
      if (active())
        review({
          ...p,
          origin: purpose,
          pose: role === "Expression" ? purpose : undefined,
          yaw: purpose === "Left" ? -35 : purpose === "Right" ? 35 : 0,
        })
    })
  }
  function approve() {
    if (!candidate) return
    const portrait = candidate.role === "Portrait"
    const updated = refs.map((v) => (portrait && v.chosen ? { ...v, chosen: false } : v))
    change([...updated, { ...candidate, chosen: portrait }])
    select(refs.length)
    review(undefined)
    include([])
    choose(false)
    write("")
    pick("Enhance")
  }
  function build() {
    if (!front || !look || !consent || candidate) return
    void run("Building your 3D avatar locally", async (active) => {
      const { reconstruct } = await import("./vision/portrait")
      const avatar = await reconstruct(
        front,
        look,
        refs.filter((p) => p.role === "Angle"),
        refs.filter((p) => p.role === "Expression"),
        active,
      )
      const checked = await decode(await encode(avatar))
      if (active()) accept(checked)
    })
  }
  return (
    <main className="shell setup">
      <div className="setup-heading row">
        <div>
          <h1>Create your avatar</h1>
          <p>Start with one clear photo. Add more views for a closer likeness.</p>
        </div>
        <button className="btn" onClick={openAvatar}>
          <FileUp size={16} /> Open avatar
        </button>
      </div>
      {error && (
        <div className="alert" role="alert">
          {error}
          <button aria-label="Dismiss error" onClick={() => fail("")}>
            <X size={15} />
          </button>
        </div>
      )}
      <div className="create-grid" inert={!!busy}>
        <section
          className="source-card"
          onDragOver={(e) => {
            e.preventDefault()
            dragging(true)
          }}
          onDragLeave={() => dragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            dragging(false)
            importPhotos(Array.from(e.dataTransfer.files))
          }}
        >
          <div className="row">
            <h2>
              <ImagePlus size={20} />
              Photos
            </h2>
            {refs.length > 0 ? (
              <button className="link" onClick={() => ask(true)}>
                Clear photos
              </button>
            ) : (
              <span className="step-count">JPEG or PNG</span>
            )}
          </div>
          <input
            aria-label="Import photos"
            type="file"
            accept="image/png,image/jpeg"
            hidden
            multiple
            ref={input}
            onChange={(e) => {
              importPhotos(Array.from(e.target.files ?? []))
              e.target.value = ""
            }}
          />
          {!current ? (
            <div className={"drop" + (drag ? " over" : "")}>
              <PhotoArt />
              <h2>Drop your photos here</h2>
              <p>Face the camera with your eyes open and lips relaxed. Include just one person.</p>
              <button className="btn primary" onClick={() => input.current?.click()}>
                <Upload size={17} />
                Choose photos
              </button>
              <small>Up to 8 photos · 20 MB each</small>
            </div>
          ) : (
            <>
              <div className={"photo-frame" + (drag ? " over" : "")}>
                <img src={current.src} alt={label(current) + " portrait"} />
                <span className="photo-tag">
                  {current.synthetic ? "AI · " : ""}
                  {label(current)}
                  {current === look ? " · Appearance" : ""}
                </span>
                <div className="photo-tools">
                  <button
                    title="Rotate photo"
                    onClick={() =>
                      run("Rotating", async (active) => {
                        const p = await photo(
                          pngBlob(body(current)),
                          current.role,
                          true,
                          1,
                          current.synthetic,
                        )
                        if (active()) update({ ...current, ...p, yaw: current.yaw })
                      })
                    }
                  >
                    <RotateCw size={17} />
                  </button>
                  {current.synthetic && (
                    <button
                      title="Save generated photo"
                      onClick={() =>
                        run("Saving photo", async () => {
                          if (native) await invoke("save_portrait", { image: body(current) })
                          else
                            saveBytes(
                              new Uint8Array(await pngBlob(body(current)).arrayBuffer()),
                              "portrait.png",
                            )
                        })
                      }
                    >
                      <Download size={17} />
                    </button>
                  )}
                  <button
                    title="Remove photo"
                    onClick={() => {
                      change(refs.filter((v) => v !== current))
                      select(0)
                      include([])
                    }}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </div>
              <div className="thumbs">
                {refs.map((p, i) => (
                  <button key={i} aria-pressed={p === current} onClick={() => select(i)}>
                    <img alt="" src={p.src} />
                    {p.synthetic ? "AI · " : ""}
                    {label(p)}
                  </button>
                ))}
                <button
                  className="btn"
                  disabled={refs.length >= 12}
                  onClick={() => input.current?.click()}
                >
                  <Plus size={15} />
                  Add photos
                </button>
              </div>
              <div className="photo-meta row">
                {!current.synthetic ? (
                  <select
                    aria-label="Photo role"
                    value={current.role}
                    onChange={(e) => {
                      const role = e.target.value
                      change(
                        refs.map((v) =>
                          v === current
                            ? {
                                ...v,
                                role,
                                yaw: role === "Angle" ? 35 : 0,
                                pose: role === "Expression" ? "Smile" : undefined,
                              }
                            : role === "Front" && v === front
                              ? { ...v, role: "Angle", yaw: 35 }
                              : v,
                        ),
                      )
                    }}
                  >
                    <option value="Front">Front photo</option>
                    <option value="Angle">Side view</option>
                    <option value="Expression">Expression</option>
                    <option value="Evaluation">Evaluation only</option>
                  </select>
                ) : (
                  <span>Generated · {label(current)}</span>
                )}
                {current.role === "Expression" && !current.synthetic && (
                  <select
                    aria-label="Expression"
                    value={current.pose}
                    onChange={(e) => update({ ...current, pose: e.target.value })}
                  >
                    {["Smile", "Vowel O", "Listening", "Blink"].map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                )}
                {(current.role === "Front" || current.role === "Portrait") && current !== look && (
                  <button
                    className="link"
                    onClick={() => {
                      change(refs.map((v) => ({ ...v, chosen: v === current && v.role === "Portrait" })))
                      include([])
                    }}
                  >
                    Use for appearance
                  </button>
                )}
                {current === look && (
                  <span className="chosen">
                    <Check size={16} />
                    Using for appearance
                  </span>
                )}
              </div>
              {!front && <p>Set an original photo as the front view to continue.</p>}
              {current.synthetic && current.role === "Angle" && (
                <p>Estimated side view for comparison only. Only real angles can refine facial depth.</p>
              )}
            </>
          )}
          <div className="local-note">
            <LockKeyhole size={15} />
            Photos stay on this device unless you approve an OpenAI edit.
          </div>
        </section>
        <section className="create-controls">
          <h2>
            <Sparkles size={20} />
            Appearance
          </h2>
          <div className="seg">
            <button aria-pressed={!custom} onClick={() => choose(false)}>
              Keep likeness
            </button>
            <button aria-pressed={custom} onClick={() => choose(true)}>
              Make changes
            </button>
          </div>
          {custom ? (
            <label className="prompt-label">
              What would you like to change?
              <textarea
                maxLength={800}
                value={prompt}
                onChange={(e) => write(e.target.value)}
                placeholder="Give me short silver hair and round glasses. Keep my freckles and eye colour."
              />
            </label>
          ) : (
            <p>
              The original photo guides the face. Keep its proportions, age and distinctive features.
            </p>
          )}
          <div className="ai-section">
            <div className="row">
              <h3>OpenAI photo tools</h3>
              <span className="step-count">Optional</span>
            </div>
            {!custom && (
              <>
                <select
                  aria-label="OpenAI photo tool"
                  value={kind}
                  onChange={(e) => pick(e.target.value)}
                >
                  {Object.entries(options).map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
                <p>
                  {kind === "Enhance"
                    ? "Balance light, colour and background while preserving facial details."
                    : kind === "Left" || kind === "Right"
                      ? "Generate a possible side view to inspect alongside the original."
                      : "Create a reference for the avatar’s expression controls."}
                </p>
              </>
            )}
            {caps.editing ? (
              <>
                {look && (
                  <>
                    <div className="send-list">
                      <span>Selected for this edit</span>
                      <div>
                        <img src={look.src} alt="Primary reference" />
                        {label(look)} · primary
                      </div>
                      {extras.map((p, i) => (
                        <label key={i}>
                          <input
                            type="checkbox"
                            checked={additional.includes(p)}
                            disabled={!additional.includes(p) && sources.length >= 4}
                            onChange={(e) =>
                              include(
                                e.target.checked
                                  ? [...additional, p]
                                  : additional.filter((v) => v !== p),
                              )
                            }
                          />
                          <img src={p.src} alt="" />
                          {label(p)} {i + 1}
                        </label>
                      ))}
                    </div>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => confirm(e.target.checked)}
                      />
                      I have permission to send {sources.length} selected{" "}
                      {sources.length === 1 ? "photo" : "photos"} and the instructions to OpenAI once.
                      Charges apply.
                    </label>
                  </>
                )}
                <button
                  className="btn"
                  disabled={!front || !confirmed || refs.length >= 12 || (custom && !prompt.trim())}
                  onClick={edit}
                >
                  <Sparkles size={16} />
                  Generate preview
                </button>
                <small>
                  {refs.length >= 12
                    ? "Remove a reference to make space for a new preview."
                    : caps.imageModel + " · Review before applying"}
                </small>
              </>
            ) : (
              <div className="setup-hint">
                {!native ? (
                  <>
                    For OpenAI edits, open desktop Studio with <code>./start-studio.sh</code>. Local 3D
                    creation works here.
                  </>
                ) : !caps.valid ? (
                  "Check the configuration file and restart Studio."
                ) : !caps.imageModel ? (
                  "Image editing is disabled. Set OPENAI_IMAGE_MODEL and restart Studio."
                ) : (
                  "Set OPENAI_API_KEY and restart Studio to use image editing."
                )}
              </div>
            )}
          </div>
          <div className="build-section">
            {custom && (
              <p>Generate and approve your changes first. Creating now uses the current appearance.</p>
            )}
            <button className="btn primary" disabled={!front || !consent} onClick={build}>
              <ScanFace size={18} />
              {custom ? "Create with current look" : "Create 3D avatar"}
              <ArrowRight size={17} />
            </button>
            <p>Preview the face, test speech and adjust expressions before export.</p>
            {native && refs.length > 0 && (
              <button className="link" onClick={advanced}>
                Advanced · manual fitting <ChevronDown size={14} />
              </button>
            )}
          </div>
        </section>
      </div>
      {pending.length > 0 && (
        <Modal title="Use these photos?" close={() => hold([])}>
          <p>
            Confirm you have permission to create and use this person’s likeness from {pending.length}{" "}
            selected {pending.length === 1 ? "photo" : "photos"}. Studio processes them locally and keeps
            them in memory by default.
          </p>
          <button
            className="btn primary"
            onClick={() => {
              agree()
              void prepare(pending)
            }}
          >
            I have permission · Import
          </button>
        </Modal>
      )}
      {candidate && look && (
        <Modal title="Review generated photo" close={() => review(undefined)}>
          <div className="comparison">
            {[look, candidate].map((p, i) => (
              <figure key={i}>
                <img src={p.src} alt={i ? "Generated result" : "Input appearance"} />
                <figcaption>{i ? "OpenAI preview" : "Current appearance"}</figcaption>
              </figure>
            ))}
          </div>
          <p>
            Check details against the original.{" "}
            {candidate.role === "Portrait"
              ? "Accepting uses this appearance on the original person’s facial geometry."
              : candidate.role === "Angle"
                ? "Generated angles are estimates for visual review."
                : "The expression will guide a movement preset."}
          </p>
          <div className="row">
            <button className="btn" onClick={() => review(undefined)}>
              Discard
            </button>
            <button className="btn primary" onClick={approve}>
              {candidate.role === "Portrait" ? "Use this appearance" : "Add reference"}
            </button>
          </div>
        </Modal>
      )}
      {busy && (
        <Modal title={busy} close={cancel}>
          <p role="status">
            {busy.includes("OpenAI")
              ? "Closing this window discards the result. A submitted request may still be billed."
              : "Your photos stay on this device."}
          </p>
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
        </Modal>
      )}
      {clear && (
        <Modal title="Clear these photos?" close={() => ask(false)}>
          <p>
            Remove all current reference photos and generated previews from memory. Saved projects,
            retained copies and the current 3D avatar are unchanged.
          </p>
          <button
            className="btn"
            onClick={() => {
              change([])
              include([])
              select(0)
              ask(false)
            }}
          >
            Clear photos
          </button>
        </Modal>
      )}
    </main>
  )
}
