"use client"

// Per-chat menu: Mute (8 hours / 1 week / Always) or Unmute, Archive or
// Unarchive. These are each person's own settings (migration 110).

import React from "react"
import { Archive, ArchiveRestore, Bell, BellOff, MoreHorizontal } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { MUTE_CHOICES, isMuted, muteLabel, type MuteChoice, type RoomPref } from "@/lib/team-chat/prefs"

interface RoomMenuProps {
  roomLabel: string
  pref?: RoomPref | null
  onMute: (choice: MuteChoice | null) => void
  onArchive: (archived: boolean) => void
  className?: string
  /** Trigger icon size. */
  size?: "sm" | "md"
}

export function RoomMenu({ roomLabel, pref, onMute, onArchive, className, size = "sm" }: RoomMenuProps) {
  const muted = isMuted(pref)
  const archived = Boolean(pref?.archived_at)
  const label = muteLabel(pref)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[popup-open]:bg-muted",
          size === "sm" ? "h-6 w-6" : "h-8 w-8",
          className,
        )}
        aria-label={`Options for ${roomLabel}`}
        title="Mute, archive"
        onClick={(e) => e.stopPropagation()}
      >
        <MoreHorizontal className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {label && <p className="px-2 py-1 text-[11px] text-muted-foreground">{label}</p>}
        {muted ? (
          <DropdownMenuItem onClick={() => onMute(null)}>
            <Bell className="h-4 w-4" /> Unmute
          </DropdownMenuItem>
        ) : (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <BellOff className="h-4 w-4" /> Mute alerts
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {MUTE_CHOICES.map((c) => (
                <DropdownMenuItem key={c.id} onClick={() => onMute(c.id)}>
                  {c.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuSeparator />
        {archived ? (
          <DropdownMenuItem onClick={() => onArchive(false)}>
            <ArchiveRestore className="h-4 w-4" /> Unarchive
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => onArchive(true)}>
            <Archive className="h-4 w-4" /> Archive chat
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
