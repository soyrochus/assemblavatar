import { useEffect, useRef } from "react"
import { MonitorUp, Square, Video } from "lucide-react"
import type { Sharing, VideoInput } from "./sharing"

export function SharingControls({
  state,
  input,
  muted,
}: {
  state: Sharing
  input: VideoInput
  muted: boolean
}) {
  const preview = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = preview.current
    if (!video || !state.track) return
    video.srcObject = new MediaStream([state.track])
    return () => {
      video.srcObject = null
    }
  }, [state.track])

  const { source, busy, notice } = state
  return (
    <section className="share-bar" aria-label="Visual sharing">
      {source ? (
        <div className="share-row">
          <video ref={preview} autoPlay playsInline muted aria-label="Shared view" />
          <div>
            <strong role="status">Sharing {source}</strong>
            <small>Microphone {muted ? "muted" : "on"}</small>
          </div>
          <button className="btn share-stop" onClick={() => input.stop()}>
            <Square size={13} fill="currentColor" /> Stop sharing
          </button>
        </div>
      ) : (
        <>
          <div className="share-row">
            <button className="btn" disabled={busy} onClick={() => input.share("camera")}>
              <Video size={17} /> Share camera
            </button>
            {typeof navigator.mediaDevices.getDisplayMedia === "function" && (
              <button className="btn" disabled={busy} onClick={() => input.share("screen")}>
                <MonitorUp size={17} /> Share screen
              </button>
            )}
          </div>
          <small>
            OpenAI sees everything in the shared view, including notifications. Video costs extra.{" "}
            <a
              href="https://developers.openai.com/api/docs/models/gpt-live-1.2"
              target="_blank"
              rel="noreferrer"
            >
              Live pricing
            </a>
          </small>
        </>
      )}
      <span role="status" className={notice || busy ? "share-message" : "sr-live"}>
        {notice || (busy ? "Waiting for a shared view…" : source ? "" : "Sharing off")}
      </span>
    </section>
  )
}
