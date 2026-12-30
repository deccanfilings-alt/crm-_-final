// Ringing sounds made in the browser (no sound files):
// - "ring": an incoming call. Several styles (RING_STYLES); RING_STYLE is used.
// - "ringback": while you wait for the other person to answer. The familiar
//   Indian "trrring-trrring" (400 + 450 Hz, 0.4 on, 0.2 off, 0.4 on, 2 off),
//   rounded off so it isn't harsh.

export interface ToneHandle {
  stop: () => void
}

export type RingStyle = "bubble" | "bounce" | "aurora" | "pulse" | "piano" | "classic"

export const RING_STYLES: { id: RingStyle; label: string }[] = [
  { id: "bubble", label: "Bubble: soft and bubbly" },
  { id: "bounce", label: "Bounce: bubbly, more lively" },
  { id: "aurora", label: "Aurora: glass chimes" },
  { id: "pulse", label: "Pulse: modern, upbeat" },
  { id: "piano", label: "Piano: warm and calm" },
  { id: "classic", label: "Classic: old telephone bell" },
]

/** The incoming-call sound everyone hears. */
export const RING_STYLE: RingStyle = "classic"

// Note name → Hz (A4 = 440).
const NOTE: Record<string, number> = {}
;["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"].forEach((n, i) => {
  for (let oct = 2; oct <= 7; oct++) NOTE[`${n}${oct}`] = 440 * Math.pow(2, (i - 9) / 12 + (oct - 4))
})
const hz = (n: string) => NOTE[n] ?? 440

type Voice = (freq: number, at: number, length: number, level?: number) => void

interface Rig {
  c: AudioContext
  out: GainNode
}

// A room echo made from fading noise: makes everything sound richer.
function reverb(c: AudioContext, seconds: number): ConvolverNode {
  const rate = c.sampleRate
  const len = Math.floor(rate * seconds)
  const buf = c.createBuffer(2, len, rate)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3)
  }
  const conv = c.createConvolver()
  conv.buffer = buf
  return conv
}

function osc(r: Rig, type: OscillatorType, freq: number, at: number, end: number, dest: AudioNode, detune = 0) {
  const o = r.c.createOscillator()
  o.type = type
  o.frequency.value = freq
  o.detune.value = detune
  o.connect(dest)
  o.start(at)
  o.stop(end)
  return o
}

function env(r: Rig, at: number, attack: number, peak: number, decay: number) {
  const g = r.c.createGain()
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(peak, at + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay)
  return g
}

// Glass / bell: bell-like overtones with a long ring.
const chime =
  (r: Rig): Voice =>
  (f, at, length, level = 1) => {
    for (const [mult, amp, dec] of [
      [1, 0.25, length],
      [2.76, 0.08, length * 0.5],
      [5.4, 0.04, length * 0.25],
      [8.93, 0.015, length * 0.12],
    ] as const) {
      const g = env(r, at, 0.003, amp * level, dec)
      g.connect(r.out)
      osc(r, "sine", f * mult, at, at + dec + 0.05, g)
    }
  }

// Bubble "bloop": a round tone that slides up into the note, very short.
const bloop =
  (r: Rig): Voice =>
  (f, at, length, level = 1) => {
    const g = env(r, at, 0.008, 0.3 * level, length)
    g.connect(r.out)
    const o = osc(r, "sine", f, at, at + length + 0.05, g)
    o.frequency.setValueAtTime(f * 0.82, at)
    o.frequency.exponentialRampToValueAtTime(f, at + 0.035)
    // a soft hollow layer one octave up
    const g2 = env(r, at, 0.008, 0.05 * level, length * 0.5)
    g2.connect(r.out)
    const o2 = osc(r, "triangle", f * 2, at, at + length + 0.05, g2)
    o2.frequency.setValueAtTime(f * 1.64, at)
    o2.frequency.exponentialRampToValueAtTime(f * 2, at + 0.035)
  }

// Plucked synth: bright start that closes down, two detuned layers.
const pluck =
  (r: Rig): Voice =>
  (f, at, length, level = 1) => {
    const filt = r.c.createBiquadFilter()
    filt.type = "lowpass"
    filt.Q.value = 4
    filt.frequency.setValueAtTime(5000, at)
    filt.frequency.exponentialRampToValueAtTime(600, at + length)
    const g = env(r, at, 0.005, 0.12 * level, length)
    filt.connect(g).connect(r.out)
    osc(r, "sawtooth", f, at, at + length + 0.05, filt, -8)
    osc(r, "sawtooth", f, at, at + length + 0.05, filt, 8)
    osc(r, "square", f / 2, at, at + length + 0.05, filt)
  }

// Piano-ish: warm tone with a hammer start and a slow fade.
const piano =
  (r: Rig): Voice =>
  (f, at, length, level = 1) => {
    for (const [mult, amp, dec, type] of [
      [1, 0.22, length, "triangle"],
      [2, 0.08, length * 0.6, "sine"],
      [3, 0.04, length * 0.35, "sine"],
      [4, 0.02, length * 0.2, "sine"],
    ] as const) {
      const g = env(r, at, 0.004, amp * level, dec)
      g.connect(r.out)
      osc(r, type, f * mult, at, at + dec + 0.05, g, mult === 1 ? 3 : 0)
    }
  }

// [note, beat, beats long, loudness]
type Score = [string, number, number, number?][]

function playScore(voice: Voice, score: Score, at: number, beat: number) {
  for (const [n, b, len, lv] of score) voice(hz(n), at + b * beat, len * beat, lv ?? 1)
}

// Each style: how to play one round, and how often it repeats (seconds).
const STYLES: Record<RingStyle, { every: number; wet: number; play: (r: Rig, at: number) => void }> = {
  bubble: {
    every: 3.4,
    wet: 0.35,
    play: (r, at) => {
      const v = bloop(r)
      playScore(
        v,
        [
          ["D6", 0, 0.8], ["F#6", 1, 0.8], ["A6", 2, 0.8], ["F#6", 3, 0.8],
          ["B6", 4, 1.2], ["A6", 5.5, 0.8], ["F#6", 6.5, 1.6],
          ["E6", 9, 0.8], ["G6", 10, 0.8], ["B6", 11, 0.8], ["A6", 12, 1.2],
          ["F#6", 13.5, 0.8], ["D6", 14.5, 2],
        ],
        at,
        0.12,
      )
      playScore(bloop(r), [["D4", 0, 3, 0.7], ["B3", 4, 3, 0.7], ["E4", 9, 3, 0.7], ["D4", 13.5, 3, 0.7]], at, 0.12)
    },
  },
  bounce: {
    every: 3,
    wet: 0.3,
    play: (r, at) => {
      const v = bloop(r)
      playScore(
        v,
        [
          ["G6", 0, 0.6], ["G6", 1, 0.6], ["B6", 1.5, 0.6], ["D7", 2.5, 1],
          ["C7", 4, 0.6], ["A6", 5, 0.6], ["B6", 6, 1.4],
          ["G6", 8, 0.6], ["G6", 9, 0.6], ["B6", 9.5, 0.6], ["E7", 10.5, 1],
          ["D7", 12, 0.6], ["B6", 13, 0.6], ["G6", 14, 1.8],
        ],
        at,
        0.11,
      )
      playScore(bloop(r), [["G3", 0, 2, 0.8], ["G3", 4, 2, 0.8], ["C4", 8, 2, 0.8], ["D4", 12, 2, 0.8]], at, 0.11)
    },
  },
  aurora: {
    every: 4,
    wet: 0.55,
    play: (r, at) => {
      const v = chime(r)
      playScore(
        v,
        [
          ["E6", 0, 3], ["B5", 0, 3, 0.5],
          ["G#6", 1, 3],
          ["B6", 2, 3],
          ["F#6", 3, 2.5],
          ["E6", 4.5, 4], ["B5", 4.5, 4, 0.5], ["G#5", 4.5, 4, 0.4],
          ["B6", 6, 2, 0.5],
        ],
        at,
        0.2,
      )
    },
  },
  pulse: {
    every: 3.2,
    wet: 0.3,
    play: (r, at) => {
      const v = pluck(r)
      playScore(
        v,
        [
          ["A5", 0, 0.9], ["C#6", 1, 0.9], ["E6", 2, 0.9], ["A6", 3, 1.4],
          ["G#6", 4.5, 0.6], ["E6", 5, 0.9], ["F#6", 6, 1.8],
          ["A5", 8, 0.9], ["C#6", 9, 0.9], ["E6", 10, 0.9], ["B6", 11, 1.4],
          ["A6", 12.5, 2.5],
        ],
        at,
        0.13,
      )
      const bass = piano(r)
      playScore(bass, [["A2", 0, 6, 1.6], ["F#2", 4, 4, 1.4], ["A2", 8, 4, 1.6], ["E2", 12, 4, 1.4]], at, 0.13)
    },
  },
  piano: {
    every: 4.4,
    wet: 0.45,
    play: (r, at) => {
      const v = piano(r)
      playScore(
        v,
        [
          ["C4", 0, 8, 0.6], ["G4", 0, 8, 0.4],
          ["E5", 0, 2], ["G5", 1, 2], ["C6", 2, 3],
          ["B5", 3, 1.5], ["G5", 4, 3],
          ["A3", 5, 6, 0.6], ["E4", 5, 6, 0.4],
          ["A5", 5, 2], ["C6", 6, 2], ["E6", 7, 4],
          ["D6", 8.5, 1.5], ["C6", 9, 4],
        ],
        at,
        0.22,
      )
    },
  },
  classic: {
    every: 3,
    wet: 0.15,
    play: (r, at) => {
      // Two bells struck fast in turn ("trrring"), twice.
      const v = chime(r)
      for (const start of [0, 0.5]) {
        for (let i = 0; i < 16; i++) {
          const t = at + start + i * 0.025
          v(i % 2 ? 1250 : 1500, t, 0.15, 0.7)
        }
      }
    },
  },
}

export function startTone(kind: "ring" | "ringback", style: RingStyle = RING_STYLE): ToneHandle {
  let ctx: AudioContext | null = null
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new AC()
  } catch {
    return { stop: () => {} }
  }
  const c = ctx
  void c.resume().catch(() => {})

  // voices → out → (dry + echo) → gentle limiter → speakers
  const master = c.createGain()
  master.gain.value = kind === "ring" ? 0.9 : 0.35
  const limiter = c.createDynamicsCompressor()
  limiter.threshold.value = -10
  limiter.ratio.value = 6
  master.connect(limiter).connect(c.destination)
  const out = c.createGain()
  out.connect(master)
  const rig: Rig = { c, out }

  let play: () => void
  let every: number
  if (kind === "ring") {
    const s = STYLES[style] ?? STYLES.aurora
    const wet = c.createGain()
    wet.gain.value = s.wet
    out.connect(reverb(c, 2.2)).connect(wet).connect(master)
    play = () => s.play(rig, c.currentTime + 0.05)
    every = s.every
  } else {
    const soft = c.createBiquadFilter()
    soft.type = "lowpass"
    soft.frequency.value = 1800
    out.disconnect()
    out.connect(soft).connect(master)
    const burr = (at: number, length: number) => {
      for (const freq of [400, 450]) {
        const g = c.createGain()
        g.gain.setValueAtTime(0, at)
        g.gain.linearRampToValueAtTime(0.12, at + 0.03)
        g.gain.setValueAtTime(0.12, at + length - 0.04)
        g.gain.linearRampToValueAtTime(0, at + length)
        g.connect(out)
        osc(rig, "sine", freq, at, at + length + 0.02, g)
      }
    }
    play = () => {
      const now = c.currentTime + 0.05
      burr(now, 0.4)
      burr(now + 0.6, 0.4)
    }
    every = 3
  }
  play()
  const timer = setInterval(play, every * 1000)
  return {
    stop: () => {
      clearInterval(timer)
      // A short fade so it doesn't click off.
      try {
        master.gain.setTargetAtTime(0, c.currentTime, 0.03)
      } catch {
        /* already closed */
      }
      setTimeout(() => void c.close().catch(() => {}), 150)
    },
  }
}
