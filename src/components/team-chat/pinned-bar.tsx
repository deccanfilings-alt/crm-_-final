"use client"

// Pinned messages under the chat header (WhatsApp style): shows one pin;
// clicking goes to that message and moves on to the next pin. Unpin on the
// right; "1 of 3" when there are several.

import React, { useState } from "react"
import { Pin, X } from "lucide-react"
import { plainText } from "@/lib/team-chat/search"

export interface PinnedMessage {
  id: string
  content: string
  attachments?: { name?: string }[] | null
  sender_name: string
  pinned_by_name?: string | null
}

interface PinnedBarProps {
  pins: PinnedMessage[]
  onJump: (messageId: string) => void
  onUnpin: (messageId: string) => void
}

export function PinnedBar({ pins, onJump, onUnpin }: PinnedBarProps) {
  const [i, setI] = useState(0)
  if (pins.length === 0) return null
  const k = Math.min(i, pins.length - 1)
  const p = pins[k]
  const text = p.content && p.content !== "[Attachment]" ? plainText(p.content) : `📎 ${p.attachments?.[0]?.name || "Attachment"}`
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border/60 bg-card/70 px-3 py-1.5 sm:px-6">
      {pins.length > 1 && (
        <span className="flex flex-col gap-0.5" aria-hidden>
          {pins.map((x, n) => (
            <span key={x.id} className={n === k ? "h-2.5 w-0.5 rounded bg-primary" : "h-2.5 w-0.5 rounded bg-muted-foreground/30"} />
          ))}
        </span>
      )}
      <Pin className="h-3.5 w-3.5 shrink-0 text-primary" />
      <button
        type="button"
        onClick={() => {
          onJump(p.id)
          setI((k + 1) % pins.length)
        }}
        className="min-w-0 flex-1 text-left"
        title={p.pinned_by_name ? `Pinned by ${p.pinned_by_name}. Click to go to the message.` : "Go to the message"}
      >
        <span className="block text-[11px] font-semibold text-primary">
          Pinned{pins.length > 1 ? ` · ${k + 1} of ${pins.length}` : ""}
        </span>
        <span className="block truncate text-xs text-foreground/90">
          <span className="font-medium">{p.sender_name}:</span> {text}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onUnpin(p.id)}
        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        aria-label="Unpin this message"
        title="Unpin"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
