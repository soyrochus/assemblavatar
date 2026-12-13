import { useCallback, useEffect, useRef, useState } from "react"
import { PanelRight, Send } from "lucide-react"
import type { Command, PublicProfile, ResultHeader } from "@av/protocol"
import type { HistoryReader, View } from "./agent-client"
import { Timeline } from "./timeline"
export { Example } from "./report"
type SendCommand = (c: Command) => Promise<boolean>
export function Console({
  profile,
  reader,
  view,
  send,
  open,
  toggle,
  unread,
  end,
  interrupt,
  calling,
}: {
  reader: HistoryReader
  profile: PublicProfile
  view: View
  send: SendCommand
  open: boolean
  toggle: () => void
  unread: number
  end: () => void
  interrupt: () => void
  calling: boolean
}) {
  const [draft, setDraft] = useState("")
  const [only, prefer] = useState(false)
  const [sending, setSending] = useState(false)
  const [previous, select] = useState<ResultHeader>()
  const question = useRef<HTMLTextAreaElement>(null)
  const followUp = useCallback((header: ResultHeader) => {
    select(header)
    question.current?.focus()
  }, [])
  const last = view.card,
    approval = last?.approval
  const available = view.online && view.ready && (view.mode === "text" || (calling && view.attached))
  const key = last && { taskId: last.taskId, revision: last.revision }
  const webCount = last?.result?.webCount ?? 0
  const status =
    last?.status ??
    (!view.ready || !view.online || (view.mode === "live" && !view.attached) ? "Connecting…" : "Ready")
  useEffect(() => {
    select(undefined)
  }, [view.epoch])
  return (
    <section className="side console" aria-label="Agent console">
      <div className="console-head">
        <strong>{profile.label}</strong>
        <button className="link" aria-controls="answers" aria-expanded={open} onClick={toggle}>
          <PanelRight size={17} />
          {open ? "Hide console" : "Console" + (unread ? " (" + unread + ")" : "")}
        </button>
      </div>
      <div role="status" className="agent-status">
        {status}
        {webCount > 0 ? (
          <span>
            {" "}
            · {webCount} web {webCount === 1 ? "source" : "sources"}
          </span>
        ) : last?.result?.webSearched ? (
          <span> · Web search completed</span>
        ) : null}
        {view.notice && <div>{view.notice}</div>}
      </div>
      <div className="agent-actions">
        {last?.busy && key && (
          <button
            className="link"
            onClick={() => {
              interrupt()
              void send({ type: "turn.cancel", ...key })
            }}
          >
            Cancel task
          </button>
        )}
        {approval && !open && (
          <button className="btn" onClick={toggle} aria-controls="answers">
            Review
          </button>
        )}
        {!calling && (
          <button className="link danger" onClick={end}>
            End session
          </button>
        )}
        {calling && (
          <label className="check">
            <input
              type="checkbox"
              checked={only}
              onChange={async () => {
                if (await send({ type: "speech.preference", mode: only ? "brief" : "console-only" }))
                  prefer(!only)
              }}
            />
            Console only
          </label>
        )}
      </div>
      {approval && open && key && (
        <div className="review">
          <strong>{approval.action}</strong>
          <p>
            {approval.target} · {new Date(approval.expiresAt).toLocaleTimeString()}
          </p>
          {(["approve", "deny"] as const).map((decision) => (
            <button
              key={decision}
              className="btn"
              disabled={!available}
              onClick={() =>
                send({ ...key, type: "approval.decide", approvalId: approval.approvalId, decision })
              }
            >
              {decision === "approve" ? "Approve once" : "Deny"}
            </button>
          ))}
        </div>
      )}
      {open && view.ready && (
        <>
          <div className="scope">
            {view.scopeLabel || profile.scopeLabel}
            {view.revision &&
              view.revision !== "Conversation only" &&
              !view.scopeLabel.includes(view.revision) && <div>{view.revision}</div>}
          </div>
          <Timeline
            key={view.epoch}
            reader={reader}
            submitted={view.submitted}
            latest={view.latest}
            version={view.version}
            explain={calling && available && !only ? send : undefined}
            followUp={available ? followUp : undefined}
          />
        </>
      )}
      {previous && (
        <div className="reply-to">
          Following up on {previous.title}{" "}
          <button className="link" onClick={() => select(undefined)}>
            Remove
          </button>
        </div>
      )}
      {available && (
        <form
          className="ask"
          onSubmit={async (e) => {
            e.preventDefault()
            if (sending || !draft.trim()) return
            setSending(true)
            interrupt()
            if (await send({ type: "turn.submit", text: draft, previousResultId: previous?.resultId })) {
              setDraft("")
              select(undefined)
            }
            setSending(false)
            question.current?.focus({ preventScroll: true })
          }}
        >
          <textarea
            ref={question}
            rows={Math.min(4, draft.split("\n").length)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
            aria-label="Ask agent"
            placeholder={
              last?.busy ? "Replace current request…" : last ? "Ask a follow-up…" : "Ask a question…"
            }
            value={draft}
            maxLength={4000}
            readOnly={sending}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button
            className="btn"
            aria-label={last?.busy ? "Replace task" : "Send"}
            disabled={sending || !draft.trim()}
          >
            <Send size={17} />
          </button>
        </form>
      )}
      {(last || view.latest > 0) && (
        <div className="agent-actions">
          <button
            className="link"
            onClick={() => {
              interrupt()
              void send({ type: "results.clear" })
            }}
          >
            Clear results
          </button>
          <small>Clears this conversation. Sent data can’t be recalled.</small>
        </div>
      )}
    </section>
  )
}
