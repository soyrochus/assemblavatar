import { useState } from "react"
import { AudioLines, ChevronDown, LoaderCircle, Play, Square, Timer } from "lucide-react"
import {
  liveVoice,
  legacyVoiceIds,
  speechEagerness,
  voiceGroups,
  voiceInfo,
  voiceName,
  type Capabilities,
  type LiveVoice,
  type SpeechEagerness,
} from "@av/protocol"
import type { useVoicePreview } from "./preview"

const preference = "assemblavatar.liveVoice"

const timingLabels = { low: "Patient", medium: "Balanced", high: "Quick" }

export function useVoicePreference(cap: Capabilities) {
  const [timing, setTiming] = useState<SpeechEagerness>("medium")
  const [saved, choose] = useState<LiveVoice | undefined>(() => {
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
  const available = cap.voiceIds ?? legacyVoiceIds
  const selected = saved && available.includes(saved) ? saved : undefined
  return { selected, change, unavailable: !!saved && !selected, timing, setTiming }
}

export function VoicePicker({
  cap,
  current,
  selected,
  change,
  unavailable,
  timing,
  setTiming,
  currentTiming,
  sample,
  ready,
}: {
  cap: Capabilities
  current: LiveVoice | null | undefined
  currentTiming?: SpeechEagerness
  sample: ReturnType<typeof useVoicePreview>
  ready: boolean
} & ReturnType<typeof useVoicePreference>) {
  const inCall = current !== undefined
  const legacy = cap.liveAvailable && cap.defaultVoice === undefined
  const label = inCall ? "Voice for next call" : "Live call voice"
  const id = legacy ? undefined : (selected ?? cap.defaultVoice)
  const info = id && voiceInfo(id)
  const value = info ? (selected ? "" : "Default · ") + info.label : "Server default"
  const loading = sample.phase === "loading"
  const active = sample.phase !== "idle"
  const available = !!info && (sample.cached || cap.voicePreview)
  const choices = cap.voiceIds ?? legacyVoiceIds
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
            {Object.entries(voiceGroups).map(([group, voices]) => {
              const supported = voices.filter(([id]) => choices.includes(id))
              return (
                supported.length > 0 && (
                  <optgroup key={group} label={group}>
                    {supported.map(([id]) => (
                      <option value={id} key={id}>
                        {voiceInfo(id).label}
                      </option>
                    ))}
                  </optgroup>
                )
              )
            })}
          </select>
          <ChevronDown size={17} />
        </span>
      </label>
      {unavailable && <small>Your saved voice is unavailable. Using the server default.</small>}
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
      {cap.speechEagerness && (
        <div className="reply-timing">
          <label>
            {inCall ? "Reply timing for next call" : "Reply timing"}
            <span className="voice-field">
              <Timer size={18} />
              <span aria-hidden="true">{timingLabels[timing]}</span>
              <select value={timing} onChange={(e) => setTiming(speechEagerness.parse(e.target.value))}>
                {speechEagerness.options.map((value) => (
                  <option value={value} key={value}>
                    {timingLabels[value]}
                  </option>
                ))}
              </select>
              <ChevronDown size={17} />
            </span>
          </label>
          <small>
            {currentTiming && "This call uses " + timingLabels[currentTiming] + ". "}Controls how long
            the avatar waits when you pause.
          </small>
        </div>
      )}
    </div>
  )
}
