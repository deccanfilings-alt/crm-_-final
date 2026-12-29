"use client"

// A message's thread, in a side panel (migration 111): the first message, its
// replies, and a reply box with its own draft. Replies stay out of the main
// chat; only the people in the thread get alerts for them.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Loader2, MessagesSquare, X } from "lucide-react"
import { toast } from "sonner"
import { TeamMessageBubble } from "@/components/team-chat/team-message-bubble"
import { TeamMessageComposer } from "@/components/team-chat/team-message-composer"
import { MediaViewer } from "@/components/media/media-viewer"
import { MediaGalleryContext } from "@/components/media/gallery-context"
import { teamChatGallery } from "@/lib/team-chat/media"
import { MAX_THREAD_REPLIES, NEEDS_111, replyCountLabel } from "@/lib/team-chat/threads"
import type { TaggedContactInfo, TeamChatAttachment, TeamMessage } from "@/types"

interface ThreadPanelProps {
  roomId: string
  rootId: string
  accountId: string
  currentUserId?: string
  userRole?: string
  memberNames: Record<string, string>
  /** Goes up when something in this chat changed (realtime): reload. */
  refreshKey: number
  onClose: () => void
  onSelectContact: (contact: TaggedContactInfo) => void
  onConvertToTask: (message: TeamMessage) => void
  onRemind: (message: TeamMessage) => void
  onTaskDone: (message: TeamMessage) => void
  onForward?: (message: TeamMessage) => void
  /** The first message was deleted (its replies go with it). */
  onRootGone: () => void
}

export function ThreadPanel({
  roomId,
  rootId,
  accountId,
  currentUserId,
  userRole,
  memberNames,
  refreshKey,
  onClose,
  onSelectContact,
  onConvertToTask,
  onRemind,
  onTaskDone,
  onForward,
  onRootGone,
}: ThreadPanelProps) {
  const [root, setRoot] = useState<TeamMessage | null>(null)
  const [replies, setReplies] = useState<TeamMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [replyTo, setReplyTo] = useState<TeamMessage | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const firstLoad = useRef(true)
  // The page passes a new function each render; keep the latest without reloading.
  const rootGoneRef = useRef(onRootGone)
  useEffect(() => {
    rootGoneRef.current = onRootGone
  })

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/team-chat/rooms/${roomId}/messages?thread=${rootId}`)
      const d = await res.json().catch(() => ({}))
      if (res.status === 404) {
        rootGoneRef.current()
        return
      }
      if (!res.ok) throw new Error(res.status === 409 ? NEEDS_111 : d.error || "Could not load the thread")
      setRoot(d.root)
      setReplies(d.messages || [])
      if (firstLoad.current) {
        firstLoad.current = false
        requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end" }))
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the thread")
    } finally {
      setLoading(false)
    }
  }, [roomId, rootId])

  useEffect(() => {
    firstLoad.current = true
    setLoading(true)
    setReplyTo(null)
    void load()
  }, [load])
  useEffect(() => {
    if (refreshKey) void load()
  }, [refreshKey, load])

  const send = async (
    content: string,
    taggedContactIds: string[],
    mentionedUserIds: string[],
    attachments?: TeamChatAttachment[],
    replyToId?: string | null,
  ) => {
    try {
      const res = await fetch(`/api/team-chat/rooms/${roomId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          tagged_contact_ids: taggedContactIds,
          mentioned_user_ids: mentionedUserIds,
          attachments: attachments || [],
          reply_to_id: replyToId || null,
          thread_id: rootId,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(res.status === 409 ? NEEDS_111 : d.error || "Not sent")
      setReplies((prev) => (prev.some((m) => m.id === d.message.id) ? prev : [...prev, d.message]))
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Not sent")
    }
  }

  const react = async (messageId: string, emoji: string) => {
    const res = await fetch("/api/team-chat/reactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message_id: messageId, emoji }),
    }).catch(() => null)
    if (res?.ok) void load()
  }

  const edit = async (messageId: string, content: string) => {
    const res = await fetch(`/api/team-chat/rooms/${roomId}/messages`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId, content }),
    })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      toast.error(d.error || "Failed to edit message")
      throw new Error("edit failed")
    }
    toast.success("Message edited")
    void load()
  }

  const remove = async (messageId: string) => {
    const res = await fetch(`/api/team-chat/rooms/${roomId}/messages?messageId=${messageId}`, { method: "DELETE" })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      toast.error(d.error || "Failed to delete message")
      return
    }
    toast.success("Message deleted")
    if (messageId === rootId) rootGoneRef.current()
    else setReplies((prev) => prev.filter((m) => m.id !== messageId))
  }

  const jump = (messageId: string) => {
    const el = document.getElementById(`thread-msg-${messageId}`)
    el?.scrollIntoView({ behavior: "smooth", block: "center" })
  }

  // Photos and videos in this thread open in the panel's own viewer.
  const all = useMemo(() => (root ? [root, ...replies] : replies), [root, replies])
  const galleryItems = useMemo(() => teamChatGallery(all, memberNames), [all, memberNames])
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const galleryApi = useMemo(
    () => ({
      open: (key: string) => {
        const k = galleryItems.findIndex((g) => g.key === key)
        if (k >= 0) setViewerIndex(k)
      },
    }),
    [galleryItems],
  )

  const bubble = (m: TeamMessage) => (
    <div key={m.id} id={`thread-msg-${m.id}`}>
      <TeamMessageBubble
        message={m}
        memberNames={memberNames}
        currentUserId={currentUserId}
        userRole={userRole}
        onToggleReaction={react}
        onSelectContact={onSelectContact}
        onDeleteMessage={remove}
        onReplyMessage={setReplyTo}
        onEditMessage={edit}
        onJumpToMessage={jump}
        onConvertToTask={onConvertToTask}
        onRemind={onRemind}
        onTaskDone={onTaskDone}
        onForward={onForward}
      />
    </div>
  )

  return (
    <MediaGalleryContext.Provider value={galleryApi}>
      <aside
        className="absolute right-0 top-14 bottom-0 z-30 flex w-full flex-col border-l border-border/60 bg-card shadow-lg sm:w-96"
        aria-label="Thread"
      >
        <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold">
            <MessagesSquare className="h-3.5 w-3.5 text-primary" /> Thread
            {replies.length > 0 && <span className="font-normal text-muted-foreground">· {replyCountLabel(replies.length)}</span>}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close thread"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto py-2">
          {loading && !root ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the thread…
            </div>
          ) : (
            <>
              {root && bubble(root)}
              <div className="my-2 flex items-center gap-2 px-4 text-[11px] text-muted-foreground">
                <div className="h-px flex-1 bg-border" />
                {replies.length === 0 ? "No replies yet" : replyCountLabel(replies.length)}
                <div className="h-px flex-1 bg-border" />
              </div>
              {replies.map(bubble)}
              {replies.length >= MAX_THREAD_REPLIES && (
                <p className="px-4 py-2 text-center text-[11px] text-muted-foreground">
                  Showing the first {MAX_THREAD_REPLIES} replies.
                </p>
              )}
            </>
          )}
          <div ref={endRef} />
        </div>

        <TeamMessageComposer
          roomId={roomId}
          accountId={accountId}
          draftKey={`thread:${rootId}`}
          compact
          placeholder="Reply in thread…"
          onSendMessage={send}
          replyTo={
            replyTo
              ? { id: replyTo.id, content: replyTo.content, sender_name: replyTo.sender?.full_name || "Teammate" }
              : null
          }
          onCancelReply={() => setReplyTo(null)}
        />
      </aside>
      <MediaViewer items={galleryItems} index={viewerIndex} onIndexChange={setViewerIndex} />
    </MediaGalleryContext.Provider>
  )
}
