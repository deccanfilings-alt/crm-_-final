// Ringing sounds made in the browser (no sound files): "ring" for an incoming
// call, "ringback" while you wait for the other person to answer.

export interface ToneHandle {
  stop: () => void
}

export function startTone(kind: "ring" | "ringback"): ToneHandle {
  let ctx: AudioContext | null = null
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new AC()
  } catch {
    return { stop: () => {} }
  }
  const c = ctx
  // Indian-style double ring: two short bursts, then a pause.
  const freqs = kind === "ring" ? [880, 660] : [400, 450]
  const gain = kind === "ring" ? 0.12 : 0.05
  const play = () => {
    const now = c.currentTime
    for (const [i, start] of [0, 0.6].entries()) {
      const o = c.createOscillator()
      const g = c.createGain()
      o.frequency.value = freqs[i % freqs.length]
      g.gain.setValueAtTime(0, now + start)
      g.gain.linearRampToValueAtTime(gain, now + start + 0.02)
      g.gain.setValueAtTime(gain, now + start + 0.38)
      g.gain.linearRampToValueAtTime(0, now + start + 0.4)
      o.connect(g).connect(c.destination)
      o.start(now + start)
      o.stop(now + start + 0.42)
    }
  }
  play()
  const timer = setInterval(play, kind === "ring" ? 2000 : 3000)
  return {
    stop: () => {
      clearInterval(timer)
      void c.close().catch(() => {})
    },
  }
}
