// Ringing sounds made in the browser (no sound files):
// - "ring": an incoming call. A soft marimba tune, played twice, then a pause.
// - "ringback": while you wait for the other person to answer. The familiar
//   Indian "trrring-trrring" (400 + 450 Hz, 0.4 on, 0.2 off, 0.4 on, 2 off),
//   rounded off so it isn't harsh.

export interface ToneHandle {
  stop: () => void
}

// Note names → Hz.
const E5 = 659.25
const GS5 = 830.61
const B5 = 987.77
const CS6 = 1108.73
const E6 = 1318.51

// [note, start (s), length (s)]
const TUNE: [number, number, number][] = [
  [E5, 0, 0.5],
  [GS5, 0.15, 0.5],
  [B5, 0.3, 0.5],
  [E6, 0.45, 0.9],
  [CS6, 0.9, 0.5],
  [B5, 1.05, 0.9],
]
const TUNE_LENGTH = 1.5 // seconds, before it plays again
const RING_EVERY = 3.6 // tune, tune again, short pause

export function startTone(kind: "ring" | "ringback"): ToneHandle {
  let ctx: AudioContext | null = null
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new AC()
  } catch {
    return { stop: () => {} }
  }
  const c = ctx
  void c.resume().catch(() => {})

  // Everything goes through one gentle volume and a soft top-end filter.
  const master = c.createGain()
  master.gain.value = kind === "ring" ? 0.5 : 0.35
  const soft = c.createBiquadFilter()
  soft.type = "lowpass"
  soft.frequency.value = kind === "ring" ? 6000 : 1800
  master.connect(soft).connect(c.destination)

  // One marimba-like note: a round tone plus a quick bright "tock" on top.
  const mallet = (freq: number, at: number, length: number) => {
    for (const [mult, level, decay] of [
      [1, 0.32, length],
      [4, 0.06, 0.12],
      [10, 0.015, 0.04],
    ] as const) {
      const o = c.createOscillator()
      const g = c.createGain()
      o.type = "sine"
      o.frequency.value = freq * mult
      g.gain.setValueAtTime(0.0001, at)
      g.gain.exponentialRampToValueAtTime(level, at + 0.006)
      g.gain.exponentialRampToValueAtTime(0.0001, at + decay)
      o.connect(g).connect(master)
      o.start(at)
      o.stop(at + decay + 0.05)
    }
  }

  // One "trrring": the two tones together, faded in and out.
  const burr = (at: number, length: number) => {
    for (const freq of [400, 450]) {
      const o = c.createOscillator()
      const g = c.createGain()
      o.type = "sine"
      o.frequency.value = freq
      g.gain.setValueAtTime(0, at)
      g.gain.linearRampToValueAtTime(0.12, at + 0.03)
      g.gain.setValueAtTime(0.12, at + length - 0.04)
      g.gain.linearRampToValueAtTime(0, at + length)
      o.connect(g).connect(master)
      o.start(at)
      o.stop(at + length + 0.02)
    }
  }

  const play = () => {
    const now = c.currentTime + 0.05
    if (kind === "ring") {
      for (const round of [0, TUNE_LENGTH]) {
        for (const [f, start, len] of TUNE) mallet(f, now + round + start, len)
      }
    } else {
      burr(now, 0.4)
      burr(now + 0.6, 0.4)
    }
  }
  play()
  const timer = setInterval(play, (kind === "ring" ? RING_EVERY : 3) * 1000)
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
