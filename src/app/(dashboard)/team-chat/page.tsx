"use client"

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react"
import { format, isSameDay, isToday, isYesterday } from "date-fns"
import { findFirstUnreadIndex } from "@/lib/team-chat/unread-utils"
import { useAuth } from "@/hooks/use-auth"
import { createClient } from "@/lib/supabase/client"
import { TeamChannelList, type TeammateMember } from "@/components/team-chat/team-channel-list"
import { TeamMessageBubble } from "@/components/team-chat/team-message-bubble"
import { TeamMessageComposer } from "@/components/team-chat/team-message-composer"
import { ContactPreviewModal } from "@/components/team-chat/contact-preview-modal"
import { ConvertToTaskModal } from "@/components/team-chat/convert-to-task-modal"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Input } from "@/components/ui/input"
import {
  Hash,
  Users,
  MessageSquare,
  Shield,
  Crown,
  UserCog,
  MessageSquarePlus,
  Search,
  X,
  Eye,
  ArrowLeft,
  Images,
  BellOff,
  Phone,
  Video,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import type { TeamRoom, TeamMessage, TaggedContactInfo, TeamChatAttachment } from "@/types"
import { TEAM_CHAT_READ_EVENT } from "@/hooks/use-team-chat-unread"
import { mergeRead, seenForMyLatest, seenLabel, type SeenRead } from "@/lib/team-chat/seen"
import { MediaViewer } from "@/components/media/media-viewer"
import { MediaGalleryContext } from "@/components/media/gallery-context"
import { MediaPanel } from "@/components/media/media-panel"
import { MessageSearchResults } from "@/components/team-chat/message-search-results"
import { PinnedBar, type PinnedMessage } from "@/components/team-chat/pinned-bar"
import { ForwardDialog } from "@/components/team-chat/forward-dialog"
import { RoomMenu } from "@/components/team-chat/room-menu"
import { ThreadPanel } from "@/components/team-chat/thread-panel"
import { RemindDialog } from "@/components/team-chat/remind-dialog"
import { useCalls } from "@/components/calls/call-provider"
import { ChannelCallBanner } from "@/components/calls/channel-call-banner"
import { NEEDS_110, isMuted, muteLabel, type MuteChoice, type RoomPref } from "@/lib/team-chat/prefs"
import type { SearchHit } from "@/lib/team-chat/search"
import { teamChatGallery, teamChatPanel } from "@/lib/team-chat/media"
import type { ChatMedia } from "@/lib/media/panel"
import { TEMP_PREFIX, isEchoOfPending, lastEditable, setLocalStatus, settleSent, withPending } from "@/lib/team-chat/outbox"

function playNotificationChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = "sine"
    osc.frequency.setValueAtTime(587.33, ctx.currentTime) // D5
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08) // A5
    gain.gain.setValueAtTime(0.12, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.35)
  } catch {
    // Ignore audio restrictions
  }
}


function DateSeparator({ date }: { date: Date }) {
  const label = isToday(date)
    ? "Today"
    : isYesterday(date)
    ? "Yesterday"
    : format(date, "EEE, d MMM yyyy")

  return (
    <div className="my-3 flex justify-center select-none">
      <span className="rounded-full bg-muted px-3 py-0.5 text-[11px] font-medium text-muted-foreground shadow-2xs">
        {label}
      </span>
    </div>
  )
}

export default function TeamChatPage() {
  const { user, profile, accountRole } = useAuth()
  const calls = useCalls()
  const [rooms, setRooms] = useState<TeamRoom[]>([])
  const [directMessages, setDirectMessages] = useState<TeamRoom[]>([])
  const [teammates, setTeammates] = useState<TeammateMember[]>([])
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null)
  const [messages, setMessages] = useState<TeamMessage[]>([])
  // Which chat `messages` were loaded for (search jumps wait for the right one).
  const [messagesRoomId, setMessagesRoomId] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [showScrollDown, setShowScrollDown] = useState(false)
  const [currentRoomLastReadAt, setCurrentRoomLastReadAt] = useState<string | null>(null)
  const roomLastReadMap = useRef<Map<string, string | null>>(new Map())
  const readDebounceTimerRef = useRef<NodeJS.Timeout | null>(null)
  // "Seen": everyone else's read time in the open chat, and my last one (sent to others live).
  const [reads, setReads] = useState<SeenRead[]>([])
  const myLastReadRef = useRef<{ roomId: string; at: string } | null>(null)

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<TeamMessage[]>(messages)
  messagesRef.current = messages
  const hasMoreRef = useRef(false)
  hasMoreRef.current = hasMore
  const loadingOlderRef = useRef(false)
  loadingOlderRef.current = loadingOlder
  const activeRoomIdRef = useRef(activeRoomId)
  activeRoomIdRef.current = activeRoomId
  const userIdRef = useRef<string | null>(null)
  userIdRef.current = user?.id ?? null
  const [loadingRooms, setLoadingRooms] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [selectedContact, setSelectedContact] = useState<TaggedContactInfo | null>(null)
  const [contactModalOpen, setContactModalOpen] = useState(false)
  const [taskModalOpen, setTaskModalOpen] = useState(false)
  const [taskMessage, setTaskMessage] = useState<TeamMessage | null>(null)

  // Presence and typing
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set())
  const [typingUsers, setTypingUsers] = useState<{ id: string; name: string }[]>([])
  const typingTimeoutsRef = useRef<Record<string, NodeJS.Timeout>>({})
  const activeRoomChannelRef = useRef<any>(null)
  const lastTypingSentRef = useRef(0)

  // In-chat search and quote reply
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [replyToMessage, setReplyToMessage] = useState<TeamMessage | null>(null)

  // Per-room unread badge counts
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({})

  // Phones: the chat list fills the screen until a chat is opened (back arrow returns).
  const [mobileShowList, setMobileShowList] = useState(true)

  // Messages still sending or not sent, per temp id (src/lib/team-chat/outbox.ts).
  const pendingRef = useRef<Map<string, { msg: TeamMessage; body: Record<string, unknown> }>>(new Map())

  // ↑ in an empty box: which message to open for editing (n changes each time).
  const [editRequest, setEditRequest] = useState<{ id: string; n: number } | null>(null)

  const messagesEndRef = useRef<HTMLDivElement>(null)

  // Request browser notification permissions on mount
  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {})
    }
  }, [])

  // Combined list of rooms (channels + DMs)
  const allRooms = useMemo(() => {
    return [...rooms, ...directMessages]
  }, [rooms, directMessages])

  const activeRoom = useMemo(() => {
    return allRooms.find((r) => r.id === activeRoomId) || null
  }, [allRooms, activeRoomId])

  const memberNames = useMemo(() => {
    const map: Record<string, string> = {}
    teammates.forEach((t) => {
      if (t.user_id && t.full_name) {
        map[t.user_id] = t.full_name
      }
    })
    return map
  }, [teammates])

  const seen = useMemo(() => seenForMyLatest(messages, reads, user?.id), [messages, reads, user?.id])

  // Full-screen viewer: every photo and video loaded in this chat.
  const galleryItems = useMemo(() => teamChatGallery(messages, memberNames), [messages, memberNames])
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  // The viewer shows either the loaded messages' media or the whole chat's (from the panel).
  const [viewerFromPanel, setViewerFromPanel] = useState(false)
  const galleryApi = useMemo(
    () => ({
      open: (key: string) => {
        const k = galleryItems.findIndex((g) => g.key === key)
        if (k >= 0) {
          setViewerFromPanel(false)
          setViewerIndex(k)
        }
      },
    }),
    [galleryItems],
  )

  // Mute / archive (my own settings, migration 110) and pins (shared per chat).
  const [prefs, setPrefs] = useState<Record<string, RoomPref>>({})
  const [prefsReady, setPrefsReady] = useState(false)
  const [pins, setPins] = useState<PinnedMessage[]>([])
  const [forwardMsg, setForwardMsg] = useState<TeamMessage | null>(null)

  // Threads, "remind me" and tasks on messages (migration 111; hidden before it).
  const [phase4, setPhase4] = useState(false)
  const [thread, setThread] = useState<{ roomId: string; rootId: string } | null>(null)
  const [threadRefresh, setThreadRefresh] = useState(0)
  const threadRootRef = useRef<string | null>(null)
  threadRootRef.current = thread?.rootId ?? null
  const [remindMsg, setRemindMsg] = useState<TeamMessage | null>(null)
  useEffect(() => {
    if (!user) return
    fetch("/api/team-chat/reminders")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setPhase4(Boolean(d.ready))
      })
      .catch(() => {})
  }, [user])
  const bumpThread = useCallback(() => setThreadRefresh((n) => n + 1), [])
  /** Reload one message in the main list (task status, reminder, reply count). */
  const refreshMessage = useCallback(async (id: string) => {
    const roomId = activeRoomIdRef.current
    if (!roomId) return
    try {
      const res = await fetch(`/api/team-chat/rooms/${roomId}/messages?ids=${id}`)
      const fetched = res.ok ? ((await res.json()).messages || [])[0] : null
      if (fetched) setMessages((prev) => prev.map((m) => (m.id === fetched.id ? fetched : m)))
    } catch {
      /* the next load shows it */
    }
  }, [])
  const openThread = useCallback((m: TeamMessage) => {
    setSearchOpen(false)
    setThread({ roomId: m.room_id, rootId: m.thread_id || m.id })
  }, [])
  const handleReminderChanged = useCallback(
    (messageId: string, at: string | null) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, my_reminder_at: at } : m)))
      bumpThread()
    },
    [bumpThread],
  )
  const handleTaskDone = useCallback(
    async (m: TeamMessage) => {
      if (!m.task) return
      try {
        const res = await fetch(`/api/action-items/${m.task.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "completed" }),
        })
        const d = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(d.error || "Could not update the task")
        toast.success("Task updated")
        void refreshMessage(m.id)
        bumpThread()
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not update the task")
      }
    },
    [refreshMessage, bumpThread],
  )

  useEffect(() => {
    if (!user) return
    fetch("/api/team-chat/prefs")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return
        setPrefsReady(Boolean(d.ready))
        setPrefs(Object.fromEntries((d.prefs as RoomPref[]).map((x) => [x.room_id, x])))
      })
      .catch(() => {})
  }, [user])

  const savePref = useCallback(async (roomId: string, change: { mute?: MuteChoice | null; archived?: boolean }, done: string) => {
    try {
      const res = await fetch("/api/team-chat/prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room_id: roomId, ...change }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 409 ? NEEDS_110 : d.error || "Could not save")
      setPrefs((prev) => ({ ...prev, [roomId]: d.pref }))
      // The menu badge leaves out muted and archived chats.
      window.dispatchEvent(new Event(TEAM_CHAT_READ_EVENT))
      toast.success(done)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save")
    }
  }, [])
  const handleMute = useCallback(
    (roomId: string, choice: MuteChoice | null) =>
      savePref(roomId, { mute: choice }, choice === null ? "Alerts back on" : choice === "always" ? "Muted" : `Muted for ${choice === "8h" ? "8 hours" : "a week"}`),
    [savePref],
  )
  const handleArchive = useCallback(
    (roomId: string, archived: boolean) => savePref(roomId, { archived }, archived ? "Chat archived" : "Chat moved back"),
    [savePref],
  )

  const loadPins = useCallback(async (roomId: string) => {
    try {
      const r = await fetch(`/api/team-chat/rooms/${roomId}/pins`)
      const d = r.ok ? await r.json() : null
      if (d && activeRoomIdRef.current === roomId) setPins(d.pins || [])
    } catch {
      /* pins are optional */
    }
  }, [])
  useEffect(() => {
    setPins([])
    if (activeRoomId && prefsReady) void loadPins(activeRoomId)
  }, [activeRoomId, prefsReady, loadPins])

  const handleTogglePin = useCallback(async (m: TeamMessage) => {
    const roomId = activeRoomIdRef.current
    if (!roomId) return
    const pinned = !m.pinned_at
    try {
      const res = await fetch(`/api/team-chat/rooms/${roomId}/pins`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: m.id, pinned }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 409 ? NEEDS_110 : d.error || "Could not change the pin")
      const list: PinnedMessage[] = d.pins || []
      setPins(list)
      const ids = new Set(list.map((x) => x.id))
      setMessages((prev) =>
        prev.map((x) =>
          ids.has(x.id) ? { ...x, pinned_at: x.pinned_at || new Date().toISOString() } : x.pinned_at ? { ...x, pinned_at: null } : x,
        ),
      )
      toast.success(pinned ? "Pinned" : "Unpinned")
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change the pin")
    }
  }, [])

  // "Media, files and links" panel: the whole chat, from the server.
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelRows, setPanelRows] = useState<TeamMessage[]>([])
  const [panelLoading, setPanelLoading] = useState(false)
  const [panelPartial, setPanelPartial] = useState(false)
  const panelData: ChatMedia = useMemo(() => teamChatPanel(panelRows, memberNames), [panelRows, memberNames])
  useEffect(() => {
    setViewerIndex(null)
    setPanelOpen(false)
    setPanelRows([])
  }, [activeRoomId])
  useEffect(() => {
    if (!panelOpen || !activeRoomId) return
    const roomId = activeRoomId
    let live = true
    setPanelLoading(true)
    fetch(`/api/team-chat/rooms/${roomId}/media`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        if (!live) return
        setPanelRows(d.messages || [])
        setPanelPartial(Boolean(d.partial))
      })
      .catch(() => live && toast.error("Couldn't load this chat's files"))
      .finally(() => live && setPanelLoading(false))
    return () => {
      live = false
    }
  }, [panelOpen, activeRoomId])

  // Filter messages based on in-chat search
  // In-chat search shows a results list (whole chat, from the server); the chat itself stays as is.
  const visibleMessages = messages


// Mark active room read
  const markRoomRead = useCallback(async (roomId: string) => {
    try {
      const res = await fetch(`/api/team-chat/rooms/${roomId}/read`, { method: "POST" })
      const body = res.ok ? await res.json().catch(() => null) : null
      if (body?.last_read_at) {
        myLastReadRef.current = { roomId, at: body.last_read_at }
        // Tell the others in this chat, so their "Seen" updates now.
        activeRoomChannelRef.current?.send({
          type: "broadcast",
          event: "read",
          payload: { roomId, userId: userIdRef.current, at: body.last_read_at },
        })
      }
      // The Team Chat menu badge recounts.
      window.dispatchEvent(new Event(TEAM_CHAT_READ_EVENT))
      setUnreadCounts((prev) => ({ ...prev, [roomId]: 0 }))
    } catch (err) {
      console.error("[team-chat] Failed to mark room read:", err)
    }
  }, [])

// Mark room read when tab becomes visible
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && activeRoomIdRef.current) {
        markRoomRead(activeRoomIdRef.current)
      }
    }
    document.addEventListener("visibilitychange", handleVisibility)
    return () => document.removeEventListener("visibilitychange", handleVisibility)
  }, [markRoomRead])

  // Scroll to bottom
  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior })
  }, [])

  // Load older messages for reverse pagination
  const loadOlderMessages = useCallback(async (): Promise<boolean> => {
    if (loadingOlderRef.current || !hasMoreRef.current || !activeRoomIdRef.current) {
      return false
    }
    const currentMsgs = messagesRef.current
    if (currentMsgs.length === 0) return false

    const oldestTimestamp = currentMsgs[0].created_at
    setLoadingOlder(true)
    loadingOlderRef.current = true

    const scrollContainer = scrollContainerRef.current
    const oldScrollHeight = scrollContainer ? scrollContainer.scrollHeight : 0
    const oldScrollTop = scrollContainer ? scrollContainer.scrollTop : 0

    try {
      const res = await fetch(
        `/api/team-chat/rooms/${activeRoomIdRef.current}/messages?limit=50&before=${encodeURIComponent(oldestTimestamp)}`
      )
      if (res.ok) {
        const data = await res.json()
        const older = data.messages || []
        const more = Boolean(data.has_more)
        setHasMore(more)
        hasMoreRef.current = more

        if (older.length > 0) {
          setMessages((prev) => {
            const existingIds = new Set(prev.map((m) => m.id))
            const dedupedOlder = older.filter((m: TeamMessage) => !existingIds.has(m.id))
            return [...dedupedOlder, ...prev]
          })

          // Maintain scroll position after prepending older messages
          requestAnimationFrame(() => {
            if (scrollContainer) {
              const newScrollHeight = scrollContainer.scrollHeight
              scrollContainer.scrollTop = newScrollHeight - oldScrollHeight + oldScrollTop
            }
          })
          return true
        }
      }
      return false
    } catch (err) {
      console.error("[team-chat] Failed to load older messages:", err)
      return false
    } finally {
      setLoadingOlder(false)
      loadingOlderRef.current = false
    }
  }, [])

  // Handle scroll in message container
  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current
    if (!el) return

    if (el.scrollTop < 200 && hasMoreRef.current && !loadingOlderRef.current) {
      loadOlderMessages()
    }

    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setShowScrollDown(distanceFromBottom > 150)
  }, [loadOlderMessages])

  // Load rooms, DMs, and teammates
  const loadRooms = useCallback(async () => {
    setLoadingRooms(true)
    try {
      const res = await fetch("/api/team-chat/rooms")
      if (res.ok) {
        const data = await res.json()
        const channels = data.rooms || []
        const dms = data.directMessages || []
        setRooms(channels)
        setDirectMessages(dms)
        setTeammates(data.teammates || [])

        const initialUnreads: Record<string, number> = {}
        channels.forEach((c: any) => {
          if (c.unread_count) initialUnreads[c.id] = c.unread_count
          if (c.last_read_at) roomLastReadMap.current.set(c.id, c.last_read_at)
        })
        dms.forEach((d: any) => {
          if (d.unread_count) initialUnreads[d.id] = d.unread_count
          if (d.last_read_at) roomLastReadMap.current.set(d.id, d.last_read_at)
        })
        setUnreadCounts(initialUnreads)

        if (!activeRoomId) {
          const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
          const targetRoom = urlParams?.get("room")
          const targetExists = targetRoom && (channels.some((c: any) => c.id === targetRoom) || dms.some((d: any) => d.id === targetRoom))
          if (targetExists) {
            setActiveRoomId(targetRoom)
          } else {
            const first = channels[0] || dms[0]
            if (first) {
              setActiveRoomId(first.id)
            }
          }
        }
      }
    } catch (err) {
      console.error("[team-chat] Failed to fetch rooms:", err)
      toast.error("Failed to load team channels")
    } finally {
      setLoadingRooms(false)
    }
  }, [activeRoomId])

  useEffect(() => {
    loadRooms()
  }, [loadRooms])

  // Load messages for active room
  const loadMessages = useCallback(async (roomId: string) => {
    setLoadingMessages(true)
    try {
      const res = await fetch(`/api/team-chat/rooms/${roomId}/messages?limit=50`)
      if (res.ok) {
        const data = await res.json()
        const msgs = data.messages || []
        if (activeRoomIdRef.current !== roomId) return
        const pending = Array.from(pendingRef.current.values())
          .filter((p) => p.msg.room_id === roomId)
          .map((p) => p.msg)
        setMessages(withPending(msgs, pending))
        setMessagesRoomId(roomId)
        const more = Boolean(data.has_more)
        setHasMore(more)
        hasMoreRef.current = more

        requestAnimationFrame(() => {
          const marker = document.getElementById("new-messages-marker")
          if (marker) {
            marker.scrollIntoView({ behavior: "auto", block: "center" })
          } else {
            scrollToBottom("auto")
          }
        })
      }
    } catch (err) {
      console.error("[team-chat] Failed to fetch messages:", err)
      toast.error("Failed to load messages")
    } finally {
      setLoadingMessages(false)
    }
  }, [scrollToBottom])

  useEffect(() => {
    if (activeRoomId) {
      const prevRead = roomLastReadMap.current.get(activeRoomId) || null
      setCurrentRoomLastReadAt(prevRead)
      markRoomRead(activeRoomId)

      loadMessages(activeRoomId)
      setReads([])
      const roomId = activeRoomId
      fetch(`/api/team-chat/rooms/${roomId}/read`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.reads && activeRoomIdRef.current === roomId) setReads(d.reads)
        })
        .catch(() => {})
      setReplyToMessage(null)
      setSearchQuery("")
    } else {
      setMessages([])
    }
  }, [activeRoomId, loadMessages, markRoomRead])

  // Global Realtime Presence (Tracks who is currently online in real-time)
  useEffect(() => {
    if (!user) return
    const supabase = createClient()
    const presenceChannel = supabase.channel("team-presence-global", {
      config: { presence: { key: user.id } },
    })

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        const state = presenceChannel.presenceState()
        const ids = new Set<string>()
        Object.values(state).forEach((presences: any) => {
          presences.forEach((p: any) => {
            if (p.user_id) ids.add(p.user_id)
          })
        })
        setOnlineUserIds(ids)
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await presenceChannel.track({
            user_id: user.id,
            online_at: new Date().toISOString(),
          })
        }
      })

    return () => {
      supabase.removeChannel(presenceChannel)
    }
  }, [user])

  // Realtime subscription for active room (Typing Broadcasts, Messages, Reactions, Updates)
  useEffect(() => {
    if (!activeRoomId) return

    const supabase = createClient()
    const channelName = `realtime:team_room:${activeRoomId}`

    const channel = supabase
      .channel(channelName)
      .on("broadcast", { event: "read" }, ({ payload }) => {
        if (payload && payload.roomId === activeRoomId && payload.userId && payload.userId !== user?.id && payload.at) {
          setReads((prev) => mergeRead(prev, { user_id: payload.userId, last_read_at: payload.at }))
        }
      })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        if (payload && payload.userId !== user?.id && payload.roomId === activeRoomId) {
          setTypingUsers((prev) => {
            const next = prev.filter((u) => u.id !== payload.userId)
            return [...next, { id: payload.userId, name: payload.userName || "Teammate" }]
          })
          if (typingTimeoutsRef.current[payload.userId]) {
            clearTimeout(typingTimeoutsRef.current[payload.userId])
          }
          typingTimeoutsRef.current[payload.userId] = setTimeout(() => {
            setTypingUsers((prev) => prev.filter((u) => u.id !== payload.userId))
          }, 3000)
        }
      })
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "team_messages",
          filter: `room_id=eq.${activeRoomId}`,
        },
        async (payload) => {
          const newMsg = payload.new as any
          if (!newMsg) return
          // A thread reply stays in its thread (the first message's count updates itself).
          if (newMsg.thread_id) {
            if (newMsg.thread_id === threadRootRef.current) setThreadRefresh((n) => n + 1)
            return
          }
          // My own message still showing "Sending…": the send's answer puts it in place.
          if (user && newMsg.sender_id === user.id && isEchoOfPending(messagesRef.current, newMsg)) return

          // Sound chime & notification for messages from other users
          if (user && newMsg.sender_id !== user.id) {
            playNotificationChime()

            const roomLabel = activeRoom?.is_direct
              ? activeRoom.dm_partner?.full_name || "Direct Message"
              : `#${activeRoom?.name || "chat"}`

            if (document.hidden && "Notification" in window && Notification.permission === "granted") {
              new Notification(`New message in ${roomLabel}`, {
                body: newMsg.content,
              })
            }
          }

          try {
            const res = await fetch(`/api/team-chat/rooms/${activeRoomId}/messages?ids=${newMsg.id}`)
            if (res.ok) {
              const data = await res.json()
              const fetched = (data.messages || [])[0]
              if (fetched) {
                setMessages((prev) => {
                  if (prev.some((m) => m.id === fetched.id)) return prev
                  return [...prev, fetched]
                })

                // Debounce marking room read if active tab is visible
                if (document.visibilityState === "visible" && activeRoomIdRef.current) {
                  if (readDebounceTimerRef.current) clearTimeout(readDebounceTimerRef.current)
                  readDebounceTimerRef.current = setTimeout(() => {
                    if (activeRoomIdRef.current) markRoomRead(activeRoomIdRef.current)
                  }, 2000)
                }

                // Auto-scroll rule: near bottom or own message
                const el = scrollContainerRef.current
                const isNearBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 150 : true
                const isMine = user && fetched.sender_id === user.id
                if (isNearBottom || isMine) {
                  requestAnimationFrame(() => scrollToBottom("smooth"))
                }
              }
            }
          } catch (e) {
            console.error("[team-chat] Failed to fetch inserted message:", e)
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "team_messages",
          filter: `room_id=eq.${activeRoomId}`,
        },
        async (payload) => {
          const updatedMsg = payload.new as any
          if (!updatedMsg) return

          try {
            const res = await fetch(`/api/team-chat/rooms/${activeRoomId}/messages?ids=${updatedMsg.id}`)
            if (res.ok) {
              const data = await res.json()
              const fetched = (data.messages || [])[0]
              if (fetched) {
                setMessages((prev) => prev.map((m) => (m.id === fetched.id ? fetched : m)))
              }
              // Someone may have pinned or unpinned it.
              if (activeRoomId) void loadPins(activeRoomId)
              const t = threadRootRef.current
              if (t && (updatedMsg.id === t || updatedMsg.thread_id === t)) setThreadRefresh((n) => n + 1)
            }
          } catch (e) {
            console.error("[team-chat] Failed to fetch updated message:", e)
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "team_messages",
          filter: `room_id=eq.${activeRoomId}`,
        },
        (payload) => {
          const deletedId = (payload.old as any)?.id
          if (threadRootRef.current) setThreadRefresh((n) => n + 1)
          if (deletedId) {
            setMessages((prev) => prev.filter((m) => m.id !== deletedId))
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "team_message_reactions",
        },
        async (payload) => {
          const msgId = (payload.new as any)?.message_id ?? (payload.old as any)?.message_id
          if (!msgId) return
          if (threadRootRef.current) setThreadRefresh((n) => n + 1)

          // Only refetch if this message is currently loaded
          const isLoaded = messagesRef.current.some((m) => m.id === msgId)
          if (!isLoaded) return

          try {
            const res = await fetch(`/api/team-chat/rooms/${activeRoomId}/messages?ids=${msgId}`)
            if (res.ok) {
              const data = await res.json()
              const fetched = (data.messages || [])[0]
              if (fetched) {
                setMessages((prev) => prev.map((m) => (m.id === fetched.id ? fetched : m)))
              }
            }
          } catch (e) {
            console.error("[team-chat] Failed to update reaction on message:", e)
          }
        }
      )
      .subscribe((status: string) => {
        // The chat was marked read before this channel was ready: send it now.
        const last = myLastReadRef.current
        if (status === "SUBSCRIBED" && last && last.roomId === activeRoomId && user) {
          channel.send({ type: "broadcast", event: "read", payload: { roomId: activeRoomId, userId: user.id, at: last.at } })
        }
      })

    activeRoomChannelRef.current = channel

    return () => {
      supabase.removeChannel(channel)
      activeRoomChannelRef.current = null
      setTypingUsers([])
    }
  }, [activeRoomId, activeRoom, user, loadMessages])

  // Global realtime: badge unread counts and bubble rooms to top
  useEffect(() => {
    if (!user) return
    const supabase = createClient()
    const ch = supabase
      .channel(`realtime:unread:${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "team_messages" },
        (payload) => {
          const msg = payload.new as any
          // Thread replies: alerts go to the people in the thread; the list doesn't count them.
          if (!msg.room_id || msg.thread_id) return
          // Count and chime only for others' messages in chats not open now.
          if (msg.room_id !== activeRoomId && msg.sender_id !== user.id) {
            playNotificationChime()
            setUnreadCounts((prev) => ({ ...prev, [msg.room_id]: (prev[msg.room_id] || 0) + 1 }))
          }

          // Any new message (mine too, and in the open chat) moves its chat to the
          // top, with the newest message as its preview, like WhatsApp.
          const bump = (prev: any[]) => {
            const idx = prev.findIndex((r) => r.id === msg.room_id)
            if (idx < 0) return prev
            const r = { ...prev[idx], last_message: { ...(prev[idx].last_message || {}), content: msg.content, created_at: msg.created_at, sender_id: msg.sender_id } }
            const u = [...prev]
            u.splice(idx, 1)
            return [r, ...u]
          }
          setRooms(bump)
          setDirectMessages(bump)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(ch)
    }
  }, [activeRoomId, user])

  // Throttled typing signal sender
  const handleSendTyping = useCallback(() => {
    const now = Date.now()
    if (now - lastTypingSentRef.current < 2000) return
    lastTypingSentRef.current = now

    if (activeRoomChannelRef.current && user && activeRoomId) {
      activeRoomChannelRef.current.send({
        type: "broadcast",
        event: "typing",
        payload: {
          userId: user.id,
          userName: profile?.full_name || user.email?.split("@")[0] || "Teammate",
          roomId: activeRoomId,
        },
      })
    }
  }, [user, profile, activeRoomId])

  // Handle starting a 1-on-1 direct message
  const handleStartDM = async (targetUserId: string) => {
    try {
      const res = await fetch("/api/team-chat/direct-messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target_user_id: targetUserId }),
      })

      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || "Failed to start direct message")
      }

      if (data.room) {
        setDirectMessages((prev) => {
          const existing = prev.some((r) => r.id === data.room.id)
          if (existing) {
            return prev.map((r) => (r.id === data.room.id ? data.room : r))
          }
          return [data.room, ...prev]
        })
        setActiveRoomId(data.room.id)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to open conversation")
      throw err
    }
  }

  // Send one pending message (first try or Retry). It shows at once as
  // "Sending…"; if refused it stays as "Not sent" with Retry / Discard.
  const deliverPending = useCallback(async (tempId: string) => {
    const p = pendingRef.current.get(tempId)
    if (!p) return
    const roomId = p.msg.room_id
    const update = (fn: (prev: TeamMessage[]) => TeamMessage[]) => {
      if (activeRoomIdRef.current === roomId) setMessages(fn)
    }
    p.msg = { ...p.msg, local_status: "sending", local_error: undefined }
    update((prev) => setLocalStatus(prev, tempId, "sending"))
    try {
      const res = await fetch(`/api/team-chat/rooms/${roomId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p.body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `The server said no (error ${res.status})`)
      pendingRef.current.delete(tempId)
      if (data.message) update((prev) => settleSent(prev, tempId, data.message))
      else update((prev) => prev.filter((m) => m.id !== tempId))
    } catch (err) {
      const why =
        err instanceof Error && !/failed to fetch|network|load failed/i.test(err.message)
          ? err.message
          : "No connection"
      if (!pendingRef.current.has(tempId)) return
      p.msg = { ...p.msg, local_status: "failed", local_error: why }
      update((prev) => setLocalStatus(prev, tempId, "failed", why))
      toast.error(`Message not sent: ${why}. Tap Retry on the message.`)
    }
  }, [])

  const handleRetryMessage = useCallback((tempId: string) => {
    deliverPending(tempId)
  }, [deliverPending])

  const handleDiscardMessage = useCallback((tempId: string) => {
    pendingRef.current.delete(tempId)
    setMessages((prev) => prev.filter((m) => m.id !== tempId))
  }, [])

  // Handle sending a message (returns at once; the message shows as "Sending…")
  const handleSendMessage = async (
    content: string,
    taggedContactIds: string[],
    mentionedUserIds: string[],
    attachments?: TeamChatAttachment[],
    replyToId?: string | null
  ) => {
    if (!activeRoomId || !user) return
    const now = new Date().toISOString()
    const tempId = `${TEMP_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const quoted = replyToId ? messagesRef.current.find((m) => m.id === replyToId) : undefined
    const msg: TeamMessage = {
      id: tempId,
      room_id: activeRoomId,
      account_id: profile?.account_id || "",
      sender_id: user.id,
      content,
      attachments: attachments || [],
      mentioned_user_ids: mentionedUserIds,
      tagged_contact_ids: taggedContactIds,
      reply_to_id: replyToId || null,
      reply_to: quoted
        ? { id: quoted.id, content: quoted.content, sender_name: quoted.sender?.full_name || "Teammate" }
        : null,
      created_at: now,
      updated_at: now,
      sender: {
        user_id: user.id,
        full_name: profile?.full_name || "You",
        avatar_url: profile?.avatar_url || null,
      },
      reactions: [],
      local_status: "sending",
    }
    pendingRef.current.set(tempId, {
      msg,
      body: {
        content,
        tagged_contact_ids: taggedContactIds,
        mentioned_user_ids: mentionedUserIds,
        attachments: attachments || [],
        reply_to_id: replyToId || null,
      },
    })
    setMessages((prev) => [...prev, msg])
    setReplyToMessage(null)
    requestAnimationFrame(() => scrollToBottom("smooth"))
    void deliverPending(tempId)
  }

  // ↑ in an empty box: edit my last message.
  const handleEditLast = useCallback(() => {
    const m = lastEditable(messagesRef.current, userIdRef.current ?? undefined)
    if (!m) return
    setEditRequest((prev) => ({ id: m.id, n: (prev?.n ?? 0) + 1 }))
    document.getElementById(`message-${m.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [])

  // Handle editing a message
  const handleEditMessage = async (messageId: string, newContent: string) => {
    if (!activeRoomId) return
    try {
      const res = await fetch(`/api/team-chat/rooms/${activeRoomId}/messages`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, content: newContent }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Failed to edit message")
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, content: newContent, updated_at: new Date().toISOString() }
            : m
        )
      )
      toast.success("Message edited")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to edit message")
      throw err
    }
  }

  // Handle deleting a message
  const handleDeleteMessage = async (messageId: string) => {
    if (!activeRoomId) return

    const previousMessages = [...messages]
    setMessages((prev) => prev.filter((m) => m.id !== messageId))

    try {
      const res = await fetch(
        `/api/team-chat/rooms/${activeRoomId}/messages?messageId=${messageId}`,
        {
          method: "DELETE",
        }
      )

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || "Failed to delete message")
      }

      toast.success("Message deleted")
    } catch (err) {
      setMessages(previousMessages)
      toast.error(err instanceof Error ? err.message : "Failed to delete message")
    }
  }

  // Handle toggling reaction
  const handleToggleReaction = async (messageId: string, emoji: string) => {
    try {
      const res = await fetch("/api/team-chat/reactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message_id: messageId, emoji }),
      })

      if (res.ok && activeRoomId) {
        loadMessages(activeRoomId)
      }
    } catch (err) {
      console.error("Failed to toggle reaction:", err)
    }
  }

  // Handle clicking a tagged contact chip
  const handleSelectContact = (contact: TaggedContactInfo) => {
    setSelectedContact(contact)
    setContactModalOpen(true)
  }

  // Jump and highlight specific message (for quotes)
  const handleJumpToMessage = useCallback(async (messageId: string) => {
    let target = document.getElementById(`message-${messageId}`)
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" })
      target.classList.add("bg-primary/20")
      setTimeout(() => target?.classList.remove("bg-primary/20"), 2000)
      return
    }

    // Older message: load earlier pages until it shows (up to ~1,250 messages back).
    let found = false
    const finding = toast.loading("Finding the message…")
    for (let attempt = 0; attempt < 25; attempt++) {
      if (!hasMoreRef.current) break
      const loaded = await loadOlderMessages()
      if (!loaded) break

      await new Promise((r) => setTimeout(r, 100))
      target = document.getElementById(`message-${messageId}`)
      if (target) {
        found = true
        target.scrollIntoView({ behavior: "smooth", block: "center" })
        target.classList.add("bg-primary/20")
        setTimeout(() => target?.classList.remove("bg-primary/20"), 2000)
        break
      }
    }

    toast.dismiss(finding)
    if (!found) {
      toast.info("That message is further back; scroll up to load more")
    }
  }, [loadOlderMessages])

  // Search result clicked: open its chat (if needed) and go to the message.
  const pendingJumpRef = useRef<{ roomId: string; messageId: string } | null>(null)
  const openAtMessage = useCallback(
    (hit: SearchHit) => {
      // A reply inside a thread: open its chat at the first message, with the thread.
      const target = hit.thread_id || hit.id
      if (hit.room_id === activeRoomIdRef.current && !loadingMessages) {
        setMobileShowList(false)
        void handleJumpToMessage(target)
      } else {
        pendingJumpRef.current = { roomId: hit.room_id, messageId: target }
        openRoom(hit.room_id)
      }
      if (hit.thread_id) {
        setSearchOpen(false)
        setThread({ roomId: hit.room_id, rootId: hit.thread_id })
      }
    },
    // openRoom is declared below; it is stable (useCallback with no deps).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [handleJumpToMessage, loadingMessages],
  )
  useEffect(() => {
    const p = pendingJumpRef.current
    if (!p || loadingMessages || activeRoomId !== p.roomId || messagesRoomId !== p.roomId) return
    pendingJumpRef.current = null
    const t = setTimeout(() => void handleJumpToMessage(p.messageId), 150)
    return () => clearTimeout(t)
  }, [loadingMessages, activeRoomId, messagesRoomId, handleJumpToMessage])

// Handle deep-links ?room=<roomId>&m=<messageId>
  const deepLinkHandledRef = useRef(false)
  useEffect(() => {
    if (typeof window === "undefined" || deepLinkHandledRef.current) return
    deepLinkHandledRef.current = true
    const params = new URLSearchParams(window.location.search)
    const targetRoom = params.get("room")
    const targetMessage = params.get("m")
    const targetThread = params.get("thread")

    if (targetRoom) setMobileShowList(false)
    if (targetRoom && targetThread && /^[0-9a-f-]{36}$/i.test(targetThread)) {
      setThread({ roomId: targetRoom, rootId: targetThread })
      const cleanUrl = new URL(window.location.href)
      cleanUrl.searchParams.delete("thread")
      window.history.replaceState({}, "", cleanUrl.toString())
    }
    if (targetRoom && targetRoom !== activeRoomId) {
      setActiveRoomId(targetRoom)
    }
    if (targetMessage) {
      deepLinkHandledRef.current = true
      const timer = setTimeout(() => {
        handleJumpToMessage(targetMessage)
        const cleanUrl = new URL(window.location.href)
        cleanUrl.searchParams.delete("m")
        window.history.replaceState({}, "", cleanUrl.toString())
      }, 600)
      return () => clearTimeout(timer)
    }
  }, [activeRoomId, handleJumpToMessage])

  const openRoom = useCallback((roomId: string) => {
    setActiveRoomId(roomId)
    setThread(null)
    setMobileShowList(false)
    if (typeof window !== "undefined") {
      const newUrl = new URL(window.location.href)
      newUrl.searchParams.set("room", roomId)
      newUrl.searchParams.delete("m")
      window.history.replaceState({}, "", newUrl.toString())
    }
    setUnreadCounts((prev) => {
      const n = { ...prev }
      delete n[roomId]
      return n
    })
  }, [])

  // Keyboard: Alt+K finds a chat; Alt+↑ / Alt+↓ go to the chat above / below.
  // (Ctrl+K is the CRM-wide search.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === "k" || e.key === "K") {
        e.preventDefault()
        setMobileShowList(true)
        requestAnimationFrame(() => {
          const el = document.getElementById("team-chat-find") as HTMLInputElement | null
          el?.focus()
          el?.select()
        })
        return
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const order = [...rooms.filter((r) => !r.is_direct), ...directMessages]
        if (order.length === 0) return
        e.preventDefault()
        const i = order.findIndex((r) => r.id === activeRoomIdRef.current)
        const next = e.key === "ArrowUp" ? (i <= 0 ? order.length - 1 : i - 1) : (i + 1) % order.length
        openRoom(order[next].id)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [rooms, directMessages, openRoom])

  const isDm = Boolean(activeRoom?.is_direct)
  const partner = activeRoom?.dm_partner
  const partnerName = partner?.full_name || "Teammate"
  const partnerInitials = partnerName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

  const isPartnerOnline = Boolean(
    (partner?.user_id && onlineUserIds.has(partner.user_id)) ||
    partner?.agent_status === "online"
  )
  const isPartnerBusy = partner?.agent_status === "busy"

  return (
    <MediaGalleryContext.Provider value={galleryApi}>
    <div className="flex h-full w-full overflow-hidden bg-background">
      {/* Left Sidebar: Team Channels & Direct Messages */}
      <TeamChannelList
        rooms={rooms}
        directMessages={directMessages}
        teammates={teammates}
        activeRoomId={activeRoomId}
        className={cn("w-full md:w-72 md:flex", mobileShowList ? "flex" : "hidden")}
        onSelectRoom={openRoom}
        onOpenMessage={openAtMessage}
        prefs={prefs}
        prefsReady={prefsReady}
        onMute={handleMute}
        onArchive={handleArchive}
        onRoomCreated={(newRoom) => {
          if (newRoom.is_direct) {
            setDirectMessages((prev) => [newRoom, ...prev])
          } else {
            setRooms((prev) => [...prev, newRoom])
          }
        }}
        onStartDM={handleStartDM}
        userRole={accountRole || undefined}
        unreadCounts={unreadCounts}
        loading={loadingRooms}
        onlineUserIds={onlineUserIds}
      />

      {/* Main Chat Area */}
      <div className={cn("relative flex-1 flex-col h-full min-w-0 overflow-hidden bg-background md:flex", mobileShowList ? "hidden" : "flex")}>
        {activeRoom ? (
          <>
            {/* Room Header */}
            <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2 sm:px-6 bg-card/40 backdrop-blur-sm">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowList(true)}
                  className="md:hidden -ml-0.5 rounded-lg p-1.5 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  aria-label="Back to chats"
                  title="Back to chats"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                {isDm ? (
                  <>
                    <div className="relative shrink-0">
                      <Avatar className="h-8 w-8 border border-border">
                        <AvatarImage src={partner?.avatar_url || undefined} />
                        <AvatarFallback className="text-xs bg-primary/10 text-primary font-medium">
                          {partnerInitials}
                        </AvatarFallback>
                      </Avatar>
                      <span
                        className={cn(
                          "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-background",
                          isPartnerBusy
                            ? "bg-rose-500"
                            : isPartnerOnline
                              ? "bg-emerald-500"
                              : "bg-muted-foreground/40"
                        )}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h1 className="text-sm font-semibold tracking-tight text-foreground truncate">
                          {partnerName}
                        </h1>
                        {partner?.account_role === "owner" ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium border border-amber-500/30 bg-amber-500/10 text-amber-500 shrink-0">
                            <Crown className="h-2.5 w-2.5" />
                            Owner
                          </span>
                        ) : partner?.account_role === "admin" ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium border border-primary/30 bg-primary/10 text-primary shrink-0">
                            <Shield className="h-2.5 w-2.5" />
                            Team Leader
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium border border-border bg-muted/60 text-muted-foreground shrink-0">
                            <UserCog className="h-2.5 w-2.5" />
                            Agent
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {isPartnerBusy
                          ? "Busy"
                          : isPartnerOnline
                            ? "Active now"
                            : "Offline"}
                        {partner?.email ? ` • ${partner.email}` : ""}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <Hash className="h-5 w-5 text-primary shrink-0" />
                    <div className="min-w-0">
                      <h1 className="text-sm font-semibold tracking-tight text-foreground truncate">
                        {activeRoom.name}
                      </h1>
                      {activeRoom.description && (
                        <p className="text-[11px] text-muted-foreground truncate max-w-md">
                          {activeRoom.description}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Header Right Actions: In-Chat Search & Badges */}
              <div className="flex items-center gap-2 shrink-0">
                {isMuted(prefs[activeRoom.id]) && (
                  <span title={muteLabel(prefs[activeRoom.id]) || "Muted"} className="text-muted-foreground">
                    <BellOff className="h-4 w-4" aria-label={muteLabel(prefs[activeRoom.id]) || "Muted"} />
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setPanelOpen(true)}
                  className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                  title="Media, files and links"
                  aria-label="Media, files and links"
                >
                  <Images className="h-4 w-4" />
                </button>
                {searchOpen ? (
                  <div className="relative flex items-center">
                    <Search className="absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Search this chat..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="h-8 w-36 sm:w-48 pl-8 pr-7 text-xs bg-muted/40 rounded-lg"
                      autoFocus
                      aria-label="Search this chat"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setSearchOpen(false)
                          setSearchQuery("")
                        }
                      }}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="absolute right-2 text-muted-foreground hover:text-foreground"
                        aria-label="Clear search"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                    title="Search messages in this chat"
                    aria-label="Search messages in this chat"
                  >
                    <Search className="h-4 w-4" />
                  </button>
                )}

                {searchOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchOpen(false)
                      setSearchQuery("")
                    }}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Close
                  </button>
                )}

                {/* Voice / video call (migration 112): rings in a direct message; in a channel, starts a call others join */}
                {calls.ready && (!isDm || partner?.user_id) && (
                  <>
                    {(["audio", "video"] as const).map((kind) => {
                      const label = isDm
                        ? `${kind === "video" ? "Video" : "Voice"} call ${partnerName}`
                        : `Start a ${kind === "video" ? "video" : "voice"} call in #${activeRoom.name}`
                      return (
                        <button
                          key={kind}
                          type="button"
                          disabled={calls.busy}
                          onClick={() =>
                            void calls.startCall(
                              isDm
                                ? { id: activeRoom.id, peerName: partnerName, peerAvatar: partner?.avatar_url ?? null }
                                : { id: activeRoom.id, peerName: `#${activeRoom.name}`, group: true },
                              kind,
                            )
                          }
                          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors disabled:opacity-40"
                          title={label}
                          aria-label={label}
                        >
                          {kind === "video" ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
                        </button>
                      )
                    })}
                  </>
                )}

                {prefsReady && (
                  <RoomMenu
                    roomLabel={isDm ? partnerName : activeRoom.name}
                    pref={prefs[activeRoom.id]}
                    onMute={(c) => handleMute(activeRoom.id, c)}
                    onArchive={(a) => handleArchive(activeRoom.id, a)}
                    size="md"
                  />
                )}

                {isDm ? (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-md bg-primary/10 border border-primary/20 px-2 py-1 text-[11px] text-primary font-medium">
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    Direct Message
                  </span>
                ) : (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-[11px]">
                    <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    Team Channel
                  </span>
                )}
              </div>
            </div>

            {!isDm && <ChannelCallBanner roomId={activeRoom.id} roomName={activeRoom.name} />}

            <PinnedBar
              pins={pins}
              onJump={(id) => void handleJumpToMessage(id)}
              onUnpin={(id) => {
                const m = messagesRef.current.find((x) => x.id === id)
                void handleTogglePin(m ?? ({ id, pinned_at: "x" } as TeamMessage))
              }}
            />

            {/* In-chat search results: the whole chat, newest first */}
            {searchOpen && searchQuery.trim() && activeRoomId && (
              <div className="absolute right-0 top-14 bottom-0 z-30 flex w-full flex-col border-l border-border/60 bg-card shadow-lg sm:w-80">
                <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
                  <span className="text-xs font-semibold">Results in this chat</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchOpen(false)
                      setSearchQuery("")
                    }}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label="Close search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <MessageSearchResults
                  query={searchQuery}
                  roomId={activeRoomId}
                  onOpen={openAtMessage}
                  className="min-h-0 flex-1 overflow-y-auto p-1.5"
                />
              </div>
            )}

            {/* A message's thread (migration 111) */}
            {thread && thread.roomId === activeRoomId && profile?.account_id && (
              <ThreadPanel
                roomId={thread.roomId}
                rootId={thread.rootId}
                accountId={profile.account_id}
                currentUserId={user?.id}
                userRole={accountRole || undefined}
                memberNames={memberNames}
                refreshKey={threadRefresh}
                onClose={() => setThread(null)}
                onSelectContact={handleSelectContact}
                onConvertToTask={(m) => {
                  setTaskMessage(m)
                  setTaskModalOpen(true)
                }}
                onRemind={setRemindMsg}
                onTaskDone={handleTaskDone}
                onForward={setForwardMsg}
                onRootGone={() => setThread(null)}
              />
            )}

            {/* Message History */}
            <div
              ref={scrollContainerRef}
              onScroll={handleScroll}
              className="flex-1 overflow-y-auto py-4 space-y-1 relative"
            >
              {loadingOlder && (
                <div className="flex justify-center py-2 text-xs text-muted-foreground animate-pulse">
                  Loading older messages...
                </div>
              )}
              {loadingMessages ? (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  Loading message history...
                </div>
              ) : visibleMessages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted-foreground">
                  {isDm ? (
                    <>
                      <Avatar className="h-16 w-16 mb-3 border-2 border-primary/20">
                        <AvatarImage src={partner?.avatar_url || undefined} />
                        <AvatarFallback className="text-lg bg-primary/10 text-primary font-semibold">
                          {partnerInitials}
                        </AvatarFallback>
                      </Avatar>
                      <h3 className="font-semibold text-sm text-foreground">
                        Direct conversation with {partnerName}
                      </h3>
                      <p className="text-xs text-muted-foreground max-w-sm mt-1">
                        This is the beginning of your private 1-on-1 team chat. Messages sent here are only visible to you and {partnerName}.
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted/60 mb-3 text-muted-foreground">
                        <Hash className="h-6 w-6 text-primary" />
                      </div>
                      <h3 className="font-semibold text-sm text-foreground">
                        Welcome to #{activeRoom.name}!
                      </h3>
                      <p className="text-xs text-muted-foreground max-w-sm mt-1">
                        This is the start of internal team discussions in #{activeRoom.name}. Type @ to mention teammates or tag customer contacts!
                      </p>
                    </>
                  )}
                </div>
              ) : (
                (() => {
                  const items: React.ReactNode[] = [];
                  const firstUnreadIdx = findFirstUnreadIndex(visibleMessages, currentRoomLastReadAt, user?.id);
                  visibleMessages.forEach((msg, i) => {
                    if (i === firstUnreadIdx) {
                      items.push(
                        <div
                          key="new-messages-marker"
                          id="new-messages-marker"
                          className="my-3 flex items-center gap-3 px-4 select-none"
                        >
                          <div className="h-px flex-1 bg-destructive/50" />
                          <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-[11px] font-semibold text-destructive uppercase tracking-wider">
                            New messages
                          </span>
                          <div className="h-px flex-1 bg-destructive/50" />
                        </div>
                      );
                    }
                    const prev = visibleMessages[i - 1];
                    const d = new Date(msg.created_at);
                    const showDate = !prev || !isSameDay(new Date(prev.created_at), d);
                    if (showDate) items.push(<DateSeparator key={`d-${msg.id}`} date={d} />);
                    const isGrouped =
                      !!prev && !showDate &&
                      prev.sender_id === msg.sender_id &&
                      d.getTime() - new Date(prev.created_at).getTime() < 5 * 60 * 1000 &&
                      !msg.reply_to_id;
                    items.push(
                      <TeamMessageBubble
                        key={msg.id}
                        message={msg}
                        isGrouped={isGrouped}
                        memberNames={memberNames}
                        currentUserId={user?.id}
                        userRole={accountRole || undefined}
                        onToggleReaction={handleToggleReaction}
                        onSelectContact={handleSelectContact}
                        onDeleteMessage={handleDeleteMessage}
                        onReplyMessage={(m) => setReplyToMessage(m)}
                        onEditMessage={handleEditMessage}
                        onJumpToMessage={handleJumpToMessage}
                        onConvertToTask={(m) => {
                          setTaskMessage(m)
                          setTaskModalOpen(true)
                        }}
                        onRetry={handleRetryMessage}
                        onDiscard={handleDiscardMessage}
                        onTogglePin={prefsReady && !msg.local_status ? handleTogglePin : undefined}
                        onForward={!msg.local_status ? setForwardMsg : undefined}
                        onOpenThread={phase4 && !msg.local_status ? openThread : undefined}
                        onRemind={phase4 && !msg.local_status ? setRemindMsg : undefined}
                        onTaskDone={handleTaskDone}
                        editRequest={editRequest?.id === msg.id ? editRequest.n : undefined}
                      />
                    );
                    if (seen && msg.id === seen.messageId) {
                      const names = seen.readers.map((r) => memberNames[r.user_id] || "Teammate")
                      const last = seen.readers[seen.readers.length - 1]
                      items.push(
                        <div
                          key={`seen-${msg.id}`}
                          className="-mt-1 mb-1 flex justify-end px-6 text-[11px] text-muted-foreground select-none"
                          title={seen.readers.map((r, k) => `${names[k]}: ${format(new Date(r.at), "d MMM, h:mm a")}`).join("\n")}
                        >
                          <span className="flex items-center gap-1">
                            <Eye className="h-3 w-3" />
                            {seenLabel(names, isDm)}
                            {isDm && last ? ` ${format(new Date(last.at), "h:mm a")}` : ""}
                          </span>
                        </div>
                      );
                    }
                  });
                  return items;
                })()
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Floating scroll-down button */}
            {showScrollDown && (
              <button
                type="button"
                onClick={() => scrollToBottom("smooth")}
                className="absolute bottom-24 right-4 sm:right-6 z-20 flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-lg hover:bg-primary/90 transition-all animate-in fade-in"
              >
                <span>↓ New messages</span>
              </button>
            )}

            {/* Live Typing Indicator */}
            {typingUsers.length > 0 && (
              <div className="flex items-center gap-2 px-6 py-1 text-xs text-muted-foreground bg-muted/20 border-t border-border/40">
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.3s]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.15s]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce" />
                </span>
                <span className="font-medium">
                  {typingUsers.map((u) => u.name).join(", ")}{" "}
                  {typingUsers.length === 1 ? "is" : "are"} typing...
                </span>
              </div>
            )}

            {/* Message Composer */}
            <TeamMessageComposer
              roomId={activeRoomId || ""}
              accountId={profile?.account_id || ""}
              onSendMessage={handleSendMessage}
              onTyping={handleSendTyping}
              replyTo={
                replyToMessage
                  ? {
                      id: replyToMessage.id,
                      content: replyToMessage.content,
                      sender_name: replyToMessage.sender?.full_name || "Teammate",
                    }
                  : null
              }
              onCancelReply={() => setReplyToMessage(null)}
              onEditLast={handleEditLast}
              placeholder={
                isDm
                  ? `Message ${partnerName}... (Type @ to tag CRM contacts)`
                  : `Message #${activeRoom.name}... (Type @ to mention teammates or CRM contacts)`
              }
            />
            {/* Staff must know read receipts exist (monitoring policy). */}
            <p className="flex items-center gap-1.5 bg-card px-4 pb-2 text-[11px] text-muted-foreground">
              <Eye className="h-3 w-3 shrink-0" />
              Read receipts are on: people in this chat can see when you&apos;ve read their messages.
            </p>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted-foreground">
            <MessageSquare className="h-12 w-12 text-muted-foreground/40 mb-3" />
            <h3 className="font-semibold text-base text-foreground">No conversation selected</h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-xs">
              Select a channel or choose a teammate from the list to start chatting.
              <span className="mt-2 hidden md:block">Tip: Alt+K finds a chat, Alt+↑ / Alt+↓ moves between chats.</span>
            </p>
          </div>
        )}
      </div>

      {/* Customer Contact Quick Preview Modal */}
      <ContactPreviewModal
        contact={selectedContact}
        open={contactModalOpen}
        onOpenChange={setContactModalOpen}
      />
    
      {/* Convert Message to CRM Task Modal */}
      <ConvertToTaskModal
        message={taskMessage}
        open={taskModalOpen}
        onOpenChange={setTaskModalOpen}
        teammates={teammates}
        currentUserId={user?.id}
        onCreated={(messageId) => {
          void refreshMessage(messageId)
          bumpThread()
        }}
      />

      <RemindDialog message={remindMsg} onClose={() => setRemindMsg(null)} onChanged={handleReminderChanged} />

      <ForwardDialog message={forwardMsg} rooms={allRooms} onClose={() => setForwardMsg(null)} />

      <MediaPanel
        open={panelOpen}
        onOpenChange={setPanelOpen}
        data={panelData}
        loading={panelLoading}
        partial={panelPartial}
        onOpenMedia={(k) => {
          setViewerFromPanel(true)
          setViewerIndex(k)
        }}
        onShowInChat={(id) => handleJumpToMessage(id)}
      />

      <MediaViewer
        items={viewerFromPanel ? panelData.media : galleryItems}
        index={viewerIndex}
        onIndexChange={setViewerIndex}
        onReply={(it) => {
          const m = messagesRef.current.find((x) => x.id === it.messageId)
          if (m) setReplyToMessage(m)
        }}
        onShowInChat={(it) => handleJumpToMessage(it.messageId)}
      />
</div>
    </MediaGalleryContext.Provider>
  )
}
