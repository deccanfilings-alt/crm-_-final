"use client"

// "Remind me about this message" (migration 111): only you get the reminder.

import React, { useState } from "react"
import { AlarmClock, BellOff } from "lucide-react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { plainText } from "@/lib/team-chat/search"
import { NEEDS_111, REMIND_CHOICES, remindAt, reminderLabel } from "@/lib/team-chat/threads"
import type { TeamMessage } from "@/types"

interface RemindDialogProps {
  message: TeamMessage | null
  onClose: () => void
  /** Saved (an ISO time) or cancelled (null). */
  onChanged: (messageId: string, at: string | null) => void
}

/** "2026-12-29T16:30" for a datetime-local box, in this device's time. */
function localInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function RemindDialog({ message, onClose, onChanged }: RemindDialogProps) {
  const [custom, setCustom] = useState("")
  const [saving, setSaving] = useState(false)
  const [shownFor, setShownFor] = useState<string | null>(null)
  // A new message: start the custom box at an hour from now.
  if ((message?.id ?? null) !== shownFor) {
    setShownFor(message?.id ?? null)
    if (message) setCustom(localInput(remindAt("1h")))
  }

  const save = async (at: Date) => {
    if (!message) return
    setSaving(true)
    try {
      const res = await fetch("/api/team-chat/reminders", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: message.id, remind_at: at.toISOString() }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 409 ? NEEDS_111 : d.error || "Could not save the reminder")
      onChanged(message.id, d.reminder.remind_at)
      toast.success(`I'll remind you ${reminderLabel(d.reminder.remind_at).replace(/^Today/, "today").replace(/^Tomorrow/, "tomorrow")}`)
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the reminder")
    } finally {
      setSaving(false)
    }
  }

  const cancel = async () => {
    if (!message) return
    setSaving(true)
    try {
      const res = await fetch(`/api/team-chat/reminders?message_id=${message.id}`, { method: "DELETE" })
      if (!res.ok) throw new Error("Could not cancel the reminder")
      onChanged(message.id, null)
      toast.success("Reminder cancelled")
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not cancel the reminder")
    } finally {
      setSaving(false)
    }
  }

  const preview = message ? plainText(message.content || "").slice(0, 140) || "A message with files" : ""

  return (
    <Dialog open={Boolean(message)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlarmClock className="h-4 w-4 text-orange-500" /> Remind me
          </DialogTitle>
          <DialogDescription className="line-clamp-2">{preview}</DialogDescription>
        </DialogHeader>

        {message?.my_reminder_at && (
          <p className="rounded-md bg-orange-500/10 px-2.5 py-1.5 text-xs text-orange-700 dark:text-orange-300">
            Set for {reminderLabel(message.my_reminder_at)}
          </p>
        )}

        <div className="grid gap-1.5">
          {REMIND_CHOICES.map((c) => (
            <Button key={c.id} variant="outline" className="justify-start" disabled={saving} onClick={() => void save(remindAt(c.id))}>
              {c.label}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Input
            type="datetime-local"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            aria-label="Pick a date and time"
            className="flex-1"
          />
          <Button
            disabled={saving || !custom}
            onClick={() => {
              const d = new Date(custom)
              if (Number.isNaN(d.getTime())) return
              void save(d)
            }}
          >
            Set
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">Only you get this reminder, in the bell and as a pop-up.</p>

        {message?.my_reminder_at && (
          <DialogFooter>
            <Button variant="ghost" className="text-destructive" disabled={saving} onClick={() => void cancel()}>
              <BellOff className="mr-1.5 h-4 w-4" /> Cancel reminder
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
