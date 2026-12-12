import { memo, useEffect, useRef, useState, type ReactNode } from "react"
import { PanelRight, Send, Copy, BookOpen } from "lucide-react"
import {
  blocks,
  type Command,
  type PublicProfile,
  type WebReference,
  type VerifiedResult,
} from "@av/protocol"
import type { View } from "./agent-client"

type Token = ReturnType<typeof blocks>[number]
function tokens(items: Token[], web: WebReference[] = [], depth = 0): ReactNode {
  if (depth > 12) return items.map((x) => x.raw).join("")
  return items.map((t, i) => {
    const sub = (children: Token[]) => tokens(children, web, depth + 1)
    const inner = () =>
      "tokens" in t && t.tokens ? sub(t.tokens) : "text" in t ? String(t.text) : t.raw
    switch (t.type) {
      case "space":
        return null
      case "br":
        return <br key={i} />
      case "paragraph":
        return <p key={i}>{inner()}</p>
      case "heading":
        return <h4 key={i}>{inner()}</h4>
      case "strong":
        return <strong key={i}>{inner()}</strong>
      case "em":
        return <em key={i}>{inner()}</em>
      case "codespan":
        return <code key={i}>{t.text}</code>
      case "code":
        return <Code key={i} text={t.text} />
      case "list": {
        const Tag = t.ordered ? "ol" : "ul"
        return (
          <Tag key={i}>
            {t.items.map((item: { tokens: Token[] }, j: number) => (
              <li key={j}>{sub(item.tokens)}</li>
            ))}
          </Tag>
        )
      }
      case "table":
        return (
          <div className="table-scroll" key={i}>
            <table>
              <thead>
                <tr>
                  {t.header.map((cell: { tokens: Token[] }, j: number) => (
                    <th key={j}>{sub(cell.tokens)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((row: { tokens: Token[] }[], j: number) => (
                  <tr key={j}>
                    {row.map((cell, k) => (
                      <td key={k}>{sub(cell.tokens)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      case "link": {
        const ref = web.find((r) => r.url === t.href)
        return ref ? (
          <a
            className="web-source"
            key={i}
            href={ref.url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            title={ref.title}
          >
            {new URL(ref.url).hostname}
          </a>
        ) : (
          <span key={i}>{t.raw}</span>
        )
      }
      case "text":
        return <span key={i}>{inner()}</span>
      default:
        return <span key={i}>{t.raw}</span>
    }
  })
}
function Code({ text }: { text: string }) {
  const [label, set] = useState("Copy")
  return (
    <div className="snippet">
      <button
        className="link"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            set("Copied")
          } catch {
            set("Select text to copy")
          }
        }}
      >
        <Copy size={14} />
        {label}
      </button>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  )
}
type SendCommand = (c: Command) => Promise<boolean>
export const Result = memo(function Result({
  result,
  explain,
}: {
  result: VerifiedResult
  explain?: SendCommand
}) {
  return (
    <div className="markdown">
      <h3>{result.title}</h3>
      {blocks(result.panelMarkdown).map((token, section) => (
        <div key={section} className="answer-section">
          {tokens([token], result.web)}
          {explain && (
            <button
              className="link"
              onClick={() => explain({ type: "result.explain", resultId: result.resultId, section })}
            >
              <BookOpen size={13} />
              Read this section
            </button>
          )}
        </div>
      ))}
      {!!result.web?.length && (
        <div className="evidence">
          <strong>Web sources</strong>
          {result.web.map((w) => (
            <a
              key={w.url}
              href={w.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              {w.title} · {new URL(w.url).hostname}
            </a>
          ))}
        </div>
      )}
      {!!result.sources.length && (
        <div className="evidence">
          <strong>Sources</strong>
          {result.sources.map((s) => {
            const label = s.label + " · lines " + s.firstLine + "–" + s.lastLine
            return s.url ? (
              <a
                key={s.id}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                href={s.url}
              >
                {label}
              </a>
            ) : (
              <span key={s.id}>{label}</span>
            )
          })}
        </div>
      )}
    </div>
  )
})
export function Example() {
  return (
    <details className="example">
      <summary>Example console · offline</summary>
      <Result
        result={{
          resultId: "sample",
          outcome: "answered",
          title: "Can I use just one photo?",
          spokenSummary: null,
          sources: [],
          panelMarkdown:
            "One clear front view is enough to start.\n\n1. Look straight at the camera in even light.\n2. In Studio, import the front view. Add a second angle if you have one to help with depth around the nose and jaw.\n3. Check the preview before exporting your avatar.",
        }}
      />
    </details>
  )
}
export function Console({
  profile,
  view,
  send,
  open,
  toggle,
  unread,
  end,
  interrupt,
  calling,
}: {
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
  const scroll = useRef<HTMLDivElement>(null)
  const question = useRef<HTMLTextAreaElement>(null)
  const last = view.cards.at(-1),
    approval = last?.approval
  const available = view.online && view.ready && (view.mode === "text" || (calling && view.attached))
  const key = last && { taskId: last.taskId, revision: last.revision }
  const webCount = last?.result?.web?.length ?? 0
  const status =
    last?.status ??
    (!view.ready || !view.online || (view.mode === "live" && !view.attached) ? "Connecting…" : "Ready")
  useEffect(() => {
    const list = scroll.current
    if (open && last && list?.lastElementChild) {
      const offset = list.lastElementChild.getBoundingClientRect().top - list.getBoundingClientRect().top
      if (offset > 0) list.scrollTop += offset
    }
  }, [last?.taskId, last?.revision, last?.result?.resultId])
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
        {webCount > 0 && (
          <span>
            {" "}
            · {webCount} web {webCount === 1 ? "source" : "sources"}
          </span>
        )}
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
      <div className="answers" id="answers" hidden={!open} ref={scroll} tabIndex={0}>
        <div className="scope">
          {view.scopeLabel || profile.scopeLabel}
          {view.revision &&
            view.revision !== "Conversation only" &&
            !view.scopeLabel.includes(view.revision) && <div>{view.revision}</div>}
        </div>
        {!last && <p>{profile.description}</p>}
        {view.cards.map((c) => (
          <article key={c.taskId + c.revision}>
            <div className="asked">{c.question}</div>
            {c.result ? (
              <Result result={c.result} explain={calling && available && !only ? send : undefined} />
            ) : (
              <p>{c.status}</p>
            )}
          </article>
        ))}
      </div>
      {available && (
        <form
          className="ask"
          onSubmit={async (e) => {
            e.preventDefault()
            if (sending || !draft.trim()) return
            setSending(true)
            interrupt()
            if (await send({ type: "turn.submit", text: draft })) setDraft("")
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
      {last && (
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
          <small>Clearing can’t recall data already sent.</small>
        </div>
      )}
    </section>
  )
}
