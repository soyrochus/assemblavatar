import { memo, useState, type ReactNode } from "react"
import { Copy, BookOpen } from "lucide-react"
import { blocks, type Command, type WebReference, type VerifiedResult } from "@av/protocol"

type Token = ReturnType<typeof blocks>[number]
const feedLabels = {
  "oai-weather": "Weather feed via OpenAI",
  "oai-sports": "Sports feed via OpenAI",
  "oai-finance": "Finance feed via OpenAI",
}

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
        const ref = web.find((r) => "url" in r && r.url === t.href)
        if (!ref || !("url" in ref)) {
          // Feed citations may contain internal handles or guessed URLs.
          return <span key={i}>{web.some((r) => "feed" in r) ? t.text : t.raw}</span>
        }
        return (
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
      {result.web?.map((w) =>
        "feed" in w ? (
          <div className="evidence" key={w.feed}>
            {feedLabels[w.feed]}
          </div>
        ) : null,
      )}
    </div>
  )
})
export function Evidence({ result }: { result: Pick<VerifiedResult, "web" | "sources"> }) {
  return (
    <div className="references">
      {!!result.web?.length && (
        <div className="evidence">
          <strong>Web sources</strong>
          {result.web.map((w) =>
            "feed" in w ? (
              <span key={w.feed}>{feedLabels[w.feed]}</span>
            ) : (
              <a
                key={w.url}
                href={w.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                {w.title} · {new URL(w.url).hostname}
              </a>
            ),
          )}
        </div>
      )}
      {!!result.sources.length && (
        <div className="evidence">
          <strong>Sources</strong>
          {result.sources.map((s) => {
            const label = s.label + " · " + s.revision + " · lines " + s.firstLine + "–" + s.lastLine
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
}
export function Example() {
  return (
    <details className="example">
      <summary>Example console · offline</summary>
      <h3>Can I use just one photo?</h3>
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
