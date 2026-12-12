import { useState } from "react"
import { AudioLines, ChevronDown } from "lucide-react"
import { liveVoice, voiceGroups, voiceName, type Capabilities, type LiveVoice } from "@av/protocol"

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
}: {
  cap: Capabilities
  current: LiveVoice | null | undefined
  selected?: LiveVoice
  change: (value: string) => void
}) {
  const inCall = current !== undefined
  const legacy = cap.liveAvailable && cap.defaultVoice === undefined
  const label = inCall ? "Voice for next call" : "Live call voice"
  return (
    <div className="voice-picker">
      <label>
        {label}
        <span>
          <AudioLines size={18} />
          <select
            disabled={legacy}
            value={legacy ? "" : (selected ?? "")}
            onChange={(e) => change(e.target.value)}
          >
            <option value="">
              {cap.defaultVoice ? "Default · " + voiceName(cap.defaultVoice) : "Server default"}
            </option>
            {Object.entries(voiceGroups).map(([group, voices]) => (
              <optgroup key={group} label={group}>
                {voices.map(([id, name]) => (
                  <option value={id} key={id}>
                    {name}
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
      ) : null}
    </div>
  )
}
