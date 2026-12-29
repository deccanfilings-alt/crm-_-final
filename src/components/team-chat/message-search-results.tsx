"use client"

// Messages matching a search, from the server (every chat you can see, or
// one chat). Each result shows where and who, with the words highlighted;
// clicking opens that chat at the message.

import React, { useEffect, useState } from "react"
import { format, isToday, isYesterday } from "date-fns"
import { Hash, MessageSquare } from "lucide-react"
import { cn } from "@/lib/utils"
import { cleanQuery, snippet, type SearchHit } from "@/lib/team-chat/search"

interface MessageSearchResultsProps {
  query: string
  /** Only this chat (the in-chat search). */
  roomId?: string
  onOpen: (hit: SearchHit) => void
  className?: string
}

function when(iso: string): string {
  const d = new Date(iso)
  if (isToday(d)) return format(d, "h:mm a")
  if (isYesterday(d)) return "Yesterday"
  return format(d, d.getFullYear() === new Date().getFullYear() ? "d MMM" : "d MMM yyyy")
}

export function MessageSearchResults({ query, roomId, onOpen, className }: MessageSearchResultsProps) {
  const q = cleanQuery(query)
  const [state, setState] = useState<{ key: string; hits: SearchHit[]; more: boolean; error: boolean } | null>(null)
  const key = `${roomId ?? "*"}|${q ?? ""}`

  useEffect(() => {
    if (!q) return
    let live = true
    const t = setTimeout(() => {
      const params = new URLSearchParams({ q })
      if (roomId) params.set("room", roomId)
      fetch(`/api/team-chat/search?${params}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d) => live && setState({ key, hits: d.results || [], more: Boolean(d.more), error: false }))
        .catch(() => live && setState({ key, hits: [], more: false, error: true }))
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [q, roomId, key])

  if (!q) {
    return query.trim() ? <p className={cn("px-3 py-2 text-[11px] text-muted-foreground", className)}>Type at least 2 letters to search messages.</p> : null
  }
  const ready = state?.key === key
  return (
    <div className={className} aria-live="polite">
      {!ready ? (
        <p className="px-3 py-2 text-[11px] text-muted-foreground">Searching messages…</p>
      ) : state.error ? (
        <p className="px-3 py-2 text-[11px] text-destructive">Search didn&apos;t work. Try again.</p>
      ) : state.hits.length === 0 ? (
        <p className="px-3 py-2 text-[11px] text-muted-foreground">No messages with &quot;{q}&quot;.</p>
      ) : (
        <ul className="space-y-0.5">
          {state.hits.map((h) => {
            const s = snippet(h.content, q)
            return (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => onOpen(h)}
                  className="w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none"
                >
                  <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    {!roomId && (
                      <>
                        {h.is_direct ? <MessageSquare className="h-3 w-3 shrink-0" /> : <Hash className="h-3 w-3 shrink-0" />}
                        <span className="truncate font-semibold text-foreground">{h.is_direct ? h.room_label : h.room_label.replace(/^#/, "")}</span>
                        <span aria-hidden>·</span>
                      </>
                    )}
                    <span className="truncate">{h.sender_name}</span>
                    <span className="ml-auto shrink-0">{when(h.created_at)}</span>
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-foreground/90 [overflow-wrap:anywhere]">
                    {s.before}
                    {s.match && <mark className="rounded-sm bg-amber-300/60 px-0.5 text-foreground dark:bg-amber-400/40">{s.match}</mark>}
                    {s.after}
                  </span>
                </button>
              </li>
            )
          })}
          {state.more && <li className="px-3 py-1.5 text-[11px] text-muted-foreground">Showing the 50 newest. Add more words to narrow it down.</li>}
        </ul>
      )}
    </div>
  )
}
