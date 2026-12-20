export type Source = "camera" | "screen"
export type Sharing = {
  source?: Source
  track?: MediaStreamTrack
  busy: boolean
  notice: string
}

export function canOfferVideo() {
  return (
    typeof RTCRtpSender !== "undefined" &&
    RTCRtpSender.getCapabilities?.("video")?.codecs.some(
      (c) => c.mimeType.toLowerCase() === "video/h264",
    )
  )
}

// One sender per call. Releasing a device is synchronous even when a picker,
// an earlier sender change or a provider acknowledgement is still pending.
export class VideoInput {
  private ready = false
  private generation = 0
  private picking = false
  private replacing = Promise.resolve()
  private track?: MediaStreamTrack
  private source?: Source
  private notice = ""
  private updateId?: string
  private timeout?: ReturnType<typeof setTimeout>

  constructor(
    private sender: RTCRtpSender,
    private channel: RTCDataChannel,
    private changed: (state?: Sharing) => void,
  ) {}

  private publish() {
    this.changed(
      this.ready
        ? {
            source: this.source,
            track: this.source ? this.track : undefined,
            busy: this.picking,
            notice: this.notice,
          }
        : undefined,
    )
  }

  gate(open: boolean) {
    if (open === this.ready) return
    this.ready = open
    if (!open) this.stop()
    else this.publish()
  }

  private context(source?: Source) {
    clearTimeout(this.timeout)
    const event_id = "view_" + crypto.randomUUID()
    this.updateId = event_id
    try {
      this.channel.send(
        JSON.stringify({
          type: "session.thinking.append",
          event_id,
          delegation_id: null,
          content: source
            ? "The caller is sharing their " + source + ". Use the new view."
            : "Sharing stopped. There is no live view. Treat earlier views as history.",
        }),
      )
      this.timeout = setTimeout(() => this.acknowledge(event_id, false), 5000)
    } catch {
      this.acknowledge(event_id, false)
    }
  }

  acknowledge(id: string, success: boolean) {
    if (id !== this.updateId) return
    clearTimeout(this.timeout)
    this.updateId = undefined
    if (success) return
    this.notice = "Live did not confirm the sharing update and may refer to an earlier view."
    this.publish()
  }

  async share(source: Source) {
    if (!this.ready || this.picking || this.track) return
    const generation = ++this.generation
    this.picking = true
    this.notice = ""
    this.publish()
    try {
      const constraints = { video: true, audio: false }
      const stream = await (source === "camera"
        ? navigator.mediaDevices.getUserMedia(constraints)
        : navigator.mediaDevices.getDisplayMedia(constraints))
      const [track] = stream.getVideoTracks()
      for (const t of stream.getTracks()) {
        if (generation !== this.generation || t !== track) t.stop()
      }
      if (generation !== this.generation) return
      if (!track || track.readyState !== "live") throw Error("NO_VIDEO")
      this.track = track
      track.onended = () => {
        if (this.track === track) this.stop("Sharing ended.")
      }
      await this.replace(track)
      if (generation !== this.generation) return
      if (track.readyState !== "live") return this.stop("Sharing ended.")
      this.source = source
      this.context(source)
    } catch {
      if (generation === this.generation)
        this.stop("Could not share the " + source + ". You can keep talking.")
    } finally {
      this.picking = false
      this.publish()
    }
  }

  private replace(track: MediaStreamTrack | null) {
    const next = this.replacing.then(() => {
      if (!track || track === this.track) return this.sender.replaceTrack(track)
    })
    // A failed attachment must not block detachment or the next explicit share.
    this.replacing = next.catch(() => {})
    return next
  }

  stop(notice = "") {
    this.generation++
    this.notice = notice
    if (this.track) {
      this.track.onended = null
      this.track.stop()
      this.track = undefined
      void this.replace(null).catch(() => {})
    }
    if (this.source) {
      this.source = undefined
      this.context()
    }
    this.publish()
  }

  close() {
    this.ready = false
    this.source = undefined
    this.stop()
    clearTimeout(this.timeout)
    this.updateId = undefined
  }
}
