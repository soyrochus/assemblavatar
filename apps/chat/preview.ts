import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { Player } from "@av/audio"
import { maxPreviewBytes, previewRate, type LiveVoice } from "@av/protocol"
import type { Viewer } from "@av/ui"

export function useVoicePreview(
  view: RefObject<Viewer | null>,
  voice: LiveVoice | null | undefined,
  volume: number,
  delay: number,
) {
  const cache = useRef(new Map<LiveVoice, ArrayBuffer>())
  const player = useRef<Player | null>(null)
  const request = useRef<AbortController | null>(null)
  const [phase, setPhase] = useState<"idle" | "loading" | "playing">("idle")
  const [error, fail] = useState("")

  const stop = useCallback(() => {
    request.current?.abort()
    request.current = null
    player.current?.dispose()
    player.current = null
    setPhase("idle")
    fail("")
  }, [])
  useEffect(() => {
    window.addEventListener("pagehide", stop)
    return () => {
      window.removeEventListener("pagehide", stop)
      stop()
    }
  }, [stop, voice])
  useEffect(() => player.current?.setVolume(volume), [volume])

  async function toggle() {
    if (request.current) return stop()
    const runtime = view.current?.runtime()
    if (!runtime || !voice) return
    fail("")
    const controller = (request.current = new AbortController())
    try {
      const sample = (player.current = new Player(
        runtime,
        delay,
        () => {},
        () => {
          if (request.current === controller) stop()
        },
      ))
      setPhase("loading")
      sample.setVolume(volume)
      await sample.init()
      if (controller.signal.aborted) return
      let data = cache.current.get(voice)
      if (!data) {
        const response = await fetch("/api/v1/live/voice-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ voice }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(13000)]),
        })
        if (response.status === 429) throw Error("LIMIT")
        if (!response.ok || response.headers.get("Content-Type") !== "audio/pcm") throw Error("PREVIEW")
        data = await response.arrayBuffer()
        if (controller.signal.aborted) return
        if (!data.byteLength || data.byteLength % 2 || data.byteLength > maxPreviewBytes)
          throw Error("PREVIEW")
        cache.current.set(voice, data)
      }
      sample.playPcm16(data, previewRate)
      setPhase("playing")
    } catch (e) {
      if (controller.signal.aborted) return
      stop()
      fail(
        e instanceof Error && e.message === "LIMIT"
          ? "Preview limit reached. Try again in a minute."
          : "Could not play the sample. Check your connection and GPT-Live access.",
      )
    }
  }
  return { player, phase, stop, toggle, error, cached: !!voice && cache.current.has(voice) }
}
