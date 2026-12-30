"use client"

// "Ravi is calling…" card with Answer / Decline (and, for video calls, Voice only).

import React from "react"
import { Phone, PhoneOff, Video } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import type { IncomingInfo } from "./call-provider"

const initials = (n: string) =>
  n
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

export function IncomingCall({
  info,
  onAnswer,
  onDecline,
}: {
  info: IncomingInfo
  onAnswer: (withVideo: boolean) => void
  onDecline: () => void
}) {
  const video = info.kind === "video"
  return (
    <div
      role="alertdialog"
      aria-label={`Incoming ${video ? "video" : "voice"} call from ${info.fromName}`}
      className="fixed left-1/2 top-4 z-[70] w-[min(92vw,360px)] -translate-x-1/2 rounded-2xl border border-border bg-popover p-4 shadow-2xl animate-in fade-in slide-in-from-top-4"
    >
      <div className="flex items-center gap-3">
        <Avatar className="h-12 w-12 ring-2 ring-emerald-500/60 animate-pulse">
          <AvatarImage src={info.fromAvatar || undefined} />
          <AvatarFallback>{initials(info.fromName)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{info.fromName}</p>
          <p className="text-xs text-muted-foreground">Incoming {video ? "video" : "voice"} call…</p>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDecline}
          className="inline-flex items-center gap-1.5 rounded-full bg-destructive px-3.5 py-2 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
        >
          <PhoneOff className="h-4 w-4" /> Decline
        </button>
        {video && (
          <button
            type="button"
            onClick={() => onAnswer(false)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-2 text-xs font-semibold hover:bg-muted"
          >
            <Phone className="h-4 w-4" /> Voice only
          </button>
        )}
        <button
          type="button"
          onClick={() => onAnswer(video)}
          autoFocus
          className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          {video ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />} Answer
        </button>
      </div>
    </div>
  )
}
