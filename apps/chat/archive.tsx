import { useEffect, useMemo, useState } from "react"
import type { Archive } from "@av/protocol"
import { Modal } from "@av/ui"
import { archiveReader, removeArchive, saved } from "./agent-client"
import { Timeline } from "./timeline"

export function ArchiveDialog({ close }: { close: () => void }) {
  const [stack, navigate] = useState<number[]>([])
  const [entries, show] = useState<Archive[]>()
  const [error, fail] = useState("")
  const [selected, open] = useState<Archive>()
  const [attempt, retry] = useState(0)
  const [confirm, ask] = useState(false)
  const [deleting, busy] = useState(false)
  const reader = useMemo(() => selected && archiveReader(selected.id), [selected])
  useEffect(() => {
    const request = new AbortController()
    fail("")
    show(undefined)
    saved(stack.at(-1), request.signal)
      .then((data) => {
        if (!request.signal.aborted) show(data)
      })
      .catch(() => {
        if (!request.signal.aborted) fail("Could not load saved conversations.")
      })
    return () => request.abort()
  }, [stack, attempt])
  function back() {
    open(undefined)
    ask(false)
    fail("")
  }
  async function remove(id: string) {
    busy(true)
    try {
      if (!(await removeArchive(id))) throw Error()
      back()
      navigate([])
    } catch {
      fail("Could not delete the conversation. It may have expired.")
    } finally {
      busy(false)
    }
  }
  return (
    <Modal title="Saved conversations" close={close}>
      {error && (
        <p role="alert">
          {error}{" "}
          {!selected && (
            <button className="link" onClick={() => retry((n) => n + 1)}>
              Retry
            </button>
          )}
        </p>
      )}
      {selected && reader ? (
        <section className="saved-reader">
          <div className="agent-actions">
            <button className="link" disabled={deleting} onClick={back}>
              Back to list
            </button>
            <small>{new Date(selected.started).toLocaleString()}</small>
          </div>
          <Timeline reader={reader} />
          {confirm ? (
            <div className="agent-actions">
              <strong>Delete this conversation and all its reports?</strong>
              <button className="link" disabled={deleting} onClick={() => ask(false)}>
                Cancel
              </button>
              <button className="link danger" disabled={deleting} onClick={() => remove(selected.id)}>
                Confirm deletion
              </button>
            </div>
          ) : (
            <button className="link danger" onClick={() => ask(true)}>
              Delete conversation
            </button>
          )}
        </section>
      ) : (
        <div className="archive-list">
          <p>
            Read-only history from this browser. Opening a conversation keeps the microphone and agent
            off.
          </p>
          {!error && !entries && <p role="status">Loading…</p>}
          {entries?.length === 0 && <p>No saved conversations on this page.</p>}
          {entries?.map((item) => (
            <button key={item.id} className="link" onClick={() => open(item)}>
              {item.mode === "live" ? "Voice call" : "Text chat"} ·{" "}
              {new Date(item.started).toLocaleString()}
            </button>
          ))}
          <div className="agent-actions">
            {stack.length > 0 && (
              <button className="link" onClick={() => navigate(stack.slice(0, -1))}>
                Newer conversations
              </button>
            )}
            {entries?.length === 20 && (
              <button className="link" onClick={() => navigate([...stack, entries.at(-1)!.cursor])}>
                Older conversations
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
