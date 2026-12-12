import { useState, useRef } from "react"
import { invoke } from "@tauri-apps/api/core"
import { ImagePlus, Trash2, RotateCw, Plus, Minus, Sparkles } from "lucide-react"
import { pixels } from "@av/avatar-format"
import { Modal } from "@av/ui"
import type { Fit } from "./rig"
export const native = "__TAURI_INTERNALS__" in window
export function base64(bytes: Uint8Array) {
  let text = ""
  for (let i = 0; i < bytes.length; i += 16000)
    text += String.fromCharCode(...bytes.subarray(i, i + 16000))
  return btoa(text)
}
type Point = [number, number]
export type RefPhoto = {
  src: string
  w: number
  h: number
  role: string
  marks: Point[]
  yaw: number
  synthetic: boolean
}
type Result = Fit & { residuals: number[]; iterations: number }
const labels = [
  "Left pupil",
  "Right pupil",
  "Nose tip",
  "Left lip corner",
  "Right lip corner",
  "Chin",
  "Left cheek",
  "Right cheek",
  "Hairline",
]
const defaults = [
  [0.36, 0.41],
  [0.64, 0.41],
  [0.5, 0.51],
  [0.39, 0.61],
  [0.61, 0.61],
  [0.5, 0.82],
  [0.19, 0.47],
  [0.81, 0.47],
  [0.5, 0.11],
]
async function photo(
  source: Blob,
  role: string,
  rotate = false,
  scale = 1,
  synthetic = false,
): Promise<RefPhoto> {
  if (source.size > 20971520 || !["image/png", "image/jpeg"].includes(source.type))
    throw Error("Use a PNG or JPEG under 20 MiB.")
  const [width, height] = pixels(new Uint8Array(await source.arrayBuffer()), source.type)
  if (width * height > 24000000 || Math.min(width, height) < 100)
    throw Error("Choose a photo between 100 pixels per side and 24 megapixels.")
  const bmp = await createImageBitmap(source)
  try {
    const w = bmp.width,
      h = bmp.height
    if (w * h > 24000000 || Math.min(w, h) < 100)
      throw Error("Choose a photo between 100 pixels per side and 24 megapixels.")
    const canvas = document.createElement("canvas"),
      s = Math.min(1, 1200 / Math.max(w, h))
    canvas.width = Math.round((rotate ? h : w) * s)
    canvas.height = Math.round((rotate ? w : h) * s)
    const ctx = canvas.getContext("2d")!
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate(rotate ? Math.PI / 2 : 0)
    ctx.scale(scale * s, scale * s)
    ctx.drawImage(bmp, -w / 2, -h / 2)
    return {
      src: canvas.toDataURL("image/png"),
      w: canvas.width,
      h: canvas.height,
      role,
      marks: defaults.map(([x, y]) => [x * canvas.width, y * canvas.height]),
      yaw: role === "Angle" ? 35 : 0,
      synthetic,
    }
  } finally {
    bmp.close()
  }
}
const body = (p: RefPhoto) => p.src.substring(p.src.indexOf(",") + 1)
const pngBlob = (data: string) =>
  new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" })
const marks = (p: RefPhoto) => ({ marks: p.marks, yaw: p.yaw })
export type FitReport = {
  provider: string
  iterations: number
  views: { yaw: number; error: number }[]
  heldOut?: { yaw: number; frontal: number; combined: number }
}
export async function estimate(refs: RefPhoto[], token: string, active: () => boolean) {
  const front = refs.find((r) => !r.synthetic && r.role === "Front")
  if (!front) throw Error("Choose one real front view.")
  const views = [front, ...refs.filter((r) => r.role === "Angle" && !r.synthetic)].map(marks)
  const test = refs.find((r) => r.role === "Evaluation" && !r.synthetic)
  const image = body(front)
  const fit = async (count: number) => {
    if (!active()) throw Error("CANCELLED")
    return invoke<Result>("fit", { image, views: views.slice(0, count), jobId: token })
  }
  const result = await fit(views.length)
  const report: FitReport = {
    provider: "LocalBust 0.1",
    iterations: result.iterations,
    views: views.map((v, i) => ({ yaw: v.yaw, error: result.residuals[i] })),
  }
  if (test && active()) {
    const score = (shape: Result) => invoke<number>("evaluate", { view: marks(test), shape })
    const combined = await score(result)
    const frontal = views.length > 1 ? await score(await fit(1)) : combined
    report.heldOut = { yaw: test.yaw, frontal, combined }
  }
  return { result, report }
}
export function Photos({
  editing,
  close,
  refs,
  change,
  accept,
  expression,
  consent,
  agree,
}: {
  editing: boolean
  close: () => void
  refs: RefPhoto[]
  change: (p: RefPhoto[]) => void
  accept: (s: Result, report: FitReport) => void
  expression: (name: string, amount: number) => void
  consent: string | null
  agree: () => void
}) {
  const [selected, select] = useState(0),
    [point, choose] = useState(0),
    [error, fail] = useState(""),
    [busy, wait] = useState("")
  const [confirm, approve] = useState(false),
    [pose, pick] = useState("Smile")
  const job = useRef(""),
    picker = useRef<HTMLInputElement>(null)
  const selectedRef = refs[selected],
    front = refs.find((r) => r.role === "Front")
  function update(p: RefPhoto) {
    change(refs.map((v, i) => (i === selected ? p : v)))
    approve(false)
  }
  function add(p: RefPhoto) {
    change([...refs, p])
    select(refs.length)
    choose(0)
    approve(false)
  }
  async function run(label: string, fn: (token: string) => Promise<void>) {
    fail("")
    const token = (job.current = crypto.randomUUID())
    wait(label)
    try {
      await fn(token)
    } catch (e) {
      if (token === job.current)
        fail(
          e instanceof Error
            ? e.message
            : e === "LOW_CONFIDENCE"
              ? "Check the positions of both pupils, cheeks, chin, nose and lips."
              : "The operation could not finish. Check the image or provider settings.",
        )
    } finally {
      if (token === job.current) {
        job.current = ""
        wait("")
      }
    }
  }
  function cancel() {
    if (busy === "Fitting") void invoke("cancel_job", { jobId: job.current })
    job.current = ""
    wait("")
  }
  function fit() {
    if (!front || front.synthetic || !consent) return
    void run("Fitting", async (token) => {
      const { result, report } = await estimate(refs, token, () => job.current === token)
      if (job.current === token) accept(result, report)
    })
  }
  const expressionView = selectedRef?.role === "Expression"
  function apply() {
    if (!front || !selectedRef) return
    if (
      [front, selectedRef].some((v) => v.marks[1][0] <= v.marks[0][0] || v.marks[4][0] <= v.marks[3][0])
    ) {
      fail("Check the eye and lip landmarks before accepting.")
      return
    }
    const width = (r: RefPhoto) =>
      (r.marks[4][0] - r.marks[3][0]) / Math.max(1, r.marks[1][0] - r.marks[0][0])
    const delta = width(selectedRef) / width(front) - 1
    expression(pose, Math.min(1, Math.max(0.15, 0.55 + delta * (pose === "Vowel O" ? -1 : 1))))
  }
  const end = () => {
    cancel()
    close()
  }
  return (
    <Modal title="Reference views" close={end}>
      {!native && (
        <p>
          Fitting and optional image editing are available in desktop Studio. This browser preview
          supports manual calibration.
        </p>
      )}
      <p>
        Use a clear, relaxed front view. Include one person and centre the face. All landmarks are
        manual. The fit produces a stylised estimate.
      </p>
      {!consent ? (
        <label className="check">
          <input type="checkbox" onChange={agree} />I have permission to capture, fit and reuse this
          likeness. Keep reference photos in memory for this editing session.
        </label>
      ) : (
        <p className="positive">Local use confirmed · No new copies saved without opt-in</p>
      )}
      <input
        ref={picker}
        type="file"
        accept="image/png,image/jpeg"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file)
            void run("Preparing", async (id) => {
              const p = await photo(file, front ? "Angle" : "Front")
              if (job.current === id) add(p)
            })
        }}
      />
      <fieldset disabled={!!busy}>
        <div className="thumbs">
          {refs.map((p, i) => (
            <button
              key={i}
              aria-pressed={i === selected}
              onClick={() => {
                select(i)
                choose(0)
                approve(false)
              }}
            >
              <img src={p.src} alt={p.role} />
              {p.synthetic ? "Generated" : p.role}
            </button>
          ))}
          <button
            className="btn"
            disabled={!consent || refs.length >= 8 || !native}
            onClick={() => picker.current?.click()}
          >
            <ImagePlus size={19} />
            Add view
          </button>
        </div>
        {selectedRef && (
          <>
            <div className="row tools">
              <select
                aria-label="View role"
                value={selectedRef.role}
                disabled={selectedRef.synthetic}
                onChange={(e) =>
                  update({
                    ...selectedRef,
                    role: e.target.value,
                    yaw: e.target.value === "Angle" ? 35 : 0,
                  })
                }
              >
                {["Front", "Angle", "Evaluation", "Expression"].map((role) => (
                  <option
                    key={role}
                    disabled={
                      (role === "Front" && !!front && selectedRef !== front) ||
                      (role === "Evaluation" && refs.some((r) => r.role === role && r !== selectedRef))
                    }
                  >
                    {role}
                  </option>
                ))}
              </select>
              {["Angle", "Evaluation"].includes(selectedRef.role) && (
                <label>
                  Yaw{" "}
                  <input
                    aria-label="View angle"
                    type="number"
                    min="-65"
                    max="65"
                    value={selectedRef.yaw}
                    onChange={(e) => update({ ...selectedRef, yaw: +e.target.value })}
                  />
                  °
                </label>
              )}
              <button
                title="Rotate"
                onClick={() =>
                  run("Rotate", async (id) => {
                    const p = await photo(
                      pngBlob(body(selectedRef)),
                      selectedRef.role,
                      true,
                      1,
                      selectedRef.synthetic,
                    )
                    if (id === job.current) update({ ...p, yaw: selectedRef.yaw })
                  })
                }
              >
                <RotateCw size={17} />
              </button>
              <button
                title="Crop centre"
                onClick={() =>
                  run("Crop", async (id) => {
                    const p = await photo(
                      pngBlob(body(selectedRef)),
                      selectedRef.role,
                      false,
                      1.15,
                      selectedRef.synthetic,
                    )
                    if (id === job.current) update({ ...p, yaw: selectedRef.yaw })
                  })
                }
              >
                <Plus size={17} />
              </button>
              <button
                title="Discard view"
                onClick={() => {
                  change(refs.filter((_, i) => i !== selected))
                  select(0)
                  approve(false)
                }}
              >
                <Trash2 size={17} />
              </button>
            </div>
            <div className="reference">
              <svg
                viewBox={`0 0 ${selectedRef.w} ${selectedRef.h}`}
                role="img"
                aria-label="Click to place selected landmark"
                onClick={(e) => {
                  const svg = e.currentTarget,
                    pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(
                      svg.getScreenCTM()!.inverse(),
                    )
                  if (pt.x < 0 || pt.y < 0 || pt.x > selectedRef.w || pt.y > selectedRef.h) return
                  update({
                    ...selectedRef,
                    marks: selectedRef.marks.map((m, i) => (point === i ? [pt.x, pt.y] : m)),
                  })
                  choose((point + 1) % 9)
                }}
              >
                <image href={selectedRef.src} width={selectedRef.w} height={selectedRef.h} />
                {selectedRef.marks.map(([x, y], i) => (
                  <circle
                    key={i}
                    fill={point === i ? "#ff8b36" : "#6746eb"}
                    stroke="white"
                    strokeWidth={selectedRef.w * 0.004}
                    r={selectedRef.w * (point === i ? 0.018 : 0.012)}
                    cx={x}
                    cy={y}
                  />
                ))}
              </svg>
              {expressionView && front && <img src={front.src} alt="Neutral comparison" />}
            </div>
            <p>Click to place each point, from the viewer’s left to right.</p>
            <div className="row">
              <select aria-label="Landmark" value={point} onChange={(e) => choose(+e.target.value)}>
                {labels.map((l, i) => (
                  <option key={i} value={i}>
                    {i + 1}. {l}
                  </option>
                ))}
              </select>
              {["x", "y"].map((k, i) => (
                <input
                  key={k}
                  type="number"
                  aria-label={k}
                  min="0"
                  max={i ? selectedRef.h : selectedRef.w}
                  value={Math.round(selectedRef.marks[point][i])}
                  onChange={(e) => {
                    const m = structuredClone(selectedRef.marks)
                    m[point][i] = +e.target.value
                    update({ ...selectedRef, marks: m })
                  }}
                />
              ))}
            </div>
            {selectedRef.role === "Evaluation" && (
              <p>Withheld for scoring only. No pixels or landmarks from this view enter the fit.</p>
            )}
            {(expressionView || (editing && selectedRef.role === "Front")) && (
              <>
                <select
                  aria-label="Expression"
                  onChange={(e) => {
                    approve(false)
                    pick(e.target.value)
                  }}
                  value={pose}
                >
                  {["Smile", "Vowel O", "Listening", "Blink"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
                {expressionView ? (
                  <>
                    <p>
                      Compare the expression to the original. Reject changes to identity. Lip width
                      suggests the initial strength. Adjust with the inspector.
                    </p>
                    <button disabled={!front} className="btn" onClick={apply}>
                      Accept expression
                    </button>
                  </>
                ) : (
                  <>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={confirm}
                        onChange={(e) => approve(e.target.checked)}
                      />
                      The subject agrees to send this crop to OpenAI once for a generated expression.
                      Charges may apply.
                    </label>
                    <button
                      className="btn"
                      disabled={!confirm || refs.length === 8}
                      onClick={() =>
                        run("Generating", async (id) => {
                          approve(false)
                          const result = await invoke<string>("edit_expression", {
                            image: body(selectedRef),
                            pose,
                          })
                          const p = await photo(pngBlob(result), "Expression", false, 1, true)
                          if (id === job.current) add(p)
                        })
                      }
                    >
                      <Sparkles size={16} />
                      Suggest {pose}
                    </button>
                  </>
                )}
              </>
            )}
          </>
        )}
      </fieldset>
      {error && (
        <div role="alert" className="alert">
          {error}
        </div>
      )}
      {busy ? (
        <button className="btn" onClick={cancel}>
          <Minus size={16} />
          Cancel {busy.toLowerCase()}
        </button>
      ) : (
        <button className="btn primary" disabled={!native || !front || !consent} onClick={fit}>
          Fit neutral head
        </button>
      )}
    </Modal>
  )
}
