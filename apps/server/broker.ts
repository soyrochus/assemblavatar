import { offer, answer, liveVoice } from "@av/protocol"
import type { Config } from "@av/config"
export function broker(
  { values: v }: Config,
  upstream: typeof fetch | ((url: string, init: RequestInit) => Promise<Response>) = fetch,
) {
  const attempts = new Map<string, number[]>()
  const defaultVoice = liveVoice.safeParse(v.OPENAI_LIVE_VOICE).data ?? null
  const dev = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(v.ASSEMBLAVATAR_CHAT_ORIGIN)
  function limited(id: string, limit: number) {
    const now = Date.now(),
      recent = (attempts.get(id) ?? []).filter((x) => x > now - 60000)
    if (attempts.size > 1000)
      for (const [k, x] of attempts) if (x.at(-1)! <= now - 60000) attempts.delete(k)
    if (recent.length >= limit || attempts.size > 3000) return true
    attempts.set(id, [...recent, now])
    return false
  }
  return async (req: Request, ip = "loopback") => {
    const path = new URL(req.url).pathname
    const send = (status: number, obj: unknown) =>
      Response.json(obj, {
        status,
        headers: { "Cache-Control": "no-store", ...(status === 429 ? { "Retry-After": "60" } : {}) },
      })
    const fail = (n: number, code: string) =>
      send(n, {
        error: { code, retryable: [429, 502, 504].includes(n), requestId: crypto.randomUUID() },
      })
    if (req.method === "GET" && path === "/healthz") return send(200, { ok: true })
    if (req.method === "GET" && path === "/api/v1/capabilities")
      return send(200, {
        liveAvailable: !!v.OPENAI_API_KEY,
        lookaheadMs: v.ASSEMBLAVATAR_LOOKAHEAD_MS,
        defaultVoice,
      })
    if (path !== "/api/v1/live/sessions" || req.method !== "POST") return fail(404, "NOT_FOUND")
    if (
      req.headers.get("origin") !== v.ASSEMBLAVATAR_CHAT_ORIGIN ||
      req.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return fail(403, "ORIGIN")
    // Hosted mode only behind a trusted, authenticating loopback reverse proxy.
    const subject = dev ? ip : req.headers.get("x-verified-subject")
    if (!subject) return fail(401, "AUTH_REQUIRED")
    if (!dev && req.headers.get("sec-fetch-site") !== "same-origin") return fail(403, "ORIGIN")
    if (!v.OPENAI_API_KEY) return fail(503, "LIVE_UNAVAILABLE")
    if (limited("user:" + subject, 5) || limited("ip:" + ip, 20) || limited("project", 40))
      return fail(429, "RATE_LIMIT")
    if (Number(req.headers.get("content-length")) > 65536) return fail(413, "SIZE")
    const raw = await req.arrayBuffer()
    if (raw.byteLength > 65536) return fail(413, "SIZE")
    let value: unknown
    try {
      value = JSON.parse(new TextDecoder().decode(raw))
    } catch {
      return fail(400, "BAD_OFFER")
    }
    const parsed = offer.safeParse(value)
    if (!parsed.success) return fail(400, "BAD_OFFER")
    const timeout = AbortSignal.timeout(10000)
    try {
      const res = await upstream("https://api.openai.com/v1/live/sessions", {
        method: "POST",
        redirect: "error",
        headers: { Authorization: "Bearer " + v.OPENAI_API_KEY, "Content-Type": "application/json" },
        signal: AbortSignal.any([timeout, req.signal]),
        body: JSON.stringify({
          session: {
            model: v.OPENAI_LIVE_MODEL,
            audio: { output: { voice: parsed.data.voice ?? v.OPENAI_LIVE_VOICE } },
            instructions:
              "You are a conversational AI avatar. Answer briefly, pause for the speaker and follow changes of question. You have no tools.",
            delegation: { type: "client" },
            store: false,
          },
          transport: { type: "webrtc", sdp: parsed.data.offerSdp },
        }),
      })
      if (!res.ok) return fail(res.status === 429 ? 429 : 502, "PROVIDER_UNAVAILABLE")
      const body = (await res.json()) as { session: { id: string }; transport: { sdp: string } }
      return send(201, answer.parse({ sessionId: body.session.id, answerSdp: body.transport.sdp }))
    } catch {
      return timeout.aborted ? fail(504, "TIMEOUT") : fail(502, "PROVIDER_UNAVAILABLE")
    }
  }
}
