import "@fontsource-variable/dm-sans"
import "./style.css"
import {
  useEffect,
  useRef,
  useState,
  forwardRef,
  useImperativeHandle,
  type ReactNode,
  type ComponentType,
} from "react"
import { X, RotateCcw, Expand, Shrink, LoaderCircle } from "lucide-react"
import { Viewport, type SceneOptions } from "@av/renderer"
import type { AvatarRuntime } from "@av/runtime"
import type { Avatar } from "@av/avatar-format"
import type { Player } from "@av/audio"
export type Icon = ComponentType<{ size?: number; strokeWidth?: number }>
export function Header({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header>
      <div className="bar">
        <div className="brand">
          <svg viewBox="0 0 38 38" fill="none" width="38" aria-hidden="true">
            <rect width="38" height="38" rx="12" fill="currentColor" />
            <path
              d="M8 21v-4m5.5 9V12M19 30V8m5.5 18V12M30 21v-4"
              stroke="white"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          Assemblavatar
        </div>
        <span className="crumb">{title}</span>
        <div className="actions">{children}</div>
      </div>
    </header>
  )
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}>
      <div className="row">
        <h2>{title}</h2>
        <button className="icon" aria-label="Close" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Credits({ avatar }: { avatar: Avatar }) {
  return (
    <>
      <h3>Avatar credits</h3>
      {avatar.assets.map((a) => (
        <div className="notice" key={a.id}>
          <strong>{a.credit}</strong>
          <p>
            {a.changes} · {a.license}
          </p>
          <small>
            {a.source} {a.licenseUrl}
          </small>
          <details>
            <summary>Notice</summary>
            <p>{a.notice}</p>
          </details>
        </div>
      ))}
      <p>Interface typeface by the DM Sans Project Authors · DM Sans · SIL OFL 1.1</p>
    </>
  )
}
export type Viewer = {
  runtime: () => AvatarRuntime | undefined
  reset: () => void
  replace: (a: Avatar, active?: () => boolean) => Promise<void>
}
type ViewerProps = {
  options: SceneOptions
  avatar: Avatar
  player: { current: Player | null }
  lost: () => void
  onReady?: () => void
  children?: ReactNode
  forceReset?: number
}
export const Stage = forwardRef<Viewer, ViewerProps>((props, ref) => {
  const box = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    engine = useRef<Viewport | null>(null)
  const current = useRef(props)
  current.current = props
  useEffect(() => {
    const rt = engine.current?.runtime
    if (rt && rt.avatar.glb === props.avatar.glb) rt.avatar = props.avatar
  }, [props.avatar])
  const [error, setError] = useState(false),
    [cycle, retry] = useState(0),
    [expanded, expand] = useState(false),
    [busy, wait] = useState(true)
  useImperativeHandle(
    ref,
    () => ({
      runtime: () => engine.current?.runtime,
      reset: () => engine.current?.reset(),
      replace: async (a, active) => {
        if (!engine.current) throw Error("Unavailable")
        await engine.current.replace(a, active)
      },
    }),
    [],
  )
  useEffect(() => {
    const loss = () => {
      setError(true)
      current.current.lost()
    }
    try {
      engine.current = new Viewport(
        canvas.current!,
        () => current.current.options,
        () => current.current.player.current?.cursor ?? null,
        loss,
      )
    } catch {
      loss()
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") expand(false)
    }
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("keydown", key)
      engine.current?.dispose()
      engine.current = null
    }
  }, [cycle])
  useEffect(() => {
    let alive = true
    wait(true)
    engine.current
      ?.replace(props.avatar)
      .then(() => {
        if (alive) {
          wait(false)
          current.current.onReady?.()
        }
      })
      .catch(() => {
        if (alive) {
          setError(true)
          current.current.lost()
        }
      })
    return () => {
      alive = false
    }
  }, [props.avatar.glb, props.forceReset, cycle])
  return (
    <div
      ref={box}
      className={"stage " + (expanded ? "expanded " : "") + (props.options.wire ? "wire" : "")}
    >
      <div className="rings" />
      <canvas key={cycle} aria-label={props.avatar.name + " in 3D"} ref={canvas} />
      {busy && !error && (
        <div className="center">
          <LoaderCircle className="spin" />
        </div>
      )}
      {error && (
        <div className="center fault">
          3D preview unavailable. Check WebGL 2 support.
          <button
            onClick={() => {
              setError(false)
              retry(cycle + 1)
            }}
          >
            <RotateCcw size={16} />
            Retry
          </button>
        </div>
      )}
      <button
        type="button"
        className="glass icon zoom"
        title={expanded ? "Exit focus" : "Expand view"}
        aria-label={expanded ? "Exit focus" : "Expand view"}
        onClick={() => expand(!expanded)}
      >
        {expanded ? <Shrink size={19} /> : <Expand size={19} />}
      </button>
      {props.children}
    </div>
  )
})
export function saveBytes(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice()]))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
export function message(e: unknown) {
  const s = typeof e === "string" ? e : e instanceof Error ? e.message : ""
  if (s === "UNSUPPORTED_VERSION") return "Choose an avatar exported in version 1.0."
  if (s === "NotAllowedError" || (e instanceof DOMException && e.name === "NotAllowedError"))
    return "Allow microphone access in browser settings and try again."
  if (s === "SIZE") return "Choose an avatar up to 33 MiB."
  if (s === "TIMEOUT") return "The connection timed out. Check your connection and try again."
  return "Could not open this file. Check its format and controls in Studio."
}
