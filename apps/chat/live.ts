import { answer, validOfferSdp, type LiveVoice, type SpeechEagerness } from "@av/protocol"
import type { Player } from "@av/audio"
import { canOfferVideo, type Sharing, VideoInput } from "./sharing"
export type Caption = { who: "user" | "avatar"; line: string }
type Event = {
  type: string
  delta?: string
  event_id?: string
  client_event_id?: string
  error?: { client_event_id?: string }
  start_ms?: number
  end_ms?: number
}
import type { AgentClient } from "./agent-client"
export class Call {
  private channelReady = false
  private controller = new AbortController()
  private pc?: RTCPeerConnection
  private events?: RTCDataChannel
  private track?: MediaStreamTrack
  private started = false
  private videoSetup = false
  video?: VideoInput
  get canRetryAudio() {
    return this.videoSetup
  }
  private muted = false
  private mutedId = ""
  private muteTimer?: ReturnType<typeof setTimeout>
  private recovery?: ReturnType<typeof setTimeout>
  private transition?: ReturnType<typeof setTimeout>
  private readyTimer?: ReturnType<typeof setTimeout>
  private seen = new Set<string>()
  private suppressed = true
  private pending: Event[] = []
  private cutoff = 0
  private max = 0
  private afterCut = false
  constructor(
    private player: Player,
    private onCaption: (c: Caption) => void,
    private onState: (s: string) => void,
    private end: (reason: string) => void,
    private muteFailure: () => void,
    private onSharing: (state?: Sharing) => void,
    private agent?: AgentClient,
  ) {}
  private send(type: string, event_id?: string) {
    if (this.events?.readyState === "open") this.events.send(JSON.stringify({ type, event_id }))
  }
  async start(voice?: LiveVoice, speechEagerness?: SpeechEagerness, videoInput = false) {
    const signal = this.controller.signal
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    })
    const track = stream.getAudioTracks()[0]
    if (!track) throw Error("MICROPHONE")
    if (signal.aborted) {
      track.stop()
      return
    }
    this.track = track
    track.enabled = false
    track.onended = () => {
      if (!signal.aborted) this.end("Your microphone disconnected.")
    }
    const pc = (this.pc = new RTCPeerConnection())
    pc.addTrack(track, stream)
    this.player.connect(track, true)
    pc.ontrack = ({ track }) => {
      if (track.kind === "audio" && !signal.aborted) this.player.connect(track)
    }
    pc.onconnectionstatechange = () => {
      if (["failed", "disconnected", "closed"].includes(pc.connectionState) && !signal.aborted)
        this.end("Connection lost. Start a new call to reconnect.")
    }
    const events = (this.events = pc.createDataChannel("oai-events"))
    events.onmessage = (e) => {
      try {
        this.event(JSON.parse(e.data))
      } catch {
        this.end("Could not read the voice session.")
      }
    }
    events.onclose = () => {
      if (!signal.aborted) this.end("The session ended.")
    }
    this.readyTimer = setTimeout(() => this.end("Voice connection timed out."), 22000)
    let video: RTCRtpTransceiver | undefined
    if (videoInput && canOfferVideo()) {
      this.videoSetup = true
      video = pc.addTransceiver("video", { direction: "sendonly" })
    }
    let offer = await pc.createOffer()
    if (video && !validOfferSdp(offer.sdp ?? "", true)) {
      video.stop()
      video = undefined
      this.videoSetup = false
      offer = await pc.createOffer()
    }
    await pc.setLocalDescription(offer)
    if (pc.iceGatheringState !== "complete")
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("TIMEOUT")), 6000)
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") {
            clearTimeout(timer)
            resolve()
          }
        }
      })
    if (signal.aborted) return
    const input = { offerSdp: pc.localDescription!.sdp, voice, speechEagerness }
    const res = this.agent
      ? await this.agent.offer(input)
      : await fetch("/api/v1/live/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
          signal,
        })
    if (!res.ok) throw Error("SESSION")
    const { answerSdp } = answer.parse(await res.json())
    await pc.setRemoteDescription({ sdp: answerSdp, type: "answer" })
    if (!signal.aborted && video?.currentDirection === "sendonly") {
      this.video = new VideoInput(video.sender, events, this.onSharing)
      this.video.gate(this.started && (!this.agent || this.channelReady))
    }
  }
  gate(open: boolean) {
    this.channelReady = open
    if (!open) {
      this.video?.gate(false)
      this.setMute(true)
      return
    }
    if (this.started) this.enable()
  }
  private enable() {
    if (this.agent && !this.channelReady) return
    this.videoSetup = false
    clearTimeout(this.readyTimer)
    this.track!.enabled = !this.muted
    this.video?.gate(true)
    this.onState("Listening")
  }
  private event(e: Event) {
    if (this.controller.signal.aborted) return
    if (e.event_id && this.seen.has(e.event_id)) return
    if (e.event_id) this.seen.add(e.event_id)
    if (this.seen.size > 1024) this.seen.delete(this.seen.values().next().value!)
    switch (e.type) {
      case "session.started":
        this.started = true
        this.enable()
        break
      case "session.thinking.appended":
        if (e.client_event_id) this.video?.acknowledge(e.client_event_id, true)
        break
      case "error":
      case "session.closed": {
        const id = e.error?.client_event_id ?? e.client_event_id
        if (e.type === "error" && id?.startsWith("view_")) {
          this.video?.acknowledge(id, false)
          break
        }
        this.end("Voice session closed. You can try again.")
        break
      }
      case "session.input_audio.muted":
      case "session.input_audio.unmuted":
        if (e.client_event_id === this.mutedId) {
          clearTimeout(this.muteTimer)
          if ((!this.agent || this.channelReady) && !this.muted && e.type.endsWith(".unmuted")) {
            this.track!.enabled = true
            this.player.mute(false)
          }
        }
        break
      case "session.input_transcript.delta":
      case "session.output_transcript.delta": {
        const user = e.type.includes("input_")
        this.max = Math.max(this.max, e.end_ms ?? 0)
        if (!e.delta || (user && this.muted)) break
        if (user) this.onCaption({ who: "user", line: e.delta })
        else if (!this.afterCut && (e.start_ms ?? 0) >= this.cutoff) {
          this.pending.push(e)
          if (this.pending.length > 40) this.pending.shift()
        }
        break
      }
    }
  }
  cue(state: string) {
    this.agent?.activity({
      ...(state === "Interrupted" ? {} : { user: state === "Listening" }),
      speaker: state === "Speaking",
    })
    clearTimeout(this.transition)
    if (state === "Interrupted") {
      clearTimeout(this.recovery)
      this.recovery = setTimeout(
        () =>
          this.end(
            "I could not separate the next reply from the interrupted one. Start a fresh session and repeat your question.",
          ),
        15000,
      )
      this.afterCut = true
      this.cutoff = this.max
      this.pending = []
      this.suppressed = true
    }
    if (state === "Speaking") {
      this.suppressed = false
      if (this.afterCut) {
        clearTimeout(this.recovery)
        this.cutoff = this.max
        this.afterCut = false
        this.onState("Replying")
        this.transition = setTimeout(() => this.onState("Speaking"), 300)
        return
      }
    }
    if (state === "Idle" || state === "Listening" || state === "Thinking") {
      this.suppressed = true
      this.pending = []
    }
    this.onState(state)
  }
  flush() {
    if (!this.suppressed && this.player.cursor !== null)
      for (const e of this.pending.splice(0)) this.onCaption({ who: "avatar", line: e.delta! })
  }
  setMute(on: boolean) {
    if (!on && this.agent && !this.channelReady) return
    this.agent?.activity({ muted: on, user: false })
    this.muted = on
    if (this.track) this.track.enabled = false
    this.player.mute(true)
    if (!this.started) return
    clearTimeout(this.muteTimer)
    this.mutedId = crypto.randomUUID()
    this.send(on ? "session.input_audio.mute" : "session.input_audio.unmute", this.mutedId)
    if (!on)
      this.muteTimer = setTimeout(() => {
        this.muted = true
        this.muteFailure()
      }, 3000)
  }
  close() {
    if (this.controller.signal.aborted) return
    this.controller.abort()
    this.video?.close()
    clearTimeout(this.recovery)
    clearTimeout(this.transition)
    clearTimeout(this.readyTimer)
    clearTimeout(this.muteTimer)
    if (this.track) {
      this.track.enabled = false
      if (this.agent) this.track.stop()
    }
    const cleanup = () => {
      this.track?.stop()
      this.pc?.close()
      this.pending = []
      this.seen.clear()
    }
    if ((this.agent?.view.attached && this.agent.view.online) || this.events?.readyState !== "open") {
      cleanup()
      return
    }
    const timer = setTimeout(cleanup, 2000)
    this.events.onmessage = (e) => {
      try {
        if (JSON.parse(e.data).type !== "session.closed") return
      } catch {
        return
      }
      clearTimeout(timer)
      cleanup()
    }
    this.send("session.close")
  }
}
