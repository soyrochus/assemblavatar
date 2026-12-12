import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { invoke } from "@tauri-apps/api/core"
import {
  Box,
  Check,
  ChevronRight,
  Download,
  FileUp,
  FolderOpen,
  ImagePlus,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCcw,
  RotateCcw,
  Save,
  ScanFace,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from "lucide-react"
import {
  decode,
  encode,
  hash,
  inspect,
  type Avatar,
  type Channel,
  type Controls,
} from "@av/avatar-format"
import { Player } from "@av/audio"
import { Header, Stage, Modal, Credits, saveBytes, message, type Viewer } from "@av/ui"
import { lipContact } from "./contact"
import { makeHead } from "./rig"
import { native, base64, Photos, type RefPhoto, type FitReport } from "./photos"
import { type Entry, fresh, fromBase64, importFile } from "./projects"
import { Create } from "./create"
import "./studio.css"
const labels: Partial<Record<Channel, string>> = {
  jawOpen: "Jaw opening",
  smile: "Smile",
  lipRound: "Lip rounding",
  lipClose: "Lip closure",
  lipSpread: "Lip spread",
  blinkL: "Left blink",
  blinkR: "Right blink",
}
type Edit = { controls: Controls; pose: string }
const startEdit = (a: Avatar): Edit => ({ controls: a.controls, pose: "Neutral" })
const original = makeHead()
const views = ["Front", "Angle", "Mesh"]
const closed = { lookaheadMs: 80, editing: false, imageModel: "", valid: true, smoke: false }
const percent = (x: number) => (x * 100).toFixed(2) + "%"
function Diagnostics({ report }: { report: FitReport }) {
  const v = report.heldOut
  return (
    <div className="notice">
      <strong>
        {report.provider} · {report.iterations} iterations
      </strong>
      <p>
        Mean landmark error relative to the face diagonal. Lower is better. This measures alignment on
        six points and cannot establish resemblance.
      </p>
      {report.views.map(({ yaw, error }, i) => (
        <div className="row" key={i}>
          <span>
            {i === 0 ? "Front" : "View " + (i + 1)} · {yaw}°
          </span>
          <strong>{percent(error)}</strong>
        </div>
      ))}
      {v ? (
        <>
          <h3>Withheld view · {v.yaw}°</h3>
          <div className="row">
            Front only<strong>{percent(v.frontal)}</strong>
          </div>
          {report.views.length > 1 && (
            <>
              <div className="row">
                All input views<strong>{percent(v.combined)}</strong>
              </div>
              <p>
                {v.combined > v.frontal
                  ? "Extra views increased the error. Check angles and landmark placement."
                  : v.combined < v.frontal
                    ? "Extra views reduced the error."
                    : "Extra views made no measurable difference."}
              </p>
            </>
          )}
        </>
      ) : (
        <p>Add a separate Evaluation view to check how well the fit predicts a new angle.</p>
      )}
    </div>
  )
}
function Studio() {
  const [creating, create] = useState(true)
  const [a, select] = useState(original),
    [entry, identify] = useState(fresh(original.name)),
    [list, show] = useState<Entry[]>([])
  const [edit, apply] = useState(startEdit(original)),
    [past, history] = useState<Edit[]>([]),
    [future, after] = useState<Edit[]>([])
  const [mode, view] = useState("Front"),
    [zoom, magnify] = useState(1),
    [linked, link] = useState(true),
    [limits, limit] = useState(false)
  const [modal, open] = useState(""),
    [error, fail] = useState(""),
    [note, report] = useState(""),
    [saved, status] = useState(false)
  const [caps, configure] = useState(closed),
    [refs, setRefs] = useState<RefPhoto[]>([]),
    [consent, permission] = useState<string | null>(null)
  const [expires, expire] = useState(0),
    [days, retain] = useState(0)
  const [stale, invalidate] = useState(false)
  const [deleting, requestDelete] = useState<string>()
  const [fitInfo, describe] = useState(""),
    [overlay, overlayOn] = useState(false)
  const [diagnostics, setDiagnostics] = useState<FitReport>()
  const [contact, gaps] = useState<ReturnType<typeof lipContact>>(null)
  const [review, check] = useState(false),
    [rights, confirm] = useState(false),
    [busy, wait] = useState(false)
  const [playing, play] = useState(false),
    [pos, tick] = useState(0),
    [speed, rate] = useState(1),
    [loop, repeat] = useState(false)
  const [length, duration] = useState(8),
    [preview, test] = useState<Avatar>(),
    [archive, store] = useState<Uint8Array>()
  const input = useRef<HTMLInputElement>(null),
    player = useRef<Player | null>(null),
    scene = useRef<Viewer>(null),
    [loaded, mark] = useState(false)
  const loopRef = useRef(loop)
  loopRef.current = loop
  const { controls: c, pose } = edit
  const expr = c.presets[pose]
  const evaluated = preview ?? { ...a, controls: c }
  function stop() {
    player.current?.dispose()
    player.current = null
    play(false)
  }
  function resetChecks() {
    setPreview()
    status(false)
    check(false)
    confirm(false)
    report("")
  }
  function setPreview() {
    test(undefined)
    store(undefined)
  }
  function close() {
    requestDelete(undefined)
    open("")
    fail("")
    setPreview()
    confirm(false)
    check(false)
  }
  function change(next: Edit) {
    stop()
    resetChecks()
    history([...past.slice(-59), edit])
    apply(next)
    after([])
  }
  function restore(back: boolean) {
    const values = back ? past : future
    if (!values.length) return
    stop()
    resetChecks()
    apply(values.at(-1)!)
    if (back) {
      history(past.slice(0, -1))
      after([...future, edit])
    } else {
      after(future.slice(0, -1))
      history([...past, edit])
    }
  }
  function setChannel(i: number, x: number) {
    const updated = structuredClone(c)
    const indexes =
      linked && ["blinkL", "blinkR"].includes(c.channels[i].id)
        ? c.channels.map((v, j) => (v.id.startsWith("blink") ? j : -1)).filter((j) => j >= 0)
        : [i]
    const next = pose === "Neutral" && !limits ? "Custom" : pose
    if (next !== pose) updated.presets.Custom = [...expr]
    for (const j of indexes) {
      if (limits) {
        const max = (updated.channels[j].max = Math.max(0.01, x))
        for (const v of [...Object.values(updated.speech), ...Object.values(updated.presets)])
          v[j] = Math.min(v[j], max)
      } else updated.presets[next][j] = Math.min(x, c.channels[j].max)
    }
    change({ controls: updated, pose: next })
  }
  function setDocument(
    avatar: Avatar,
    meta = fresh(avatar.name),
    date: string | null = null,
    info = "",
  ) {
    stop()
    create(false)
    invalidate(false)
    select(avatar)
    identify(meta)
    history([])
    after([])
    apply(startEdit(avatar))
    resetChecks()
    close()
    expire(0)
    retain(0)
    setRefs([])
    permission(date)
    describe(info)
    setDiagnostics(undefined)
    overlayOn(false)
    view("Front")
    magnify(1)
    tick(0)
    limit(false)
    status(!!meta.id)
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return
    fail("")
    wait(true)
    try {
      await fn()
    } catch (e) {
      const s = typeof e === "string" ? e : (e as Error).message
      fail(
        (
          {
            STORAGE: "Could not save. Check free disk space and folder access.",
            REVISION_CONFLICT: "This project changed. Reopen it before saving.",
            MISSING_CONTROL: "The GLB needs all seven named facial targets.",
            UNUSED_TEXTURE: "Remove unused textures before importing.",
            EXTENSION: "Choose a name ending in .avatar.",
            PURGE_FAILED: "Some project files could not be removed.",
          } as Record<string, string>
        )[s] ?? message(e),
      )
    } finally {
      wait(false)
    }
  }
  async function previewClip(offset = 0) {
    stop()
    fail("")
    const rt = scene.current?.runtime()
    if (!rt) return
    try {
      const p = new Player(
        rt,
        caps.lookaheadMs,
        () => {},
        () => {
          if (p !== player.current) return
          stop()
          tick(0)
          if (loopRef.current) void previewClip()
        },
      )
      player.current = p
      play(true)
      tick(offset)
      await p.init()
      if (p.closed) return
      await p.play(3, offset, speed)
      duration(p.duration)
    } catch {
      stop()
      fail("Audio preview is unavailable in this webview.")
    }
  }
  useEffect(() => {
    if (native)
      invoke<typeof closed>("capabilities")
        .then((c) => {
          configure(c)
          if (c.smoke) create(false)
        })
        .catch(() => fail("Native settings are unavailable."))
    return stop
  }, [])
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      if (player.current?.duration) tick(player.current.elapsed)
    }, 80)
    return () => clearInterval(id)
  }, [playing])
  async function projectList() {
    stop()
    requestDelete(undefined)
    open("Projects")
    if (native) show(await invoke<Entry[]>("list_projects"))
  }
  async function data() {
    if (!entry.name.trim()) throw Error("NAME")
    return encode({ ...a, name: entry.name.trim(), controls: c })
  }
  async function save() {
    const bytes = await data()
    const project = {
      version: 1,
      entry,
      package: base64(bytes),
      consent,
      calibration: { pose, fitInfo, diagnostics },
    }
    const meta = await invoke<Entry>("save_project", { project })
    identify(meta)
    status(true)
    report("Saved locally")
    close()
    if (days && entry.personal) {
      try {
        const until = await invoke<number>("store_sources", {
          id: meta.id,
          revision: meta.revision,
          days,
          views: refs.filter((p) => !p.synthetic),
        })
        expire(until)
      } catch {
        fail("Project saved, but references were not retained. Check storage and save again.")
      }
    }
    retain(0)
  }
  async function purge() {
    if (entry.id)
      await invoke("store_sources", { id: entry.id, revision: entry.revision, days: 0, views: [] })
    invalidate(false)
    setRefs([])
    overlayOn(false)
    retain(0)
    expire(0)
    close()
  }
  useEffect(() => {
    if (!expires) return
    const timer = setTimeout(
      () => {
        setRefs([])
        expire(0)
        overlayOn(false)
        report("Reference retention expired")
      },
      Math.max(0, expires * 1000 - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [expires])
  async function read(id: string) {
    const p = await invoke<{
      entry: Entry
      package: string
      consent: string | null
      calibration: { fitInfo: string; pose: string; diagnostics?: FitReport }
    }>("open_project", { id })
    const rig = await decode(fromBase64(p.package))
    const sources = await invoke<{ expires: number; views: RefPhoto[] } | null>("load_sources", { id })
    await scene.current?.replace(rig)
    setDocument(rig, p.entry, p.consent, p.calibration.fitInfo)
    setDiagnostics(p.calibration.diagnostics)
    if (sources) {
      setRefs(sources.views)
      expire(sources.expires)
    }
    if (Object.hasOwn(rig.controls.presets, p.calibration.pose))
      apply({ controls: rig.controls, pose: p.calibration.pose })
  }
  async function validate() {
    stop()
    check(false)
    confirm(false)
    const bytes = await data(),
      back = await decode(bytes)
    if ((await hash(back.glb)) !== (await hash(a.glb))) throw Error("DIGEST")
    gaps(lipContact(back))
    mark(false)
    test(back)
    store(bytes)
    open("Review export")
  }
  async function publish() {
    if (!archive || !review || !rights || !preview || !loaded || contact?.passed === false) return
    if (native) {
      if (!(await invoke<boolean>("save_export", { data: base64(archive) }))) return
    } else saveBytes(archive, entry.name.replace(/[^\p{L}\p{N}_-]/gu, "_") + ".avatar")
    close()
    report("Exported " + entry.name + ".avatar")
  }
  function poseFromReference(name: string, amount: number) {
    const next = structuredClone(c),
      v = next.presets[name] ?? [...c.presets.Neutral]
    if (name === "Blink") {
      c.channels.forEach((ch, i) => {
        if (ch.id.startsWith("blink")) v[i] = ch.max
      })
    } else {
      const id = name === "Vowel O" ? "lipRound" : "smile"
      const i = c.channels.findIndex((x) => x.id === id)
      v[i] = Math.min(c.channels[i].max, name === "Listening" ? amount * 0.1 : amount)
    }
    next.presets[name] = v
    change({ controls: next, pose: name })
    close()
  }
  async function ready() {
    mark(true)
    if (native && (await invoke<typeof closed>("capabilities")).smoke) {
      const { desktopSmoke } = await import("./smoke")
      await desktopSmoke(scene.current!.runtime()!, await data(), scene.current!)
    }
  }
  const bundled = a.assets[0].id === "av-mira-1"
  const alert = error && (
    <div role="alert" className="alert">
      {error}
      <button onClick={() => fail("")}>
        <X size={15} />
      </button>
    </div>
  )
  const front = refs.find((r) => r.role === "Front")
  return (
    <>
      <Header title="Avatar Studio">
        <button className="btn" onClick={() => run(projectList)}>
          <FolderOpen size={17} />
          Projects
        </button>
        {creating ? (
          <button className="btn" onClick={() => create(false)}>
            {a === original ? "Try demo" : "Back to editor"}
          </button>
        ) : (
          <>
            {native && (
              <button
                className="btn"
                disabled={stale || busy || !entry.name.trim() || (saved && !entry.personal)}
                onClick={() => (entry.personal && refs.length ? open("Save project") : run(save))}
              >
                <Save size={16} />
                {saved ? "Saved" : "Save"}
              </button>
            )}
            <button
              className="btn primary"
              disabled={stale || !loaded || busy || !entry.name.trim()}
              onClick={() => run(validate)}
            >
              <Download size={17} />
              Export avatar
            </button>
          </>
        )}
      </Header>
      {creating ? (
        <Create
          refs={refs}
          consent={consent}
          agree={() => permission(new Date().toISOString())}
          change={(next) => {
            if (entry.personal) invalidate(next.length > 0)
            if (!next.length) overlayOn(false)
            if (!next.length && !entry.personal) permission(null)
            setRefs(next)
          }}
          caps={caps}
          openAvatar={() => {
            confirm(false)
            open("Open avatar")
          }}
          advanced={() => open("References")}
          accept={(avatar) => {
            setDocument(
              avatar,
              entry.personal ? entry : fresh("My avatar", true),
              consent,
              "Photo-based avatar · Best viewed from the front",
            )
            setRefs(refs)
            if (entry.personal) expire(expires)
            status(false)
          }}
        />
      ) : (
        <main className="shell studio" inert={busy}>
          {stale && (
            <div className="alert">
              Reference views changed. Refit the head or discard pending reference edits before export.
              <button
                onClick={() => {
                  setRefs([])
                  invalidate(false)
                  overlayOn(false)
                }}
              >
                Discard edits
              </button>
            </div>
          )}
          {!modal && alert}
          <div className="row title">
            <div className="actions">
              <input
                className="name"
                aria-label="Public alias"
                maxLength={64}
                value={entry.name}
                onChange={(e) => {
                  identify({ ...entry, name: e.target.value })
                  resetChecks()
                }}
              />
              <span>{entry.personal ? "Local fit" : bundled ? "Demo head" : "Imported"}</span>
            </div>
            <div className="actions">
              <button
                className="icon"
                title="Undo"
                disabled={!past.length}
                onClick={() => restore(true)}
              >
                <Undo2 size={18} />
              </button>
              <button
                className="icon"
                title="Redo"
                disabled={!future.length}
                onClick={() => restore(false)}
              >
                <Redo2 size={18} />
              </button>
              <button
                className="btn"
                onClick={() => {
                  stop()
                  create(true)
                }}
              >
                <ImagePlus size={16} />
                Photos {refs.length || ""}
              </button>
            </div>
          </div>
          {!caps.valid && <div className="alert">Check local configuration. Remote edits disabled.</div>}
          <div className="workbench">
            <div className="workspace">
              <Stage
                player={player}
                ref={scene}
                avatar={evaluated}
                options={{
                  expression: new Float32Array(expr),
                  zoom,
                  yaw: mode === "Angle" ? (a.assets[0].id === "av-portrait-1" ? 0.37 : 0.8) : 0,
                  wire: mode === "Mesh",
                  fixed: false,
                  tilt: pose === "Listening" ? 0.055 : 0,
                }}
                onReady={ready}
                lost={() => {
                  mark(false)
                  stop()
                }}
              >
                <div className="viewbuttons seg">
                  {views.map((v) => (
                    <button
                      key={v}
                      aria-pressed={mode === v}
                      onClick={() => {
                        view(v)
                        scene.current?.reset()
                      }}
                    >
                      {v === "Mesh" ? <Box size={15} /> : null}
                      {v}
                    </button>
                  ))}
                </div>
                {front && overlay && <img className="overlay" src={front.src} alt="Front comparison" />}
                <div className="row camera glass">
                  <button aria-label="Zoom out" onClick={() => magnify(Math.max(0.6, zoom - 0.1))}>
                    <Minus size={17} />
                  </button>
                  <button
                    aria-label="Reset camera"
                    onClick={() => {
                      view("Front")
                      magnify(1)
                      scene.current?.reset()
                    }}
                  >
                    <Maximize2 size={15} />
                  </button>
                  <button aria-label="Zoom in" onClick={() => magnify(Math.min(2, zoom + 0.1))}>
                    <Plus size={17} />
                  </button>
                  {front && <button onClick={() => overlayOn(!overlay)}>Overlay</button>}
                </div>
                <small className="drag">Drag to orbit · Scroll to zoom</small>
              </Stage>
              <div className="transport">
                <div className="row">
                  <button
                    className="listen"
                    aria-label={playing ? "Pause speech" : "Preview speech"}
                    disabled={!loaded}
                    onClick={() => (playing ? stop() : previewClip(pos))}
                  >
                    {playing ? <Pause size={18} /> : <Play size={18} fill="currentColor" />}
                  </button>
                  <div className="clip">
                    <strong>Speech preview</strong>
                    <small>Mo · Vowels · Smile</small>
                  </div>
                  <input
                    aria-label="Playback position"
                    type="range"
                    min="0"
                    max={length}
                    step=".01"
                    value={pos}
                    onChange={(e) => {
                      const time = +e.target.value
                      tick(time)
                      if (playing) void previewClip(time)
                    }}
                  />
                  <output>{pos.toFixed(1)} s</output>
                  <select
                    aria-label="Playback rate"
                    value={speed}
                    onChange={(e) => {
                      stop()
                      rate(+e.target.value)
                    }}
                  >
                    <option value="1">1×</option>
                    <option value="0.5">0.5×</option>
                  </select>
                  <button
                    title="Repeat"
                    aria-pressed={loop}
                    className="icon"
                    onClick={() => repeat(!loop)}
                  >
                    <RefreshCcw size={16} />
                  </button>
                </div>
              </div>
            </div>
            <section className="inspector">
              <h2>
                <SlidersHorizontal size={19} />
                Inspector
              </h2>
              <h3>Pose presets</h3>
              <div className="presets">
                {Object.keys(c.presets).map((n) => (
                  <button
                    key={n}
                    aria-pressed={pose === n}
                    onClick={() => {
                      stop()
                      apply({ ...edit, pose: n })
                    }}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="row">
                <div className="seg">
                  <button aria-pressed={!limits} onClick={() => limit(false)}>
                    Controls
                  </button>
                  <button aria-pressed={limits} onClick={() => limit(true)}>
                    Limits
                  </button>
                </div>
                <button className="link" onClick={() => change(startEdit(a))}>
                  <RotateCcw size={14} />
                  Reset
                </button>
              </div>
              {c.channels.map((ch, i) => {
                const percent = Math.round((limits ? ch.max : expr[i]) * 100)
                return (
                  <label className="slider" key={ch.id}>
                    <span>{labels[ch.id] ?? ch.id}</span>
                    <input
                      aria-label={ch.id}
                      type="range"
                      min={limits ? 1 : 0}
                      max={limits ? 100 : Math.round(ch.max * 100)}
                      value={percent}
                      onChange={(e) => setChannel(i, +e.target.value / 100)}
                    />
                    <input
                      aria-label={ch.id + " percentage"}
                      type="number"
                      min={limits ? 1 : 0}
                      max={100}
                      value={percent}
                      onChange={(e) => setChannel(i, Math.min(1, Math.max(0, +e.target.value / 100)))}
                    />
                    %
                  </label>
                )
              })}
              <label className="check">
                <input type="checkbox" checked={linked} onChange={(e) => link(e.target.checked)} />
                Link eyelids
              </label>
              <div className="row bottom">
                <button
                  className="btn"
                  onClick={() => {
                    stop()
                    change({ ...edit, pose: "Neutral" })
                  }}
                >
                  <ScanFace size={16} />
                  Neutral
                </button>
                <button className="link" onClick={() => open("Avatar details")}>
                  Avatar details
                  <ChevronRight size={14} />
                </button>
              </div>
            </section>
          </div>
          <footer>
            <span>{note || fitInfo || "Local preview · Shared avatar runtime"}</span>
            <button
              className="link"
              onClick={() => {
                confirm(false)
                open("Open avatar")
              }}
            >
              <FileUp size={16} />
              Open avatar
            </button>
          </footer>
        </main>
      )}
      {modal === "References" && (
        <Photos
          refs={refs}
          change={(next) => {
            const identity = (p: RefPhoto) => p.role === "Front" || p.role === "Angle"
            const previous = refs.filter(identity),
              updated = next.filter(identity)
            if (
              entry.personal &&
              (updated.length !== previous.length || updated.some((v, i) => previous[i] !== v))
            )
              invalidate(true)
            setRefs(next)
          }}
          consent={consent}
          agree={() => permission(new Date().toISOString())}
          close={close}
          expression={poseFromReference}
          accept={(fit, diagnostics) => {
            const score = diagnostics.heldOut?.combined
            const rig = makeHead(fit)
            rig.assets[0].changes = "Rig fitted to private references."
            rig.assets.push({
              id: "personal-fit",
              credit: "Subject and project owner",
              license: "Private",
              licenseUrl: "",
              notice:
                "Rights to the likeness are separate from the software licence. Separate permission is required for reuse.",
              changes: "Custom geometry and colours",
              source: "local-fit",
            })
            const info =
              "Experimental fit · " +
              fit.iterations +
              " iterations · " +
              (fit.residuals[0] * 100).toFixed(1) +
              "% landmark error" +
              (score !== undefined ? " · Held out " + (score * 100).toFixed(1) + "%" : "")
            const retained = refs
            setDocument(rig, entry.personal ? entry : fresh("My avatar", true), consent, info)
            setDiagnostics(diagnostics)
            status(false)
            if (entry.personal) expire(expires)
            setRefs(retained)
            open("Avatar details")
          }}
        />
      )}
      {modal && modal !== "References" && (
        <Modal title={modal} close={close}>
          {alert}
          {modal === "Save project" && (
            <>
              <p>
                Save the fitted mesh, controls and permissions in your private application data
                directory. Source files are excluded from project revisions.
              </p>
              {expires > 0 && (
                <p>
                  Existing local references expire {new Date(expires * 1000).toLocaleString()}. Use Purge
                  sources in Avatar details to remove them now.
                </p>
              )}
              <label>
                Reference copies{" "}
                <select value={days} onChange={(e) => retain(+e.target.value)}>
                  <option value="0">Do not store new copies</option>
                  <option value="1">Retain for 24 hours</option>
                  <option value="7">Retain for 7 days</option>
                </select>
              </label>
              {days > 0 && (
                <p>
                  All {refs.filter((v) => !v.synthetic).length} real crops, including evaluation views,
                  will be saved as private PNG images with landmarks. Existing retained copies will be
                  replaced. Expiry is checked on opening and while Studio runs.
                </p>
              )}
              <button className="btn primary" disabled={busy} onClick={() => run(save)}>
                Save project
              </button>
            </>
          )}
          {modal === "Avatar details" && (
            <>
              <p>
                {inspect(a.glb).vertices.toLocaleString()} vertices · {a.counts.reduce((x, y) => x + y)}{" "}
                morph targets · {c.channels.length} controls
              </p>
              {entry.personal && (
                <>
                  {diagnostics ? <Diagnostics report={diagnostics} /> : <p>{fitInfo}</p>}
                  <p>
                    Review the profile, lips and eyelids. Depth, hair and unseen regions are estimates.
                    References are transient unless you opt in to retention.
                  </p>
                  {expires > 0 && (
                    <p>Saved references expire {new Date(expires * 1000).toLocaleString()}.</p>
                  )}
                  <button className="btn" onClick={() => run(purge)}>
                    Purge sources
                  </button>
                  <button className="link" onClick={() => open("Revoke permission")}>
                    Revoke permission
                  </button>
                </>
              )}
              <Credits avatar={a} />
            </>
          )}
          {modal === "Revoke permission" && (
            <>
              <p>
                Remove the current fit, its saved revisions and local references. Prior exports and your
                original files will remain.
              </p>
              <button
                className="btn"
                onClick={() =>
                  run(async () => {
                    if (entry.id)
                      await invoke("delete_project", { id: entry.id, revision: entry.revision })
                    setDocument(original)
                  })
                }
              >
                Revoke and remove
              </button>
            </>
          )}
          {modal === "Open avatar" && (
            <>
              <p>
                Open an existing .avatar file or a compatible 3D model (.glb). Opening replaces the
                current editor state.
              </p>
              <label className="check">
                <input type="checkbox" checked={rights} onChange={(e) => confirm(e.target.checked)} />I
                have permission to edit and reuse this head.
              </label>
              <input
                ref={input}
                hidden
                type="file"
                accept=".avatar,.glb"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ""
                  if (f)
                    void run(async () => {
                      const rig = await importFile(f)
                      await scene.current?.replace(rig)
                      setDocument(rig)
                    })
                }}
              />
              <button
                className="btn primary"
                disabled={!rights || busy}
                onClick={() => input.current?.click()}
              >
                Choose a file
              </button>
            </>
          )}
          {modal === "Projects" && (
            <>
              <p>
                {native
                  ? "Saved projects are private to this computer."
                  : "Use desktop Studio for saved projects."}{" "}
                Opening another head replaces unsaved changes.
              </p>
              <button
                className="btn primary"
                onClick={() => {
                  setDocument(original)
                  create(true)
                }}
              >
                <ImagePlus size={16} />
                New from photos
              </button>
              <button className="btn" onClick={() => setDocument(original)}>
                <Plus size={16} />
                New from Mira
              </button>
              {list.map((e) => (
                <div className="notice row" key={e.id}>
                  <button onClick={() => run(() => read(e.id))}>
                    {e.name} · v{e.revision}
                  </button>
                  <button
                    aria-label={deleting === e.id ? "Confirm deletion" : "Delete project"}
                    onClick={() => {
                      if (deleting !== e.id) requestDelete(e.id)
                      else
                        void run(async () => {
                          await invoke("delete_project", { id: e.id, revision: e.revision })
                          if (e.id === entry.id) setDocument(original)
                          else await projectList()
                        })
                    }}
                  >
                    {deleting === e.id ? "Delete all revisions?" : <Trash2 size={17} />}
                  </button>
                </div>
              ))}
            </>
          )}
          {modal === "Review export" && archive && preview && (
            <>
              <p>
                <strong>{entry.name}.avatar</strong> · {(archive.length / 1048576).toFixed(2)} MiB ·
                Version 1.0
              </p>
              <p className="positive">
                <Check size={16} /> Three entries validated · Local playback ready
              </p>
              <p>
                The file contains the face and its appearance. Anyone with the file can extract
                identifiable textures. Original files, prompts and private project settings are excluded.
              </p>
              {contact ? (
                <div className="notice">
                  <strong>Lip closure with smile</strong>
                  <div className="contact">
                    {contact.values.map((x, i) => (
                      <span key={i} style={{ background: x > 0.01 ? "#ffd1bc" : "#dcf7ed" }}>
                        {["Left", "Centre", "Right"][i]} {(x * 100).toFixed(2)}%
                      </span>
                    ))}
                  </div>
                  <p>
                    {contact.passed
                      ? "All three gaps are within 1% of mouth width."
                      : "Closure failed. Increase the lip closure limit and recheck."}
                  </p>
                </div>
              ) : (
                <p>Check that lips close naturally and eyelids move freely before export.</p>
              )}
              <Credits avatar={preview} />
              <label className="check">
                <input type="checkbox" checked={review} onChange={(e) => check(e.target.checked)} />I
                checked lip closure, smiling, teeth and blinks during playback.
              </label>
              <label className="check">
                <input type="checkbox" checked={rights} onChange={(e) => confirm(e.target.checked)} />I
                have rights to export this likeness and all assets for the intended use. The file
                contains identifiable geometry and colours.
              </label>
              <button
                className="btn primary"
                disabled={!review || !rights || busy || !loaded || contact?.passed === false}
                onClick={() => run(publish)}
              >
                <Download size={17} />
                Save .avatar
              </button>
            </>
          )}
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById("root")!).render(<Studio />)
