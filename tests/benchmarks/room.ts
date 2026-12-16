import { strict as assert } from "node:assert"
import { clip, createGate, noise } from "../fixtures/audio"

// Each trial offers one chance to interrupt a 4 s answer. Reset both gates
// between trials so a previous cut cannot mask the following opportunity.
function oldTrigger(mic: Float32Array, hop: number) {
  let bits = 0
  for (let i = 0; i < mic.length; i += hop) {
    let power = 0
    for (let j = 0; j < hop; j++) power += mic[i + j] ** 2
    bits = ((bits << 1) | Number(power > 0.0008 * hop)) & 15
    if ([7, 11, 13, 14, 15].includes(bits)) return 1
  }
  return 0
}

export async function roomReplay() {
  const rows = []
  for (const rate of [44100, 48000]) {
    const remote = clip(0, rate).slice(0, 4 * rate)
    const voice = clip(1, rate)
    const start = voice.findIndex((x) => Math.abs(x) > 0.01)
    for (const scenario of ["40 ms burst", "speaker echo", "nearby voice", "caller over echo"]) {
      let baseline = 0,
        cuts = 0,
        dips = 0,
        dipMs = 0
      const trials = 6
      for (let k = 0; k < trials; k++) {
        const input = noise(remote.length, -40)
        const offset = Math.round(rate * (0.8 + 0.12 * k))
        if (scenario === "40 ms burst") input.set(noise(rate * 0.04), offset)
        if (scenario.includes("echo")) {
          const echoDelay = Math.round((0.11 + k * 0.016) * rate)
          for (let i = echoDelay; i < input.length; i++) input[i] += 0.35 * remote[i - echoDelay]
        }
        if (scenario === "nearby voice" || scenario === "caller over echo") {
          const scale = scenario === "nearby voice" ? 0.08 + k * 0.04 : 0.85
          for (let i = 0; i < rate * 0.35; i++) input[offset + i] += scale * voice[start + i]
        }
        const g = createGate(rate)
        g.play(remote, input)
        baseline += oldTrigger(input, rate / 100)
        const trialCuts = g.events.filter((e) => e.cut)
        if (scenario === "caller over echo") {
          assert.equal(trialCuts.length, 1)
          assert(trialCuts[0].at >= offset && trialCuts[0].at - offset <= 0.2 * rate)
        } else if (scenario !== "nearby voice") assert.equal(trialCuts.length, 0)
        cuts += trialCuts.length
        dips += g.events.filter((e) => e.reason === "Checking speech").length
        dipMs += g.events.reduce((sum, e) => sum + (e.duration ?? 0), 0)
      }
      if (scenario === "nearby voice") assert(cuts <= baseline)
      rows.push({ rate, scenario, trials, baseline, cuts, dips, dipMs })
    }
  }
  console.log("Simulated room · first local cut per reply · only caller over echo should cut")
  console.table(rows)
  await Bun.write("reports/room.json", JSON.stringify(rows, null, 2))
}
