"use client"

// "🔴 Voice call · Asha, Ravi · Join" at the top of a channel while a call is
// going on there (src/app/api/team-chat/calls?room=). Checks every 10 seconds.

import React, { useEffect, useState } from "react"
import { Phone, Video } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useCalls } from "./call-provider"
import type { CallKind } from "@/lib/team-chat/calls"

interface ActiveCall {
  id: string
  kind: CallKind
  people: { user_id: string; name: string; avatar_url: string | null }[]
}

const initials = (n: string) =>
  n
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

export function ChannelCallBanner({ roomId, roomName }: { roomId: string; roomName: string }) {
  const calls = useCalls()
  const [active, setActive] = useState<ActiveCall | null>(null)
  const [joining, setJoining] = useState(false)

  useEffect(() => {
    if (!calls.ready) return
    let stop = false
    const load = async () => {
      try {
        const r = await fetch(`/api/team-chat/calls?room=${roomId}`)
        const d = r.ok ? await r.json() : null
        if (!stop) setActive(d?.active ?? null)
      } catch {
        /* next time */
      }
    }
    void load()
    const t = setInterval(load, 10_000)
    return () => {
      stop = true
      clearInterval(t)
      setActive(null)
    }
    // currentCallId: look again as soon as I join or leave.
  }, [roomId, calls.ready, calls.currentCallId])

  if (!active) return null
  const inIt = calls.currentCallId === active.id
  const names = active.people.map((p) => p.name)
  const Icon = active.kind === "video" ? Video : Phone

  return (
    <div className="flex items-center gap-2 border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs sm:px-4" role="status">
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
      </span>
      <Icon className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-300" />
      <span className="min-w-0 truncate font-medium text-emerald-800 dark:text-emerald-200">
        {active.kind === "video" ? "Video" : "Voice"} call · {names.slice(0, 3).join(", ")}
        {names.length > 3 ? ` +${names.length - 3}` : ""}
      </span>
      <div className="hidden -space-x-1.5 sm:flex">
        {active.people.slice(0, 4).map((p) => (
          <Avatar key={p.user_id} className="h-5 w-5 border border-background">
            <AvatarImage src={p.avatar_url || undefined} />
            <AvatarFallback className="text-[8px]">{initials(p.name)}</AvatarFallback>
          </Avatar>
        ))}
      </div>
      <span className="ml-auto" />
      {inIt ? (
        <span className="shrink-0 text-[11px] text-emerald-700 dark:text-emerald-300">You&apos;re in this call</span>
      ) : (
        <button
          type="button"
          disabled={calls.busy || joining}
          onClick={async () => {
            setJoining(true)
            await calls.joinCall({ callId: active.id, roomId, kind: active.kind, label: `#${roomName}` })
            setJoining(false)
          }}
          className="shrink-0 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          Join
        </button>
      )}
    </div>
  )
}
