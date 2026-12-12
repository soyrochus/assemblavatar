import { useState } from "react"
import { AudioLines, ChevronDown, LoaderCircle, Play, Square } from "lucide-react"
import {
  liveVoice,
  voiceGroups,
  voiceInfo,
  voiceName,
  type Capabilities,
  type LiveVoice,
} from "@av/protocol"
import type { useVoicePreview } from "./preview"

const preference = "assemblavatar.liveVoice"

export function useVoicePreference() {
  const [selected, choose] = useState<LiveVoice | undefined>(() => {
    try {
      return liveVoice.safeParse(localStorage.getItem(preference)).data
    } catch {
      return undefined
    }
  })
  function change(value: string) {
    const voice = liveVoice.safeParse(value).data
    choose(voice)
    try {
      if (voice) localStorage.setItem(preference, voice)
      else localStorage.removeItem(preference)
    } catch {
      // Private browsing may allow only the in-memory preference.
    }
  }
  return { selected, change }
}

export function VoicePicker({
  cap,
  current,
  selected,
  change,
  sample,
  ready,
}: {
  cap: Capabilities
  current: LiveVoice | null | undefined
  selected?: LiveVoice
  change: (value: string) => void
  sample: ReturnType<typeof useVoicePreview>
  ready: boolean
}) {
  const inCall = current !== undefined
  const legacy = cap.liveAvailable && cap.defaultVoice === undefined
  const label = inCall ? "Voice for next call" : "Live call voice"
  const id = legacy ? undefined : (selected ?? cap.defaultVoice)
  const info = id && voiceInfo(id)
  const value = info ? (selected ? "" : "Default · ") + info.label : "Server default"
  const loading = sample.phase === "loading"
  const active = sample.phase !== "idle"
  const available = !!info && (sample.cached || cap.voicePreview)
  return (
    <div className="voice-picker">
      <label>
        {label}
        <span className="voice-field">
          <AudioLines size={18} />
          <span aria-hidden="true">{value}</span>
          <select
            disabled={legacy}
            value={legacy ? "" : (selected ?? "")}
            onChange={(e) => {
              sample.stop()
              change(e.target.value)
            }}
          >
            <option value="">
              {cap.defaultVoice ? "Default · " + voiceInfo(cap.defaultVoice).label : "Server default"}
            </option>
            {Object.entries(voiceGroups).map(([group, voices]) => (
              <optgroup key={group} label={group}>
                {voices.map(([id]) => (
                  <option value={id} key={id}>
                    {voiceInfo(id).label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <ChevronDown size={17} />
        </span>
      </label>
      {legacy ? (
        <small>Restart the updated Chat server to choose a voice.</small>
      ) : inCall ? (
        <small>This call uses {current ? voiceName(current) : "the server default"}.</small>
      ) : (
        <>
          <button
            className="btn voice-preview"
            disabled={!active && (!ready || !available)}
            onClick={sample.toggle}
          >
            {loading ? (
              <LoaderCircle size={16} className="spin" />
            ) : active ? (
              <Square size={14} fill="currentColor" />
            ) : (
              <Play size={16} />
            )}
            {loading ? "Cancel preview" : active ? "Stop preview" : "Preview voice"}
          </button>
          <small role="status">
            {loading
              ? "Preparing a short greeting…"
              : sample.cached
                ? "Replay from this tab · No extra charge"
                : !cap.liveAvailable
                  ? "Connect to GPT-Live to preview voices."
                  : !cap.voicePreview
                    ? "Restart the updated Chat server to preview voices."
                    : !info
                      ? "Choose a listed voice to preview it."
                      : "Uses GPT-Live credits · No microphone"}
          </small>
          {sample.error && <small role="alert">{sample.error}</small>}
        </>
      )}
    </div>
  )
}
