"use client"

// Voice note / audio player like WhatsApp's: play / pause, a bar you can tap
// or drag to seek, time, 1× / 1.5× / 2× speed, and Download.

import React, { useEffect, useRef, useState } from "react"
import { Download, Mic, Pause, Play } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatDuration } from "@/lib/media/gallery"
import { startDownload } from "@/lib/media/download"

const SPEEDS = [1, 1.5, 2] as const

interface VoiceNoteProps {
  src: string
  downloadUrl: string
  /** Shown before it loads (e.g. "Voice message"). */
  label?: string
  /** On a coloured (my own) bubble. */
  onPrimary?: boolean
  className?: string
}

export function VoiceNote({ src, downloadUrl, label = "Voice message", onPrimary = false, className }: VoiceNoteProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed
  }, [speed])

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (a.paused) {
      // Only one voice note plays at a time.
      document.querySelectorAll<HTMLAudioElement>("audio[data-voice-note]").forEach((o) => o !== a && o.pause())
      a.play().catch(() => setFailed(true))
    } else a.pause()
  }

  const seek = (value: number) => {
    const a = audioRef.current
    if (!a || !Number.isFinite(a.duration)) return
    a.currentTime = value
    setCurrent(value)
  }

  const muted = onPrimary ? "text-primary-foreground/75" : "text-muted-foreground"

  return (
    <div className={cn("flex w-full min-w-[220px] max-w-xs items-center gap-2.5 rounded-xl px-2.5 py-2", onPrimary ? "bg-primary-foreground/10" : "bg-card border border-border", className)}>
      <audio
        ref={audioRef}
        data-voice-note
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          // Some recordings report Infinity until played through.
          setDuration(Number.isFinite(d) ? d : 0)
        }}
        onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setCurrent(0)
        }}
        onError={() => setFailed(true)}
      />
      <button
        type="button"
        onClick={toggle}
        disabled={failed}
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40",
          onPrimary ? "bg-primary-foreground text-primary hover:bg-primary-foreground/90" : "bg-primary text-primary-foreground hover:bg-primary/90",
        )}
        aria-label={playing ? "Pause" : `Play ${label}`}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-px" />}
      </button>
      <div className="min-w-0 flex-1">
        {failed ? (
          <p className={cn("text-xs", muted)}>Can&apos;t play here, use Download</p>
        ) : (
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={Math.min(current, duration || 0)}
            onChange={(e) => seek(Number(e.target.value))}
            disabled={!duration}
            aria-label="Position"
            className={cn("h-1.5 w-full cursor-pointer", onPrimary ? "accent-primary-foreground" : "accent-primary")}
          />
        )}
        <div className={cn("mt-0.5 flex items-center gap-1 text-[10px]", muted)}>
          <Mic className="h-3 w-3" />
          <span>{playing || current > 0 ? formatDuration(current) : duration ? formatDuration(duration) : label}</span>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])}
        className={cn(
          "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
          onPrimary ? "bg-primary-foreground/20 text-primary-foreground" : "bg-muted text-foreground",
        )}
        aria-label={`Playback speed ${speed} times. Change speed`}
        title="Speed"
      >
        {speed}×
      </button>
      <button
        type="button"
        onClick={() => startDownload(downloadUrl)}
        className={cn("shrink-0 rounded-full p-1.5 transition-colors", onPrimary ? "text-primary-foreground/80 hover:bg-primary-foreground/15" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
        aria-label="Download"
        title="Download"
      >
        <Download className="h-4 w-4" />
      </button>
    </div>
  )
}
