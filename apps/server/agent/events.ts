import type { Message, Update } from "@av/protocol"

export class Events {
  generation = 1
  seq = 0
  private bytes = 0
  private retained: { seq: number; line: Uint8Array }[] = []
  private reader?: ReadableStreamDefaultController<Uint8Array>
  private grace?: ReturnType<typeof setTimeout>
  private beat?: ReturnType<typeof setInterval>
  get connected() {
    return !!this.reader
  }
  constructor(private lost: () => void) {
    this.wait()
  }
  private wait() {
    this.grace = setTimeout(this.lost, 10000)
  }
  private disconnect() {
    clearInterval(this.beat)
    this.reader = undefined
    this.wait()
  }
  clear() {
    this.generation++
    this.bytes = 0
    this.retained = []
    this.emit({ type: "results.cleared", payload: {} })
  }
  emit(event: Message) {
    const seq = ++this.seq
    const line = new TextEncoder().encode(
      JSON.stringify({ ...event, generation: this.generation, seq }) + "\n",
    )
    if (line.length > 65536) throw Error("Event exceeds limit")
    this.retained.push({ seq, line })
    this.bytes += line.length
    while (this.bytes > 524288 || this.retained.length > 128)
      this.bytes -= this.retained.shift()!.line.length
    if (this.reader) {
      if ((this.reader.desiredSize ?? 0) < 0) {
        this.reader.close()
        this.disconnect()
      } else this.reader.enqueue(line)
    }
  }
  open(after: number, generation: number, snapshot: () => Update[]) {
    clearTimeout(this.grace)
    const stream = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          this.reader = controller
          const first = this.retained[0]?.seq ?? this.seq + 1
          if (generation !== this.generation || after < first - 1 || after > this.seq) {
            this.emit({ type: "snapshot.begin", payload: {} })
            for (const payload of snapshot()) this.emit({ type: "snapshot.item", payload })
            this.emit({ type: "snapshot.end", payload: {} })
          } else for (const item of this.retained) if (item.seq > after) controller.enqueue(item.line)
          this.emit({ type: "heartbeat", payload: {} })
          this.beat = setInterval(() => this.emit({ type: "heartbeat", payload: {} }), 3000)
        },
        cancel: () => this.disconnect(),
      },
      new ByteLengthQueuingStrategy({ highWaterMark: 1048576 }),
    )
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      },
    })
  }
  close() {
    clearTimeout(this.grace)
    clearInterval(this.beat)
    this.reader?.close()
    this.reader = undefined
    this.retained = []
  }
}
