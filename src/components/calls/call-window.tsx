"use client"

// The call window: small in the corner (so you can keep working in the CRM)
// or full screen. Each person is a tile: their video, their screen, or their
// picture with a 🔇 when muted.

import React, { useEffect, useRef, useState } from "react"
import { Maximize2, Mic, MicOff, Minimize2, MonitorUp, MonitorX, PhoneOff, Video, VideoOff, WifiOff } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import { callDuration } from "@/lib/team-chat/calls"
import type { EngineSnapshot, PeerView } from "@/lib/calls/engine"
import type { CallInfo, CallPhase } from "./call-provider"

const initials = (n: string) =>
  (n || "?")
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

function MediaTile({
  stream,
  showVideo,
  mirror,
  muted,
  name,
  avatar,
  micOff,
  badge,
  big,
}: {
  stream: MediaStream | null
  showVideo: boolean
  mirror?: boolean
  muted?: boolean
  name: string
  avatar?: string | null
  micOff?: boolean
  badge?: string | null
  big: boolean
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream
  }, [stream])
  return (
    <div className={cn("relative overflow-hidden rounded-xl bg-zinc-900", big ? "min-h-0" : "aspect-video")}>
      {/* The video element also plays the sound, so it stays even when the picture is hidden. */}
      <video
        ref={ref}
        autoPlay
        playsInline
        muted={muted}
        className={cn("h-full w-full object-contain", mirror && "-scale-x-100", !showVideo && "absolute inset-0 opacity-0")}
      />
      {!showVideo && (
        <div className="flex h-full min-h-24 w-full flex-col items-center justify-center gap-2 py-4">
          <Avatar className={big ? "h-20 w-20" : "h-12 w-12"}>
            <AvatarImage src={avatar || undefined} />
            <AvatarFallback className="bg-zinc-700 text-white">{initials(name)}</AvatarFallback>
          </Avatar>
        </div>
      )}
      <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] text-white">
        {micOff && <MicOff className="h-3 w-3 text-red-400" aria-label="Muted" />}
        <span className="max-w-[140px] truncate">{name}</span>
        {badge && <span className="text-white/70">· {badge}</span>}
      </div>
    </div>
  )
}

export function CallWindow({
  call,
  phase,
  endNote,
  snap,
  startedAt,
  onMute,
  onCamera,
  onScreen,
  onHangUp,
}: {
  call: CallInfo
  phase: CallPhase
  endNote: string | null
  snap: EngineSnapshot
  startedAt: number | null
  onMute: (muted: boolean) => void
  onCamera: (on: boolean) => void
  onScreen: (on: boolean) => void
  onHangUp: () => void
}) {
  const [big, setBig] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (phase !== "active") return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [phase])
  const canShare = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia)

  const status =
    phase === "ended"
      ? endNote || "Call ended"
      : phase === "outgoing"
        ? "Ringing…"
        : phase === "connecting"
          ? "Connecting…"
          : startedAt
            ? callDuration((now - startedAt) / 1000) +
              (call.group ? (snap.peers.length === 0 ? " · waiting for others to join" : ` · ${snap.peers.length + 1} people`) : "")
            : ""
  const shaky = snap.peers.some((p) => p.state === "disconnected" || p.state === "failed")
  const peers: PeerView[] = snap.peers
  const anyVideo = snap.camera || snap.screen || peers.some((p) => p.camera || p.screen)
  const ctrl = "flex h-10 w-10 items-center justify-center rounded-full transition-colors"

  return (
    <div
      role="dialog"
      aria-label={`Call with ${call.peerName}`}
      className={cn(
        "fixed z-[65] flex flex-col overflow-hidden border border-zinc-700 bg-zinc-950 text-white shadow-2xl",
        big ? "inset-2 rounded-2xl sm:inset-6" : "bottom-20 right-3 w-[min(94vw,340px)] rounded-2xl lg:bottom-4",
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{call.peerName}</p>
          <p className="flex items-center gap-1 text-[11px] text-white/70" aria-live="polite">
            {shaky && phase === "active" && <WifiOff className="h-3 w-3 text-amber-400" />}
            {shaky && phase === "active" ? "Reconnecting…" : status}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setBig((b) => !b)}
          className="rounded-md p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
          aria-label={big ? "Make the call window small" : "Full screen"}
        >
          {big ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>

      {(anyVideo || big) && phase !== "ended" ? (
        <div
          className={cn(
            "grid min-h-0 flex-1 gap-1.5 px-1.5",
            big ? (peers.length + 1 > 2 ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-2") : "grid-cols-1",
          )}
        >
          {peers.length === 0 && !call.group && (
            <MediaTile stream={null} showVideo={false} name={call.peerName} avatar={call.peerAvatar} big={big} />
          )}
          {peers.map((p) => (
            <MediaTile
              key={p.peerId}
              stream={p.stream}
              showVideo={p.camera || p.screen}
              name={p.name || call.peerName}
              avatar={!call.group && p.name === call.peerName ? call.peerAvatar : null}
              micOff={p.muted}
              badge={p.state !== "connected" && p.state !== "new" ? "connecting…" : p.screen ? "sharing screen" : null}
              big={big}
            />
          ))}
          <MediaTile
            stream={snap.local}
            showVideo={snap.camera || snap.screen}
            mirror={snap.camera && !snap.screen}
            muted
            name="You"
            micOff={snap.muted}
            badge={snap.screen ? "sharing screen" : null}
            big={big}
          />
        </div>
      ) : (
        <div className="flex items-center gap-3 px-3 pb-1">
          {call.group ? (
            // Channel voice call: who's in it.
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {peers.length === 0 && <span className="text-xs text-white/60">Nobody else yet</span>}
              {peers.map((p) => (
                <span key={p.peerId} className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px]">
                  {p.muted && <MicOff className="h-3 w-3 text-red-400" aria-label="Muted" />}
                  {p.name || "Teammate"}
                  {p.state !== "connected" && p.state !== "new" && <span className="text-white/50">· connecting…</span>}
                </span>
              ))}
            </div>
          ) : (
            <Avatar className={cn("h-12 w-12", phase === "outgoing" && "animate-pulse")}>
              <AvatarImage src={call.peerAvatar || undefined} />
              <AvatarFallback className="bg-zinc-700 text-white">{initials(call.peerName)}</AvatarFallback>
            </Avatar>
          )}
          {/* Sound for voice calls (no tiles shown). */}
          {peers.map((p) => (
            <AudioOnly key={p.peerId} stream={p.stream} />
          ))}
          {!call.group && peers.some((p) => p.muted) && (
            <span className="flex items-center gap-1 text-[11px] text-white/70">
              <MicOff className="h-3 w-3 text-red-400" /> {call.peerName} is muted
            </span>
          )}
        </div>
      )}

      {phase !== "ended" && (
        <div className="flex items-center justify-center gap-2.5 px-3 py-3">
          <button
            type="button"
            onClick={() => onMute(!snap.muted)}
            className={cn(ctrl, snap.muted ? "bg-white text-zinc-900" : "bg-white/10 hover:bg-white/20")}
            aria-label={snap.muted ? "Unmute" : "Mute"}
            aria-pressed={snap.muted}
            title={snap.muted ? "Unmute" : "Mute"}
          >
            {snap.muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={() => onCamera(!snap.camera)}
            className={cn(ctrl, snap.camera ? "bg-white/10 hover:bg-white/20" : "bg-white text-zinc-900")}
            aria-label={snap.camera ? "Turn camera off" : "Turn camera on"}
            aria-pressed={snap.camera}
            title={snap.camera ? "Turn camera off" : "Turn camera on"}
          >
            {snap.camera ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
          </button>
          {canShare && (
            <button
              type="button"
              onClick={() => onScreen(!snap.screen)}
              className={cn(ctrl, "hidden sm:flex", snap.screen ? "bg-emerald-500 text-white" : "bg-white/10 hover:bg-white/20")}
              aria-label={snap.screen ? "Stop sharing the screen" : "Share your screen"}
              aria-pressed={snap.screen}
              title={snap.screen ? "Stop sharing" : "Share your screen"}
            >
              {snap.screen ? <MonitorX className="h-5 w-5" /> : <MonitorUp className="h-5 w-5" />}
            </button>
          )}
          <button
            type="button"
            onClick={onHangUp}
            className={cn(ctrl, "w-14 bg-red-600 hover:bg-red-700")}
            aria-label="Hang up"
            title="Hang up"
          >
            <PhoneOff className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  )
}

function AudioOnly({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream
  }, [stream])
  return <audio ref={ref} autoPlay />
}
