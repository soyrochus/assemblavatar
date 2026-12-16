import { useEffect, useState } from "react"
import type { Player } from "@av/audio"

export function MicrophoneDiagnostics({ player }: { player: Player }) {
  const [snapshot, update] = useState(player.diagnostics)
  useEffect(() => {
    const timer = setInterval(() => update(player.diagnostics), 200)
    return () => clearInterval(timer)
  }, [player])
  const { meter, status, action, events } = snapshot
  const level = (value?: number) => (value === undefined ? "—" : Math.round(value) + " dBFS")
  return (
    <details className="mic-details">
      <summary>Microphone diagnostics</summary>
      <dl>
        <dt>Speech detector</dt>
        <dd>{status}</dd>
        <dt>Microphone</dt>
        <dd>{level(meter?.level)}</dd>
        <dt>Background</dt>
        <dd>{level(meter?.floor)}</dd>
        <dt>Speech confidence</dt>
        <dd>{meter ? (meter.reflected ? "Echo" : Math.round(meter.score * 100) + "%") : "—"}</dd>
        <dt>Playback</dt>
        <dd>{action}</dd>
      </dl>
      <h3>Recent decisions</h3>
      {events.length ? (
        <ol aria-label="Recent decisions" tabIndex={0}>
          {events.map(({ time, reason, duration }) => (
            <li key={time + reason}>
              <span>{time.toFixed(2)} s</span> {reason}
              {duration > 0 && <small>{duration} ms dip</small>}
            </li>
          ))}
        </ol>
      ) : (
        <p>No local interruptions or volume dips.</p>
      )}
      <p>
        Only this call appears here. The detector stores no sound. Other voices in the room can also
        trigger it.
      </p>
    </details>
  )
}
