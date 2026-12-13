import type { HistoryPage, TimelineEntry } from "@av/protocol"
import type { Fragment } from "./voice"

// These timings affect only the written conversation. Voice schedules agent
// requests and speech independently.
const callerPause = 2500
const avatarIdle = 650
type CallerTail = { end: number; space: boolean }

function missingSpace(end: number, next: Fragment) {
  // Deltas may be parts of a word. A resumed phrase after a thinking pause
  // sometimes lacks a leading space, unlike consecutive tokens.
  return next.start - end >= 650 && /^[\p{Cased_Letter}\p{N}]/u.test(next.text)
}

// The draft lives only in memory. An invalidation lets a following reader ask
// for the latest text without streaming transcript fragments into replay.
export class Transcript {
  private parts: Fragment[] = []
  private end = -Infinity
  private tail?: CallerTail
  private settle?: ReturnType<typeof setTimeout>
  private notify?: ReturnType<typeof setTimeout>
  constructor(
    private changed: () => void,
    private commit: (
      kind: "user" | "avatar",
      text: string,
      userJoin?: TimelineEntry["userJoin"],
    ) => void,
  ) {}
  get draft(): HistoryPage["draft"] {
    const first = this.parts[0]
    if (!first) return
    return {
      kind: first.user ? "user" : "avatar",
      text: this.text().slice(-4000),
      userJoin: this.userJoin(),
    }
  }
  private userJoin(): TimelineEntry["userJoin"] {
    const first = this.parts[0]
    if (!first?.user || !this.tail) return
    const gap = first.start - this.tail.end
    if (gap < 0 || gap > callerPause) return
    return this.tail.space || /^\s/.test(first.text) || missingSpace(this.tail.end, first) ? " " : ""
  }
  private text() {
    if (!this.parts[0].user)
      return this.parts
        .map((p) => p.text)
        .join("")
        .trim()
    let text = ""
    let end = this.parts[0].start
    for (const part of this.parts) {
      if (text && missingSpace(end, part)) text += " "
      text += part.text
      end = Math.max(end, part.end)
    }
    return text.replace(/\s+/gu, " ").trim()
  }
  add(fragment: Fragment) {
    const previous = this.parts.at(-1)
    const gap = fragment.start - this.end
    if (
      previous &&
      (previous.user !== fragment.user || (fragment.user ? gap > callerPause : gap >= 1800))
    )
      this.flush()
    this.parts.push(fragment)
    this.end = Math.max(this.end, fragment.end)
    if (previous && previous.start > fragment.start) this.parts.sort((a, b) => a.start - b.start)
    clearTimeout(this.settle)
    this.settle = setTimeout(() => this.publish(), fragment.user ? callerPause : avatarIdle)
    this.notify ??= setTimeout(() => {
      this.notify = undefined
      this.changed()
    }, 200)
    if (this.parts.length >= 256) this.publish()
  }
  // An idle timer or a delegation can save an entry before the next delta
  // arrives. Keep just the audio boundary to recognize a late continuation.
  publish() {
    const last = this.parts.at(-1)
    if (!last) return
    const text = this.text()
    const userJoin = this.userJoin()
    const end = this.end
    this.clear()
    if (last.user && text) this.tail = { end, space: /\s$/u.test(last.text) }
    for (let i = 0; i < text.length; i += 4000)
      this.commit(last.user ? "user" : "avatar", text.slice(i, i + 4000), i === 0 ? userJoin : undefined)
    if (!text) this.changed()
  }
  flush() {
    this.publish()
    this.tail = undefined
  }
  avatarStarted() {
    // Audio can precede the avatar's first transcript fragment.
    if (!this.parts.length || this.parts[0].user) this.flush()
  }
  clear() {
    clearTimeout(this.settle)
    clearTimeout(this.notify)
    this.notify = undefined
    this.parts = []
    this.end = -Infinity
    this.tail = undefined
  }
}
