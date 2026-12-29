"use client"

import React, { useState } from "react"
import { cn } from "@/lib/utils"
import {
  Hash,
  Plus,
  Search,
  Shield,
  Crown,
  UserCog,
  MessageSquarePlus,
  BellOff,
  Archive,
  ChevronRight,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { toast } from "sonner"
import type { TeamRoom, TeamMessageSender } from "@/types"
import { MessageSearchResults } from "./message-search-results"
import { RoomMenu } from "./room-menu"
import { isMuted, type MuteChoice, type RoomPref } from "@/lib/team-chat/prefs"
import type { SearchHit } from "@/lib/team-chat/search"

export interface TeammateMember extends TeamMessageSender {
  agent_status?: string | null
}

interface TeamChannelListProps {
  rooms: TeamRoom[]
  directMessages?: TeamRoom[]
  teammates?: TeammateMember[]
  activeRoomId: string | null
  onSelectRoom: (roomId: string) => void
  onRoomCreated: (newRoom: TeamRoom) => void
  onStartDM?: (targetUserId: string) => Promise<void>
  userRole?: string
  loading?: boolean
  unreadCounts?: Record<string, number>
  onlineUserIds?: Set<string>
  /** Width / visibility from the page (full screen on phones). */
  className?: string
  /** A message found by the search was clicked. */
  onOpenMessage?: (hit: SearchHit) => void
  /** My mute / archive settings per chat (migration 110; menus hidden without it). */
  prefs?: Record<string, RoomPref>
  prefsReady?: boolean
  onMute?: (roomId: string, choice: MuteChoice | null) => void
  onArchive?: (roomId: string, archived: boolean) => void
}

export function TeamChannelList({
  rooms,
  directMessages = [],
  teammates = [],
  activeRoomId,
  onSelectRoom,
  onRoomCreated,
  onStartDM,
  userRole = "agent",
  loading = false,
  unreadCounts = {},
  onlineUserIds,
  className = "w-72",
  onOpenMessage,
  prefs = {},
  prefsReady = false,
  onMute,
  onArchive,
}: TeamChannelListProps) {
  const [showArchived, setShowArchived] = useState(false)
  const archivedIds = new Set(Object.values(prefs).filter((p) => p.archived_at).map((p) => p.room_id))
  const [searchQuery, setSearchQuery] = useState("")
  const [createChannelOpen, setCreateChannelOpen] = useState(false)
  const [startDmOpen, setStartDmOpen] = useState(false)
  const [newRoomName, setNewRoomName] = useState("")
  const [newRoomDesc, setNewRoomDesc] = useState("")
  const [creating, setCreating] = useState(false)
  const [startingDmUserId, setStartingDmUserId] = useState<string | null>(null)
  const [dmSearchQuery, setDmSearchQuery] = useState("")

  const isOwnerOrAdmin = userRole === "owner" || userRole === "admin"

  // Separate channels and direct messages (in case rooms contains both or separate arrays are provided)
  const channelList = rooms.filter((r) => !r.is_direct)
  const dmList = directMessages.length > 0 ? directMessages : rooms.filter((r) => r.is_direct)

  const query = searchQuery.toLowerCase().trim()
  const visible = (id: string) => Boolean(query) || !archivedIds.has(id)
  const archivedRooms = [...channelList, ...dmList].filter((r) => archivedIds.has(r.id))
  const archivedUnread = archivedRooms.reduce((n, r) => n + (unreadCounts[r.id] || 0), 0)
  const filteredChannels = channelList.filter((r) =>
    visible(r.id) && r.name.toLowerCase().includes(query)
  )
  const filteredDms = dmList.filter((dm) => {
    if (!visible(dm.id)) return false
    const partnerName = dm.dm_partner?.full_name?.toLowerCase() || ""
    const partnerEmail = dm.dm_partner?.email?.toLowerCase() || ""
    return partnerName.includes(query) || partnerEmail.includes(query)
  })

  const filteredTeammates = teammates.filter((t) => {
    const name = t.full_name?.toLowerCase() || ""
    const email = t.email?.toLowerCase() || ""
    const q = dmSearchQuery.toLowerCase().trim()
    return name.includes(q) || email.includes(q)
  })

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newRoomName.trim()) {
      toast.error("Please enter a channel name")
      return
    }

    setCreating(true)
    try {
      const res = await fetch("/api/team-chat/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newRoomName,
          description: newRoomDesc,
        }),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || "Failed to create channel")
      }

      toast.success(`Channel #${data.room.name} created!`)
      setNewRoomName("")
      setNewRoomDesc("")
      setCreateChannelOpen(false)
      onRoomCreated(data.room)
      onSelectRoom(data.room.id)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create channel")
    } finally {
      setCreating(false)
    }
  }

  const handleSelectTeammateForDM = async (teammate: TeammateMember) => {
    setStartingDmUserId(teammate.user_id)
    try {
      if (onStartDM) {
        await onStartDM(teammate.user_id)
      } else {
        const res = await fetch("/api/team-chat/direct-messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ target_user_id: teammate.user_id }),
        })
        const data = await res.json()
        if (!res.ok) {
          throw new Error(data.error || "Failed to open direct message")
        }
        onRoomCreated(data.room)
        onSelectRoom(data.room.id)
      }
      setStartDmOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start direct message")
    } finally {
      setStartingDmUserId(null)
    }
  }

  return (
    <div className={cn("flex h-full flex-col shrink-0 border-r border-border/60 bg-card/60 backdrop-blur-sm select-none", className)}>
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border/60 p-4">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Team Chat
          </h2>
          <p className="text-[11px] text-muted-foreground">
            Channels & Direct Messages
          </p>
        </div>
      </div>

      {/* Global Search */}
      <div className="p-3 pb-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            id="team-chat-find"
            placeholder="Search chats & messages... (Alt+K)"
            aria-label="Search chats and messages"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter opens the first match; Esc clears.
              if (e.key === "Enter") {
                const first = filteredChannels[0] ?? filteredDms[0]
                if (first) {
                  e.preventDefault()
                  onSelectRoom(first.id)
                  setSearchQuery("")
                }
              } else if (e.key === "Escape") {
                setSearchQuery("")
              }
            }}
            className="h-8 pl-8 text-xs bg-muted/40 border-border/60 focus-visible:ring-1"
          />
        </div>
      </div>

      {/* Scrollable Channels & DMs */}
      <div className="flex-1 overflow-y-auto px-2 py-1 space-y-4">
        {/* SECTION 1: PUBLIC CHANNELS */}
        <div>
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/80">
              Channels ({filteredChannels.length})
            </span>
            {isOwnerOrAdmin && (
              <button
                type="button"
                onClick={() => setCreateChannelOpen(true)}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                title="Create Channel"
                aria-label="Create channel"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="mt-1 space-y-0.5">
            {loading && channelList.length === 0 ? (
              <div className="p-2 text-center text-xs text-muted-foreground">
                Loading channels...
              </div>
            ) : filteredChannels.length === 0 ? (
              <div className="p-2 text-center text-[11px] text-muted-foreground">
                No channels found
              </div>
            ) : (
              filteredChannels.map((room) => {
                const isActive = room.id === activeRoomId
                const muted = isMuted(prefs[room.id])
                return (
                  <div key={room.id} className="group/row relative">
                  <button
                    onClick={() => onSelectRoom(room.id)}
                    className={cn(
                      "group flex w-full items-center justify-between rounded-lg px-2.5 py-2.5 md:py-1.5 text-left text-sm md:text-xs transition-colors",
                      isActive
                        ? "bg-primary text-primary-foreground font-medium shadow-xs"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Hash
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isActive
                            ? "text-primary-foreground"
                            : "text-muted-foreground group-hover:text-primary"
                        )}
                      />
                      <span className="truncate">{room.name}</span>
                      {muted && <BellOff className="h-3 w-3 shrink-0 opacity-60" aria-label="Muted" />}
                    </div>
                    {!isActive && unreadCounts[room.id] ? (
                      <span className={cn("flex h-4 min-w-4 items-center justify-center rounded-full text-[10px] font-bold px-1 shrink-0", muted ? "bg-muted-foreground/30 text-foreground" : "bg-primary text-primary-foreground")}>
                        {unreadCounts[room.id] > 99 ? "99+" : unreadCounts[room.id]}
                      </span>
                    ) : null}
                  </button>
                    {prefsReady && onMute && onArchive && (
                      <RoomMenu
                        roomLabel={room.name}
                        pref={prefs[room.id]}
                        onMute={(c) => onMute(room.id, c)}
                        onArchive={(a) => onArchive(room.id, a)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 bg-card opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[popup-open]:opacity-100 pointer-coarse:opacity-100"
                      />
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* SECTION 2: DIRECT MESSAGES (1-ON-1) */}
        <div>
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/80">
              Direct Messages ({filteredDms.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setDmSearchQuery("")
                setStartDmOpen(true)
              }}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              title="New Direct Message"
              aria-label="New direct message"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 text-primary" />
            </button>
          </div>

          <div className="mt-1 space-y-0.5">
            {filteredDms.length === 0 ? (
              <button
                type="button"
                onClick={() => {
                  setDmSearchQuery("")
                  setStartDmOpen(true)
                }}
                className="w-full text-left p-2 rounded-lg border border-dashed border-border/80 hover:bg-muted/40 transition-colors"
              >
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <MessageSquarePlus className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span>Start 1-on-1 chat...</span>
                </div>
              </button>
            ) : (
              filteredDms.map((dm) => {
                const isActive = dm.id === activeRoomId
                const partner = dm.dm_partner
                const partnerName = partner?.full_name || "Teammate"
                const initials = partnerName
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase()
                const isOnline = Boolean((partner?.user_id && onlineUserIds?.has(partner.user_id)) || partner?.agent_status === "online")
                const isBusy = partner?.agent_status === "busy"

                const muted = isMuted(prefs[dm.id])
                return (
                  <div key={dm.id} className="group/row relative">
                  <button
                    onClick={() => onSelectRoom(dm.id)}
                    className={cn(
                      "group flex w-full items-center justify-between rounded-lg px-2.5 py-2.5 md:py-1.5 text-left text-sm md:text-xs transition-colors",
                      isActive
                        ? "bg-primary text-primary-foreground font-medium shadow-xs"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="relative shrink-0">
                        <Avatar className="h-5 w-5 border border-border/60">
                          <AvatarImage src={partner?.avatar_url || undefined} />
                          <AvatarFallback
                            className={cn(
                              "text-[9px] font-semibold",
                              isActive
                                ? "bg-primary-foreground/20 text-primary-foreground"
                                : "bg-muted text-foreground"
                            )}
                          >
                            {initials}
                          </AvatarFallback>
                        </Avatar>
                        {/* Presence Dot */}
                        <span
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-card ring-1 ring-background",
                            isBusy
                              ? "bg-rose-500"
                              : isOnline
                                ? "bg-emerald-500"
                                : "bg-muted-foreground/40"
                          )}
                          title={isBusy ? "Busy" : isOnline ? "Online" : "Offline"}
                        />
                      </div>
                      <span className="truncate">{partnerName}</span>
                      {muted && <BellOff className="h-3 w-3 shrink-0 opacity-60" aria-label="Muted" />}
                    </div>

                    {!isActive && unreadCounts[dm.id] ? (
                      <span className={cn("flex h-4 min-w-4 items-center justify-center rounded-full text-[10px] font-bold px-1 shrink-0", muted ? "bg-muted-foreground/30 text-foreground" : "bg-primary text-primary-foreground")}>
                        {unreadCounts[dm.id] > 99 ? "99+" : unreadCounts[dm.id]}
                      </span>
                    ) : partner?.account_role && !isActive ? (
                      <span className="text-[9px] font-mono px-1 py-0.2 rounded bg-muted/60 text-muted-foreground shrink-0 uppercase">
                        {partner.account_role === "owner" ? "Owner" : partner.account_role === "admin" ? "Lead" : "Agent"}
                      </span>
                    ) : null}
                  </button>
                    {prefsReady && onMute && onArchive && (
                      <RoomMenu
                        roomLabel={partnerName}
                        pref={prefs[dm.id]}
                        onMute={(c) => onMute(dm.id, c)}
                        onArchive={(a) => onArchive(dm.id, a)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 bg-card opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[popup-open]:opacity-100 pointer-coarse:opacity-100"
                      />
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* ARCHIVED (collapsed; hidden while searching, since search includes them) */}
        {!query && archivedRooms.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider text-muted-foreground/80 hover:bg-muted/50"
              aria-expanded={showArchived}
            >
              <Archive className="h-3.5 w-3.5" />
              Archived ({archivedRooms.length})
              {archivedUnread > 0 && (
                <span className="ml-1 rounded-full bg-muted-foreground/30 px-1.5 text-[10px] normal-case tracking-normal text-foreground">{archivedUnread}</span>
              )}
              <ChevronRight className={cn("ml-auto h-3.5 w-3.5 transition-transform", showArchived && "rotate-90")} />
            </button>
            {showArchived && (
              <div className="mt-1 space-y-0.5">
                {archivedRooms.map((r) => {
                  const label = r.is_direct ? r.dm_partner?.full_name || "Teammate" : r.name
                  const isActive = r.id === activeRoomId
                  return (
                    <div key={r.id} className="group/row relative">
                      <button
                        type="button"
                        onClick={() => onSelectRoom(r.id)}
                        className={cn(
                          "flex w-full items-center justify-between rounded-lg px-2.5 py-2.5 md:py-1.5 text-left text-sm md:text-xs transition-colors",
                          isActive ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {r.is_direct ? <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" /> : <Hash className="h-3.5 w-3.5 shrink-0" />}
                          <span className="truncate">{label}</span>
                        </span>
                        {!isActive && unreadCounts[r.id] ? (
                          <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-muted-foreground/30 px-1 text-[10px] font-bold text-foreground shrink-0">
                            {unreadCounts[r.id] > 99 ? "99+" : unreadCounts[r.id]}
                          </span>
                        ) : null}
                      </button>
                      {prefsReady && onMute && onArchive && (
                        <RoomMenu
                          roomLabel={label}
                          pref={prefs[r.id]}
                          onMute={(c) => onMute(r.id, c)}
                          onArchive={(a) => onArchive(r.id, a)}
                          className="absolute right-1 top-1/2 -translate-y-1/2 bg-card opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[popup-open]:opacity-100 pointer-coarse:opacity-100"
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* SECTION 3: MESSAGES IN ALL CHATS (while searching) */}
        {onOpenMessage && searchQuery.trim() && (
          <div>
            <div className="px-2 py-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground/80">Messages</span>
            </div>
            <MessageSearchResults
              query={searchQuery}
              onOpen={onOpenMessage}
            />
          </div>
        )}
      </div>

      {/* Role Footer */}
      <div className="border-t border-border/60 p-3 bg-muted/20">
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {userRole === "owner" ? (
            <Crown className="h-3.5 w-3.5 text-amber-500 shrink-0" />
          ) : userRole === "admin" ? (
            <Shield className="h-3.5 w-3.5 text-primary shrink-0" />
          ) : (
            <UserCog className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          )}
          <span className="truncate capitalize">
            {userRole === "owner"
              ? "Account Owner"
              : userRole === "admin"
                ? "Team Leader"
                : "Team Member"}
          </span>
        </div>
      </div>

      {/* MODAL 1: Create Public Channel */}
      <Dialog open={createChannelOpen} onOpenChange={setCreateChannelOpen}>
        <DialogContent className="max-w-md">
          <form onSubmit={handleCreateChannel}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Hash className="h-5 w-5 text-primary" />
                Create Team Channel
              </DialogTitle>
              <DialogDescription className="text-xs">
                Create a dedicated internal group room for your team (e.g. sales, support, filings).
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-1.5">
                <Label htmlFor="room-name" className="text-xs font-medium">
                  Channel Name <span className="text-destructive">*</span>
                </Label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 text-muted-foreground text-sm font-mono">#</span>
                  <Input
                    id="room-name"
                    placeholder="sales-updates"
                    value={newRoomName}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    className="pl-7 text-sm font-mono"
                    autoFocus
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Letters, numbers, and hyphens only.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="room-desc" className="text-xs font-medium">
                  Description <span className="text-muted-foreground text-[10px]">(Optional)</span>
                </Label>
                <Textarea
                  id="room-desc"
                  placeholder="What is this channel about?"
                  value={newRoomDesc}
                  onChange={(e) => setNewRoomDesc(e.target.value)}
                  className="text-xs resize-none"
                  rows={2}
                />
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateChannelOpen(false)}
                disabled={creating}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating || !newRoomName.trim()}>
                {creating ? "Creating..." : "Create Channel"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL 2: Start Direct Message Teammate Picker */}
      <Dialog open={startDmOpen} onOpenChange={setStartDmOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquarePlus className="h-5 w-5 text-primary" />
              Start Direct Message
            </DialogTitle>
            <DialogDescription className="text-xs">
              Chat 1-on-1 with any team member in your organization.
            </DialogDescription>
          </DialogHeader>

          <div className="py-2 space-y-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Find teammate by name or email..."
                value={dmSearchQuery}
                onChange={(e) => setDmSearchQuery(e.target.value)}
                className="h-9 pl-8 text-xs bg-muted/30"
                autoFocus
              />
            </div>

            <div className="max-h-64 overflow-y-auto space-y-1 pr-1">
              {filteredTeammates.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  {dmSearchQuery
                    ? `No teammates match "${dmSearchQuery}"`
                    : "No other teammates available in this account"}
                </div>
              ) : (
                filteredTeammates.map((teammate) => {
                  const initials = (teammate.full_name || "TM")
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()
                  const isOnline = Boolean((teammate.user_id && onlineUserIds?.has(teammate.user_id)) || teammate.agent_status === "online")
                  const isBusy = teammate.agent_status === "busy"
                  const isStarting = startingDmUserId === teammate.user_id

                  return (
                    <button
                      key={teammate.user_id}
                      type="button"
                      disabled={isStarting}
                      onClick={() => handleSelectTeammateForDM(teammate)}
                      className="w-full flex items-center justify-between p-2 rounded-xl border border-border/50 hover:border-primary/40 hover:bg-muted/60 transition-all text-left group cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative shrink-0">
                          <Avatar className="h-8 w-8 border border-border">
                            <AvatarImage src={teammate.avatar_url || undefined} />
                            <AvatarFallback className="text-xs bg-primary/10 text-primary font-medium">
                              {initials}
                            </AvatarFallback>
                          </Avatar>
                          <span
                            className={cn(
                              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-background",
                              isBusy
                                ? "bg-rose-500"
                                : isOnline
                                  ? "bg-emerald-500"
                                  : "bg-muted-foreground/40"
                            )}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-xs text-foreground group-hover:text-primary transition-colors truncate">
                            {teammate.full_name || "Team Member"}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {teammate.email || teammate.account_role || "Teammate"}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground capitalize">
                          {teammate.account_role || "agent"}
                        </span>
                        {isOnline && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                            Online
                          </span>
                        )}
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setStartDmOpen(false)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

