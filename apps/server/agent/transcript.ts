import type { HistoryPage } from "@av/protocol"
import type { Fragment } from "./voice"

// The draft lives only in memory. An invalidation lets a following reader ask
// for the latest text without streaming transcript fragments into replay.
export class Transcript {
  private parts: Fragment[] = []
  private settle?: ReturnType<typeof setTimeout>
  private notify?: ReturnType<typeof setTimeout>
  constructor(
    private changed: () => void,
    private commit: (kind: "user" | "avatar", text: string) => void,
  ) {}
  get draft(): HistoryPage["draft"] {
    const first = this.parts[0]
    if (!first) return
    return {
      kind: first.user ? "user" : "avatar",
      text: this.text().slice(-4000),
    }
  }
  private text() {
    return this.parts
      .slice()
      .sort((a, b) => a.start - b.start)
      .map((p) => p.text)
      .join("")
      .trim()
  }
  add(fragment: Fragment) {
    const previous = this.parts.at(-1)
    if (previous && (previous.user !== fragment.user || fragment.start - previous.end >= 1800))
      this.flush()
    this.parts.push(fragment)
    clearTimeout(this.settle)
    this.settle = setTimeout(() => this.flush(), 650)
    this.notify ??= setTimeout(() => {
      this.notify = undefined
      this.changed()
    }, 200)
    if (this.parts.length >= 256) this.flush()
  }
  flush() {
    if (!this.parts.length) return
    const text = this.text()
    const user = this.parts[0].user
    this.clear()
    for (let i = 0; i < text.length; i += 4000)
      this.commit(user ? "user" : "avatar", text.slice(i, i + 4000))
    if (!text) this.changed()
  }
  clear() {
    clearTimeout(this.settle)
    clearTimeout(this.notify)
    this.notify = undefined
    this.parts = []
  }
}
