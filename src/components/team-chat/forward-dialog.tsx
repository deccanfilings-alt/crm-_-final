"use client"

// Forward a message to up to 5 chats (channels and direct messages).

import React, { useMemo, useState } from "react"
import { Check, Forward, Hash, Search } from "lucide-react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import { MAX_FORWARD_TARGETS } from "@/lib/team-chat/prefs"
import { plainText } from "@/lib/team-chat/search"
import type { TeamMessage, TeamRoom } from "@/types"

interface ForwardDialogProps {
  message: TeamMessage | null
  rooms: TeamRoom[]
  onClose: () => void
  /** After sending: the chats it went to. */
  onSent?: (roomIds: string[]) => void
}

const roomName = (r: TeamRoom) => (r.is_direct ? r.dm_partner?.full_name || "Direct message" : r.name)

export function ForwardDialog({ message, rooms, onClose, onSent }: ForwardDialogProps) {
  const [picked, setPicked] = useState<string[]>([])
  const [q, setQ] = useState("")
  const [sending, setSending] = useState(false)

  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return rooms.filter((r) => !t || roomName(r).toLowerCase().includes(t))
  }, [rooms, q])

  const close = () => {
    setPicked([])
    setQ("")
    onClose()
  }

  const toggle = (id: string) =>
    setPicked((p) => {
      if (p.includes(id)) return p.filter((x) => x !== id)
      if (p.length >= MAX_FORWARD_TARGETS) {
        toast.info(`You can forward to ${MAX_FORWARD_TARGETS} chats at a time`)
        return p
      }
      return [...p, id]
    })

  const send = async () => {
    if (!message || picked.length === 0) return
    setSending(true)
    try {
      const res = await fetch("/api/team-chat/forward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: message.id, room_ids: picked }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Could not forward")
      const n = data.sent?.length ?? 0
      if (data.failed?.length) toast.warning(`Forwarded to ${n}; ${data.failed.length} didn't go through`)
      else toast.success(n === 1 ? "Forwarded" : `Forwarded to ${n} chats`)
      onSent?.((data.sent ?? []).map((s: { room_id: string }) => s.room_id))
      close()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not forward")
    } finally {
      setSending(false)
    }
  }

  const preview = message
    ? message.content && message.content !== "[Attachment]"
      ? plainText(message.content)
      : `📎 ${message.attachments?.length ?? 0} file(s)`
    : ""

  return (
    <Dialog open={Boolean(message)} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Forward className="h-4 w-4" /> Forward message
          </DialogTitle>
          <DialogDescription className="line-clamp-2">{preview}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats..." className="h-8 pl-8 text-xs" aria-label="Search chats" autoFocus />
        </div>
        <ul className="max-h-72 space-y-0.5 overflow-y-auto" role="listbox" aria-multiselectable aria-label="Chats">
          {list.map((r) => {
            const on = picked.includes(r.id)
            return (
              <li key={r.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => toggle(r.id)}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted", on && "bg-primary/10")}
                >
                  {r.is_direct ? (
                    <Avatar className="h-7 w-7">
                      <AvatarImage src={r.dm_partner?.avatar_url || undefined} />
                      <AvatarFallback className="text-[10px]">{roomName(r).slice(0, 2).toUpperCase()}</AvatarFallback>
                    </Avatar>
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-muted">
                      <Hash className="h-3.5 w-3.5 text-muted-foreground" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{roomName(r)}</span>
                  <span className={cn("flex h-5 w-5 items-center justify-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>
                    {on && <Check className="h-3 w-3" />}
                  </span>
                </button>
              </li>
            )
          })}
          {list.length === 0 && <li className="py-6 text-center text-xs text-muted-foreground">No chats found</li>}
        </ul>
        <DialogFooter>
          <span className="mr-auto self-center text-xs text-muted-foreground">
            {picked.length}/{MAX_FORWARD_TARGETS} chosen
          </span>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={send} disabled={picked.length === 0 || sending}>
            <Forward className="mr-1.5 h-4 w-4" />
            {sending ? "Forwarding…" : "Forward"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
