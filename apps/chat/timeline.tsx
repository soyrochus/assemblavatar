import { memo, useState, useRef, useEffect, useLayoutEffect, useMemo } from "react"
import type { Command, HistoryPage, HistoryRequest, ResultHeader, TimelineEntry } from "@av/protocol"
import type { HistoryReader } from "./agent-client"
import { Result, Evidence } from "./report"

type Actions = {
  explain?: (c: Command) => Promise<boolean>
  followUp?: (result: ResultHeader) => void
}
type Selection = { id: string; kind: "body" | "sources" }
type DetailData = Awaited<ReturnType<HistoryReader["body" | "sources"]>>
const Details = memo(function Details({
  reader,
  kind,
  header,
  explain,
}: { reader: HistoryReader; kind: Selection["kind"]; header: ResultHeader } & Actions) {
  const [data, set] = useState<DetailData>()
  const [retry, again] = useState(0)
  const [error, fail] = useState("")
  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    reader[kind](header.resultId, signal)
      .then((response) => {
        if (!signal.aborted) set(response)
      })
      .catch((e) => {
        if (!signal.aborted)
          fail(
            e.message === "expired"
              ? "This report is no longer available."
              : "Could not read the report.",
          )
      })
    return () => request.abort()
  }, [reader, header.resultId, kind, retry])
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button
          className="link"
          onClick={() => {
            fail("")
            again((n) => n + 1)
          }}
        >
          Retry
        </button>
      </p>
    )
  if (!data) return <p role="status">Loading…</p>
  if ("sources" in data) return <Evidence result={data} />
  const { resultId, title, spokenSummary, outcome } = header
  return (
    <Result
      result={{ resultId, title, spokenSummary, outcome, ...data, sources: [] }}
      explain={explain}
    />
  )
})

const labels = {
  user: "You",
  typed: "You",
  avatar: "Avatar",
  activity: "Agent",
  notice: "Agent",
  answer: "Agent report",
}
type Direction = "earlier" | "later" | "latest" | "update"
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" })
const empty: HistoryPage = { last: 0, entries: [] }
const limit = 60

// Keep page cursors and stored rows intact. A draft can extend the last
// visible caller message, just as a delayed entry can in a saved conversation.
function messages({ entries, draft, last }: HistoryPage) {
  const rows: (Omit<TimelineEntry, "at"> & { at?: number })[] = []
  function add(row: (typeof rows)[number]) {
    const previous = rows.at(-1)
    if (row.kind === "user" && previous?.kind === "user" && row.userJoin !== undefined) {
      rows[rows.length - 1] = { ...previous, text: previous.text + row.userJoin + row.text }
    } else rows.push(row)
  }
  entries.forEach(add)
  if (draft) {
    const suffix = draft.kind === "user" && /[.!?…]$/u.test(draft.text) ? "" : "…"
    add({ ...draft, position: last + 1, text: draft.text + suffix })
  }
  return rows
}

export const Timeline = memo(function Timeline({
  reader,
  submitted,
  latest = 0,
  version = 0,
  explain,
  followUp,
}: {
  reader: HistoryReader
  submitted?: string
  latest?: number
  version?: number
} & Actions) {
  const scroll = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | null>(null)
  const updating = useRef(false)
  const anchor = useRef<{ node: Element; top: number } | null>(null)
  const [page, show] = useState(empty)
  const rows = useMemo(() => messages(page), [page])
  const [following, follow] = useState(true)
  const [loaded, mark] = useState(-1)
  const [loading, busy] = useState(false)
  const [failed, fail] = useState<{ direction: Direction; expired: boolean }>()
  const [selected, select] = useState<Selection>()
  const first = page.entries[0]?.position ?? 0
  const last = page.entries.at(-1)?.position ?? 0
  const unseen = Math.max(page.last, latest) - last
  const haveOlder = first > 1
  const haveNewer = last < page.last
  function load(direction: Direction) {
    if (request.current && direction !== "latest") return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    updating.current = direction === "update"
    const { signal } = controller
    const earlier = direction === "earlier"
    const tail = direction === "latest" || (direction === "update" && latest - last > 20)
    const query: HistoryRequest = tail ? {} : earlier ? { before: first } : { after: last }
    if (earlier || direction === "later") follow(false)
    busy(true)
    fail(undefined)
    reader
      .page(query, signal)
      .then((next) => {
        const list = scroll.current
        if (signal.aborted || !list) return
        const entries = tail
          ? next.entries
          : earlier
            ? [...next.entries, ...page.entries].slice(0, limit)
            : [...page.entries, ...next.entries].slice(-limit)
        if (!tail && direction !== "update") {
          const y = list.getBoundingClientRect().top
          const node = Array.from(list.querySelectorAll("article")).find(
            (n) => n.getBoundingClientRect().bottom > y,
          )
          if (node) anchor.current = { node, top: node.getBoundingClientRect().top }
        }
        select((current) =>
          current && entries.some((r) => r.result?.resultId === current.id) ? current : undefined,
        )
        show({
          entries,
          last: next.last,
          draft: entries.at(-1)?.position === next.last || !next.last ? next.draft : undefined,
        })
        if (tail) follow(true)
        if (direction === "update" || tail) mark(version)
      })
      .catch((e) => {
        if (!signal.aborted) fail({ direction, expired: e.message === "expired" })
      })
      .finally(() => {
        if (!signal.aborted) {
          request.current = null
          busy(false)
        }
      })
  }
  useEffect(
    () => () => {
      request.current?.abort()
      request.current = null
    },
    [],
  )
  useEffect(() => {
    // Explicit submissions return to the conversation. Incoming speech and
    // background completions leave a reader of an earlier answer in place.
    if (submitted && !following) load("latest")
  }, [submitted])
  // A single request at a time. If changes arrived during a read, catch up
  // with one more incremental read after it completes.
  useEffect(() => {
    if (!following || loading || failed || (loaded === version && !haveNewer)) return
    const timer = setTimeout(() => load(loaded < 0 ? "latest" : "update"), loaded < 0 ? 0 : 60)
    return () => clearTimeout(timer)
  }, [loaded, version, following, loading, failed, haveNewer])
  useLayoutEffect(() => {
    const list = scroll.current
    if (!list) return
    if (anchor.current) {
      const { node, top } = anchor.current
      if (node.isConnected) list.scrollTop += node.getBoundingClientRect().top - top
      anchor.current = null
    } else if (following) list.scrollTop = list.scrollHeight
  }, [page, following])
  function onScroll() {
    const node = scroll.current!
    const distance = node.scrollHeight - node.clientHeight - node.scrollTop
    const atEnd = distance <= 42 && !haveNewer
    if (!atEnd && updating.current && request.current) {
      request.current.abort()
      request.current = null
      busy(false)
    }
    follow(atEnd)
    if (request.current || failed) return
    if (node.scrollTop < 52 && haveOlder && !atEnd) load("earlier")
    else if (distance < 52 && haveNewer) load("later")
  }
  function report(header: ResultHeader) {
    const id = header.resultId
    const count = header.webCount + header.sourceCount
    const open = selected?.id === id ? selected.kind : undefined
    function toggle(kind: Selection["kind"]) {
      select(kind === open ? undefined : { id, kind })
      if (kind !== open) follow(false)
      else if (
        !haveNewer &&
        scroll.current &&
        scroll.current.scrollHeight - scroll.current.scrollTop - scroll.current.clientHeight <= 42
      )
        follow(true)
    }
    return (
      <>
        <h3>{header.title}</h3>
        {header.spokenSummary && <p>{header.spokenSummary}</p>}
        <div className="report-actions">
          <button className="link" aria-expanded={open === "body"} onClick={() => toggle("body")}>
            {open === "body" ? "Hide answer" : "Show complete answer"}
          </button>
          {count > 0 && (
            <button
              className="link"
              aria-expanded={open === "sources"}
              onClick={() => toggle("sources")}
            >
              Sources ({count})
            </button>
          )}
          {followUp && (
            <button className="link" onClick={() => followUp(header)}>
              Follow up
            </button>
          )}
        </div>
        {open && (
          <Details key={id + open} reader={reader} kind={open} header={header} explain={explain} />
        )}
      </>
    )
  }
  return (
    <div className="timeline">
      <div
        className="answers"
        aria-label="Conversation history"
        id="answers"
        tabIndex={0}
        ref={scroll}
        onScroll={onScroll}
      >
        {haveOlder && (
          <button className="link" onClick={() => load("earlier")}>
            Earlier messages
          </button>
        )}
        {rows.map((row) => (
          <article key={row.position} data-position={row.position} data-kind={row.kind}>
            {row.at === undefined ? (
              <strong>{labels[row.kind]}</strong>
            ) : (
              <header>
                <strong>{labels[row.kind]}</strong>
                <time dateTime={new Date(row.at).toISOString()}>{clock.format(row.at)}</time>
              </header>
            )}
            {row.result ? report(row.result) : <div className="utterance">{row.text}</div>}
          </article>
        ))}
        {!last && !page.draft && !failed && (
          <p>{loaded < 0 ? "Loading conversation…" : "Ask a question or give me a task."}</p>
        )}
        {haveNewer && (
          <button className="link" onClick={() => load("later")}>
            Newer messages
          </button>
        )}
      </div>
      {failed ? (
        <div className="history-alert" role="alert">
          {failed.expired ? "Conversation unavailable." : "Could not load messages."}{" "}
          <button className="link" onClick={() => load(failed.direction)}>
            Retry
          </button>
        </div>
      ) : (
        !following && (
          <button className="jump" onClick={() => load("latest")}>
            {unseen > 0 ? unseen + " new · " : ""}Jump to latest ↓
          </button>
        )
      )}
      <span className="sr-live" role="status">
        {following && page.entries.length
          ? labels[page.entries.at(-1)!.kind] +
            " · " +
            (page.entries.at(-1)!.result?.title ?? page.entries.at(-1)!.text)
          : ""}
      </span>
    </div>
  )
})
