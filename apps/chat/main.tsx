import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import {
  AudioLines,
  ArrowUpRight,
  Captions,
  Check,
  ChevronRight,
  FileUp,
  Info,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneOff,
  Play,
  Settings2,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react"
import { decode, MAX_ARCHIVE, type Avatar } from "@av/avatar-format"
import { type Viewer, Stage, Header, Modal, Credits, message } from "@av/ui"
import { Player, clips, type Cue } from "@av/audio"
import {
  voiceName,
  capabilities,
  type Capabilities,
  type LiveVoice,
  type SpeechEagerness,
} from "@av/protocol"
import { Call, type Caption } from "./live"
import type { Sharing } from "./sharing"
import { SharingControls } from "./sharing-controls"
import { useVoicePreference, VoicePicker } from "./voice"
import { useVoicePreview } from "./preview"
import { AgentClient, discover, type View } from "./agent-client"
import { Console, Example } from "./console"
import { AgentPicker, Disclosure, initialPreferences } from "./agent-settings"
import type { AgentSetup, SessionMode, Command } from "@av/protocol"
import { MicrophoneDiagnostics } from "./diagnostics"
import "./chat.css"
function Chat() {
  const [avatar, show] = useState<Avatar>(),
    [error, fail] = useState(""),
    [status, statusOf] = useState("Preview")
  const [cap, configure] = useState<Capabilities>({ lookaheadMs: 80, liveAvailable: false })
  const voice = useVoicePreference(cap)
  const [currentVoice, setCurrentVoice] = useState<LiveVoice | null>()
  const [currentTiming, setCurrentTiming] = useState<SpeechEagerness>()
  const [sharing, setSharing] = useState<Sharing>()
  const [retryAudio, setRetryAudio] = useState(false)
  const [active, activate] = useState<number | null>(null),
    [live, toggle] = useState(false),
    [muted, mute] = useState(false)
  const [degraded, setDegraded] = useState(false)
  const [volume, volumeTo] = useState(0.8),
    [cc, captions] = useState(false),
    [modal, dialog] = useState(""),
    [fixed, freeze] = useState(false)
  const [history, transcribe] = useState<Caption[]>([]),
    [progress, tick] = useState(0),
    [ready, mark] = useState(false)
  const player = useRef<Player | null>(null),
    view = useRef<Viewer>(null),
    input = useRef<HTMLInputElement>(null)
  const call = useRef<Call | null>(null),
    latest = useRef(0),
    log = useRef<HTMLDivElement>(null)
  const playing = active !== null
  const sample = useVoicePreview(view, voice.selected ?? cap.defaultVoice, volume, cap.lookaheadMs)
  const agent = useRef<AgentClient | null>(null)
  const [settingsData, configureAgent] = useState<AgentSetup>()
  const [preferences, edit] = useState(initialPreferences)
  const [conversation, display] = useState<View>()
  const [open, expand] = useState(true),
    [unread, count] = useState(0)
  const expanded = useRef(true)
  const generation = useRef(0)
  const selected = preferences.enabled ? settingsData?.agent : null
  function prepare(mode: SessionMode) {
    if (agent.current || !selected || playing) return
    sample.stop()
    fail("")
    latest.current++
    count(0)
    generation.current = 0
    expand((expanded.current = window.innerWidth > 850 || mode === "text"))
    const client = new AgentClient(
      mode,
      (next, received) => {
        if (agent.current !== client) return
        display(next)
        if (next.epoch !== generation.current) {
          generation.current = next.epoch
          transcribe([])
        }
        if (!next.latest && !next.card) count(0)
        if (received && !expanded.current) count((n) => n + 1)
      },
      (reason) => {
        if (agent.current === client) end(reason)
      },
      (ok) => {
        if (agent.current !== client) return
        call.current?.gate(ok)
        if (!ok && call.current) mute(true)
      },
    )
    agent.current = client
    display(client.view)
    void client.start(preferences)
  }
  const send = useRef((c: Command) => agent.current?.command(c) ?? Promise.resolve(false)).current
  function end(reason = "") {
    setRetryAudio(!!reason && !!call.current?.canRetryAudio)
    setSharing(undefined)
    setCurrentTiming(undefined)
    agent.current?.end()
    agent.current = null
    display(undefined)

    sample.stop()
    player.current?.dispose()
    player.current = null
    call.current?.close()
    call.current = null
    setCurrentVoice(undefined)
    statusOf("Preview")
    activate(null)
    tick(0)
    mute(false)
    setDegraded(false)
    transcribe([])
    fail(reason)
  }
  async function load(file?: File) {
    if (player.current || agent.current) return
    sample.stop()
    const id = ++latest.current
    try {
      if (file && file.size > MAX_ARCHIVE) throw Error("SIZE")
      const bytes = file ? await file.arrayBuffer() : await (await fetch("/mira.avatar")).arrayBuffer()
      const rig = await decode(new Uint8Array(bytes))
      if (id !== latest.current || player.current) return
      // Keep the current rig and its credits together until the next scene can draw.
      if (view.current?.runtime()) {
        await view.current.replace(rig, () => id === latest.current && !player.current)
      }
      mark(false)
      show(rig)
      fail("")
    } catch (e) {
      if (id === latest.current && !player.current) fail(message(e))
    }
  }
  function settings() {
    fetch("/api/v1/capabilities?live=2", { signal: AbortSignal.timeout(2000) })
      .then((r) => r.json())
      .then((v) => configure(capabilities.parse(v)))
      .catch(() => configure({ lookaheadMs: 80, liveAvailable: false }))
  }
  useEffect(() => {
    void load()
    settings()
    void discover()
      .then((data) => {
        configureAgent(data)
        edit({ ...initialPreferences, enabled: data.selectAgent, prompt: data.defaultPrompt })
      })
      .catch(() => {})
    const leave = () => end()
    window.addEventListener("pagehide", leave)
    return () => {
      window.removeEventListener("pagehide", leave)
      end()
    }
  }, [])
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      const p = player.current
      if (p && p.duration) tick(p.elapsed / p.duration)
      call.current?.flush()
    }, 75)
    return () => clearInterval(id)
  }, [playing])
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [history])
  async function start(index: number, audioOnly = false) {
    const rt = view.current?.runtime()
    if (!rt || !ready || (live && !cap.liveAvailable)) return
    latest.current++
    end()
    if (index < 0 && selected) prepare("live")
    activate(index)
    const override = cap.defaultVoice === undefined ? undefined : voice.selected
    const timing = cap.speechEagerness ? voice.timing : undefined
    if (index < 0) {
      setCurrentVoice(override ?? cap.defaultVoice ?? null)
      setCurrentTiming(timing)
    }
    statusOf(live ? "Connecting" : "Preparing")
    try {
      const p = new Player(
        rt,
        cap.lookaheadMs,
        (s: Cue) => {
          if (p !== player.current) return
          if (call.current) call.current.cue(s)
          else statusOf(s === "Speaking" ? "Speaking" : "Playing")
        },
        () => {
          if (player.current === p) end()
        },
        setDegraded,
      )
      player.current = p
      try {
        await p.init()
        if (p.closed) return
        p.setVolume(volume)
        if (index < 0) {
          // Initialize audio on the click, and open the mic only once the agent is connected.
          if (agent.current && (!(await agent.current.ready) || p.closed)) return
          const session = (call.current = new Call(
            p,
            (c) =>
              transcribe((prev) => {
                const last = prev.at(-1)
                if (agent.current)
                  return [{ ...c, line: ((last?.who === c.who ? last.line : "") + c.line).slice(-2000) }]
                return last?.who === c.who
                  ? [...prev.slice(-29, -1), { ...last, line: (last.line + c.line).slice(-2000) }]
                  : [...prev.slice(-29), c]
              }),
            statusOf,
            (reason) => {
              if (p === player.current) end(reason)
            },
            () => {
              mute(true)
              fail("Could not resume input. Please try again.")
            },
            (state) => {
              if (p === player.current) setSharing(state)
            },
            agent.current ?? undefined,
          ))
          await session.start(
            override,
            timing === "medium" ? undefined : timing,
            !audioOnly && cap.videoInput,
          )
        } else await p.play(index)
      } catch (e) {
        if (p === player.current)
          end(
            index < 0
              ? e instanceof DOMException && e.name === "NotAllowedError"
                ? message(e)
                : "Could not connect. Check the broker, model, voice and microphone."
              : "Unable to play this clip. Check audio worklet support.",
          )
      }
    } catch {
      end("Audio is unavailable in this browser.")
    }
  }
  const current = active !== null && active >= 0 ? clips[active] : undefined
  const caption = current
    ? current.answer
        .split(" ")
        .slice(0, Math.ceil(current.answer.split(" ").length * progress))
        .join(" ")
    : history.at(-1)?.line
  const expression = new Float32Array(avatar?.controls.presets.Listening ?? [])
  if (avatar && status === "Replying")
    expression[avatar.controls.channels.findIndex((c) => c.id === "smile")] = 0.2
  if (avatar && !playing) expression[avatar.controls.channels.findIndex((c) => c.id === "smile")] = 0.38
  const changeVolume = (value: number) => {
    volumeTo(value)
    player.current?.setVolume(value)
  }
  const voicePicker = (
    <VoicePicker
      cap={cap}
      current={currentVoice}
      currentTiming={currentTiming}
      sample={sample}
      ready={ready && !playing}
      {...voice}
    />
  )
  const picker = settingsData?.agent ? (
    <AgentPicker
      setup={settingsData}
      value={preferences}
      update={edit}
      disabled={playing || !!conversation}
    />
  ) : null
  const textOnly = conversation?.mode === "text"
  return (
    <>
      <Header title="Avatar Chat">
        <input
          aria-label="Avatar file"
          ref={input}
          hidden
          type="file"
          accept=".avatar"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void load(f)
            e.target.value = ""
          }}
        />
        <button
          className="btn"
          disabled={playing || !!conversation}
          onClick={() => input.current?.click()}
        >
          <FileUp size={17} />
          Load avatar
        </button>
        <button className="icon btn" aria-label="Settings" onClick={() => dialog("Settings")}>
          <Settings2 size={19} />
        </button>
      </Header>
      <main
        className="shell chat"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (!playing && e.dataTransfer.files[0]) void load(e.dataTransfer.files[0])
        }}
      >
        {degraded && (
          <div role="status" className="alert">
            Automatic interruption unavailable. Use Stop speaking to interrupt.
          </div>
        )}
        {error && (
          <div role="alert" className="alert">
            {error}
            {retryAudio && live && !playing && (
              <button className="btn" onClick={() => start(-1, true)}>
                Retry with audio only
              </button>
            )}
            <button aria-label="Dismiss error" onClick={() => fail("")}>
              <X size={17} />
            </button>
          </div>
        )}
        <div className={"layout" + (conversation ? (open ? " with-console" : " collapsed") : "")}>
          <div className="call-view">
            {avatar ? (
              <Stage
                ref={view}
                avatar={avatar}
                player={sample.phase === "idle" ? player : sample.player}
                options={{ expression, fixed, tilt: status === "Listening" ? 0.045 : -0.025 }}
                onReady={() => mark(true)}
                lost={() => {
                  mark(false)
                  end("3D view disconnected.")
                }}
              >
                <div className="badge glass" role="status">
                  <i className={playing ? "active" : ""} />
                  {status}
                </div>
                <div className="identity">
                  <h1>{avatar.name}</h1>
                  <span>AI avatar</span>
                  <button aria-label="Avatar credits" onClick={() => dialog("About this avatar")}>
                    <Info size={16} />
                  </button>
                </div>
                {cc && caption && <div className="subtitles">{caption.slice(-155)}</div>}
                <div className="toolbar" hidden={textOnly}>
                  {live ? (
                    <button
                      className="round"
                      disabled={
                        !playing || status === "Connecting" || (!!conversation && !conversation.online)
                      }
                      aria-label={muted ? "Unmute" : "Mute"}
                      aria-pressed={muted}
                      onClick={() => {
                        call.current?.setMute(!muted)
                        mute(!muted)
                      }}
                    >
                      {muted ? <MicOff /> : <Mic />}
                    </button>
                  ) : (
                    <button
                      aria-label={volume ? "Silence audio" : "Enable audio"}
                      className="round"
                      onClick={() => changeVolume(volume ? 0 : 0.8)}
                    >
                      {volume ? <Volume2 /> : <VolumeX />}
                    </button>
                  )}
                  <button
                    className={"pill " + (playing ? "stop" : "")}
                    disabled={
                      !playing &&
                      (!ready ||
                        (live && !cap.liveAvailable) ||
                        (!!conversation && (!conversation.ready || !conversation.online)))
                    }
                    onClick={() => (playing ? end() : start(live ? -1 : 0))}
                  >
                    {playing ? (
                      live ? (
                        <PhoneOff />
                      ) : (
                        <Square fill="currentColor" />
                      )
                    ) : live ? (
                      <Phone />
                    ) : (
                      <Play fill="currentColor" />
                    )}
                    {playing ? (live ? "End call" : "Stop demo") : live ? "Start call" : "Play demo"}
                  </button>
                  <button
                    className="round"
                    aria-label="Captions"
                    aria-pressed={cc}
                    onClick={() => captions(!cc)}
                  >
                    <Captions />
                  </button>
                </div>
                {playing && live && (
                  <button
                    className="interrupt glass"
                    onClick={() => {
                      if (conversation) void send({ type: "speech.stop" })
                      player.current?.interrupt()
                      statusOf("Listening")
                    }}
                  >
                    <Pause size={15} />
                    Stop speaking
                  </button>
                )}
              </Stage>
            ) : (
              <div className="stage center">
                {error ? (
                  <button className="btn" onClick={() => load()}>
                    Reload Mira
                  </button>
                ) : (
                  <LoaderCircle className="spin" />
                )}
              </div>
            )}
            {sharing && call.current?.video && (
              <SharingControls input={call.current.video} state={sharing} muted={muted} />
            )}
          </div>
          {conversation && selected ? (
            <Console
              profile={selected}
              view={conversation}
              reader={agent.current!.history}
              send={send}
              open={open}
              unread={unread}
              calling={playing}
              end={() => end()}
              interrupt={() => {
                if (status === "Speaking") player.current?.interrupt()
              }}
              toggle={() => {
                expand((expanded.current = !open))
                count(0)
              }}
            />
          ) : (
            <section className={"side" + (selected && live ? " agent-setup" : "")}>
              <div className="row">
                <h2>
                  <MessageCircle size={21} />
                  Conversation
                </h2>
              </div>
              <div className="seg">
                {["Demo", "Live call"].map((s, i) => (
                  <button
                    key={s}
                    onClick={() => {
                      end()
                      toggle(!!i)
                      if (i) settings()
                    }}
                    aria-pressed={live === !!i}
                  >
                    {i ? <Mic size={16} /> : <Play size={16} />} {s}
                  </button>
                ))}
              </div>
              {!live ? (
                <div className="choices">
                  <h3>Try a question</h3>
                  <p>Choose a prompt to hear {avatar?.name ?? "the avatar"} respond.</p>
                  {clips.slice(0, 3).map((clip, i) => (
                    <button
                      className={"question " + (i === active ? "selected" : "")}
                      key={clip.question}
                      disabled={!ready}
                      onClick={() => (active === i ? end() : start(i))}
                    >
                      {i === active ? <AudioLines size={18} /> : <span>0{i + 1}</span>}
                      {clip.question}
                      {i === active ? <Square size={15} /> : <ArrowUpRight size={17} />}
                      <b style={{ width: active === i ? 100 * progress + "%" : 0 }} />
                    </button>
                  ))}
                  {current && <p className="answer">{caption}</p>}
                  <Example />
                </div>
              ) : selected ? (
                <>
                  <div className="choices options">
                    {picker}
                    <details
                      className="voice-details"
                      onToggle={(e) => {
                        if (!e.currentTarget.open) sample.stop()
                      }}
                    >
                      <summary>
                        Voice ·{" "}
                        {voice.selected
                          ? voiceName(voice.selected)
                          : cap.defaultVoice
                            ? "Default · " + voiceName(cap.defaultVoice)
                            : "Default"}
                      </summary>
                      {voicePicker}
                    </details>
                  </div>
                  <Disclosure ask={() => prepare("text")} />
                </>
              ) : (
                <div className="choices">
                  <h3>
                    {playing
                      ? "Voice session"
                      : cap.liveAvailable
                        ? "Ready to call"
                        : "Set up live calls"}
                  </h3>
                  <p>
                    OpenAI receives your microphone audio. Your avatar renders locally.{" "}
                    {cap.videoInput &&
                      (playing
                        ? "Muting the microphone only stops audio input."
                        : "Camera and screen sharing start off.")}
                  </p>
                  {voicePicker}
                  {picker}
                  {!cap.liveAvailable ? (
                    <>
                      <p>Start the Bun broker with an OpenAI key to enable GPT-Live.</p>
                      <button className="link" onClick={() => dialog("Voice setup")}>
                        Connection details <ChevronRight size={16} />
                      </button>
                    </>
                  ) : null}
                  <div ref={log} className="transcript">
                    {cc &&
                      history.map((item, i) => (
                        <p key={i}>
                          <strong>{item.who === "user" ? "You" : avatar?.name}</strong> {item.line}
                        </p>
                      ))}
                  </div>
                </div>
              )}
              <div className="volume">
                <Volume2 size={18} />
                <input
                  aria-label="Volume"
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={volume}
                  onChange={(e) => changeVolume(+e.target.value)}
                />
                <output>{Math.round(volume * 100)}%</output>
              </div>
            </section>
          )}
        </div>
        <footer>
          <span>
            <LockKeyhole size={15} />
            {live ? "Your avatar renders locally" : "Local demo · No microphone required"}
          </span>
          <button className="link" onClick={() => dialog("About this avatar")}>
            Avatar details <ChevronRight size={16} />
          </button>
        </footer>
      </main>
      {modal && (
        <Modal
          title={modal}
          close={() => {
            sample.stop()
            dialog("")
          }}
        >
          {modal === "Settings" ? (
            <>
              {playing && live && player.current && <MicrophoneDiagnostics player={player.current} />}
              {voicePicker}
              {picker ?? (
                <p>Agents need a local broker with an OpenAI key and an enabled agent model.</p>
              )}
              {!live && <p className="demo-voice">The demo uses prerecorded audio.</p>}
              <label className="check">
                <input type="checkbox" checked={fixed} onChange={(e) => freeze(e.target.checked)} />
                Fixed framing and reduced motion
              </label>
              <label className="check">
                <input type="checkbox" checked={cc} onChange={(e) => captions(e.target.checked)} />
                Show captions
              </label>
              <button
                className="btn"
                onClick={() => {
                  sample.stop()
                  view.current?.reset()
                  dialog("")
                }}
              >
                <Check size={17} />
                Reset camera
              </button>
              <button
                className="link"
                onClick={() => {
                  sample.stop()
                  dialog("Voice setup")
                }}
              >
                Voice setup <ChevronRight size={16} />
              </button>
            </>
          ) : modal === "Voice setup" ? (
            <>
              <p>
                Start <code>bun run dev:server</code> on this machine. Configure OPENAI_API_KEY in the
                server environment, in its working directory’s .env or in the per-user config.toml.
              </p>
              <p>
                OpenAI charges for active audio, with a higher rate while sharing video. Agent and tool
                usage is billed separately.{" "}
                <a
                  href="https://developers.openai.com/api/docs/models/gpt-live-1.2"
                  target="_blank"
                  rel="noreferrer"
                >
                  Live pricing
                </a>
              </p>
              <p>
                OpenAI receives your voice and any camera or screen view you share. A screen can reveal
                an avatar, notifications and other windows. Muting the microphone keeps video on. Stop
                sharing to prevent new frames. Earlier views can remain in the conversation. End the call
                for fresh context. Spoken descriptions may appear in transcripts and saved agent history.
              </p>
              <button
                className="btn"
                onClick={() => {
                  settings()
                  dialog("")
                }}
              >
                Refresh connection
              </button>
            </>
          ) : (
            avatar && (
              <>
                <Credits avatar={avatar} />
                <button
                  className="btn"
                  disabled={playing || !!conversation}
                  onClick={() => {
                    void load()
                    dialog("")
                  }}
                >
                  Restore demo avatar
                </button>
              </>
            )
          )}
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById("root")!).render(<Chat />)
