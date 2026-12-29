"use client"

import React, { useState } from "react"
import { format } from "date-fns"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  Crown,
  Shield,
  UserCog,
  UserCheck,
  Megaphone,
  Users,
  CircleDot,
  Trash2,
  Reply,
  Pencil,
  Check,
  X,
  CornerUpLeft,
  CheckSquare,
  MoreHorizontal,
  Pin,
  PinOff,
  Forward,
  RotateCw,
  AlertCircle,
  Clock,
  AlarmClock,
  MessagesSquare,
  CalendarDays,
} from "lucide-react"
import { PhotoGrid, type GridTile } from "@/components/media/photo-grid"
import { FileCard } from "@/components/media/file-card"
import { VoiceNote } from "@/components/media/voice-note"
import { useMediaGallery } from "@/components/media/gallery-context"
import { attachmentKey, attachmentLinks } from "@/lib/team-chat/media"
import { cn } from "@/lib/utils"
import { splitLinks } from "@/lib/team-chat/linkify"
import { buildMentionRegex } from "@/lib/team-chat/mentions"
import { parseInline, splitBlocks, type FmtNode } from "@/lib/team-chat/format"
import { TASK_STATUS_LABEL, isTaskOpen, reminderLabel, replyCountLabel } from "@/lib/team-chat/threads"
import type { TeamMessage, TaggedContactInfo, TeamChatAttachment } from "@/types"

interface TeamMessageBubbleProps {
  message: TeamMessage
  isGrouped?: boolean
  memberNames?: Record<string, string>
  currentUserId?: string
  userRole?: string
  onToggleReaction: (messageId: string, emoji: string) => void
  onSelectContact: (contact: TaggedContactInfo) => void
  onDeleteMessage?: (messageId: string) => void
  onReplyMessage?: (message: TeamMessage) => void
  onEditMessage?: (messageId: string, newContent: string) => Promise<void>
  onJumpToMessage?: (messageId: string) => void
  onConvertToTask?: (message: TeamMessage) => void
  /** A message that didn't send: try again / throw it away. */
  onRetry?: (tempId: string) => void
  onDiscard?: (tempId: string) => void
  /** Changes when ↑ in the empty box asks to edit this message. */
  editRequest?: number
  /** Pin / unpin in this chat (only after migration 110). */
  onTogglePin?: (message: TeamMessage) => void
  onForward?: (message: TeamMessage) => void
  /** Migration 111: open / reply in this message's thread (not shown for replies). */
  onOpenThread?: (message: TeamMessage) => void
  /** Migration 111: set, move or cancel my reminder for this message. */
  onRemind?: (message: TeamMessage) => void
  /** Migration 111: mark the task made from this message done. */
  onTaskDone?: (message: TeamMessage) => void
}



/** *bold* _italic_ ~strike~ `code` (src/lib/team-chat/format.ts). "- " at a line start shows as a bullet. */
function Inline({ text, onPrimary }: { text: string; onPrimary: boolean }) {
  const render = (nodes: FmtNode[]): React.ReactNode[] =>
    nodes.map((n, k) =>
      n.t === "text" ? (
        <React.Fragment key={k}>{n.v}</React.Fragment>
      ) : n.t === "code" ? (
        <code key={k} className={cn("rounded px-1 py-px font-mono text-[0.85em]", onPrimary ? "bg-primary-foreground/15" : "bg-foreground/10")}>
          {n.v}
        </code>
      ) : n.t === "b" ? (
        <strong key={k} className="font-semibold">{render(n.c)}</strong>
      ) : n.t === "i" ? (
        <em key={k}>{render(n.c)}</em>
      ) : (
        <s key={k}>{render(n.c)}</s>
      ),
    )
  return <>{render(parseInline(text.replace(/(^|\n)[-*] (?=\S)/g, "$1• ")))}</>
}

export function TeamMessageBubble({
  message,
  isGrouped = false,
  memberNames = {},
  currentUserId,
  userRole = "agent",
  onToggleReaction,
  onSelectContact,
  onDeleteMessage,
  onReplyMessage,
  onEditMessage,
  onJumpToMessage,
  onConvertToTask,
  onRetry,
  onDiscard,
  editRequest,
  onTogglePin,
  onForward,
  onOpenThread,
  onRemind,
  onTaskDone,
}: TeamMessageBubbleProps) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editContent, setEditContent] = useState(message.content || "")
  const [isSavingEdit, setIsSavingEdit] = useState(false)
  const gallery = useMediaGallery()
  // Phones / tablets have no hover: the ⋯ button shows the actions.
  const [actionsOpen, setActionsOpen] = useState(false)
  const localStatus = message.local_status
  const isPending = Boolean(localStatus)

  // ↑ in the empty box asked to edit this message.
  React.useEffect(() => {
    if (editRequest) {
      setEditContent(message.content || "")
      setIsEditing(true)
    }
    // Only when a new request comes in, not when the text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest])

  const isAuthor = currentUserId === message.sender_id
  const canEdit = isAuthor && !isPending
  const canDelete = (isAuthor || userRole === "owner" || userRole === "admin") && !isPending

  const hasBroadcastMention =
    /@channel/i.test(message.content || "") ||
    /@everyone/i.test(message.content || "") ||
    /@here/i.test(message.content || "")
  const isMentioned =
    currentUserId &&
    (hasBroadcastMention || message.mentioned_user_ids?.includes(currentUserId))
  const time = format(new Date(message.created_at), "HH:mm")

  const isEdited = Boolean(
    message.updated_at &&
    new Date(message.updated_at).getTime() - new Date(message.created_at).getTime() > 1000
  )

  const senderRole = message.sender?.account_role || "agent"
  const senderName = message.sender?.full_name || "Team Member"
  const initials = senderName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()

  const handleSaveEdit = async () => {
    if (!editContent.trim() || editContent === message.content) {
      setIsEditing(false)
      return
    }
    setIsSavingEdit(true)
    try {
      await onEditMessage?.(message.id, editContent.trim())
      setIsEditing(false)
    } finally {
      setIsSavingEdit(false)
    }
  }

  // Render message content with parsed @teammate mentions, @{contact:id:name} tokens, and inline GIF URLs
  // ```code blocks``` as boxes; everything else with mentions, links and inline formatting.
  const renderFormattedContent = () => {
    const text = message.content || ""
    if (text === "[Attachment]" && message.attachments && message.attachments.length > 0) {
      return null
    }
    return splitBlocks(text).map((b, k) =>
      b.t === "pre" ? (
        <pre
          key={`pre-${k}`}
          className={cn(
            "my-1 overflow-x-auto whitespace-pre rounded-md px-2.5 py-1.5 font-mono text-xs",
            isAuthor ? "bg-primary-foreground/15" : "bg-foreground/10",
          )}
        >
          {b.v}
        </pre>
      ) : (
        <React.Fragment key={`t-${k}`}>{renderRich(b.v)}</React.Fragment>
      ),
    )
  }

  const renderRich = (text: string) => {
    const regex = buildMentionRegex(memberNames, message.mentioned_user_ids || [])
    const parts = text.split(regex)

    return parts.map((part, index) => {
      if (!part) return null

      // Check if this part is a customer contact token
      const contactMatch = part.match(/^@\{contact:([a-f0-9-]+):([^}]+)\}$/)
      if (contactMatch) {
        const contactId = contactMatch[1]
        const contactName = contactMatch[2]

        const contactObj: TaggedContactInfo = (message.tagged_contacts || []).find(
          (c) => c.id === contactId
        ) || {
          id: contactId,
          name: contactName,
        }

        return (
          <button
            key={index}
            type="button"
            onClick={() => onSelectContact(contactObj)}
            className={cn(
              "inline-flex items-center gap-1 mx-1 px-2 py-0.5 rounded-full font-medium text-xs transition-colors cursor-pointer select-none",
              isAuthor
                ? "bg-primary-foreground/20 border border-primary-foreground/30 text-primary-foreground hover:bg-primary-foreground/30"
                : "bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25"
            )}
            title={`View contact record for ${contactName}`}
          >
            <UserCheck className={cn("h-3 w-3 shrink-0", isAuthor ? "text-primary-foreground" : "text-emerald-600 dark:text-emerald-400")} />
            <span>{contactName}</span>
          </button>
        )
      }

      // Check if this part is a user mention or broadcast mention
      if (part.startsWith("@")) {
        const trimmed = part.trim()
        const lower = trimmed.toLowerCase()
        const isChannel = lower === "@channel"
        const isEveryone = lower === "@everyone"
        const isHere = lower === "@here"
        const isBroadcast = isChannel || isEveryone || isHere

        if (isBroadcast) {
          return (
            <span
              key={index}
              className={cn(
                "inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-semibold text-xs mx-0.5 select-none shadow-xs",
                isAuthor
                  ? "bg-primary-foreground/20 text-primary-foreground border border-primary-foreground/30"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
              )}
            >
              {isChannel ? (
                <Megaphone className={cn("h-3 w-3 shrink-0", isAuthor ? "text-primary-foreground" : "text-amber-600 dark:text-amber-400")} />
              ) : isEveryone ? (
                <Users className={cn("h-3 w-3 shrink-0", isAuthor ? "text-primary-foreground" : "text-amber-600 dark:text-amber-400")} />
              ) : (
                <CircleDot className={cn("h-3 w-3 shrink-0", isAuthor ? "text-primary-foreground" : "text-amber-600 dark:text-amber-400")} />
              )}
              <span>{trimmed}</span>
            </span>
          )
        }

        return (
          <span
            key={index}
            className={cn(
              "inline-flex items-center px-1.5 py-0.5 rounded font-medium text-xs mx-0.5 select-none",
              isAuthor
                ? "bg-primary-foreground/20 text-primary-foreground"
                : "bg-primary/15 text-primary"
            )}
          >
            {part}
          </span>
        )
      }

      const tokens = splitLinks(part)
      return tokens.map((token, tIndex) => {
        if (token.type === "url") {
          const lower = token.value.toLowerCase()
          const isGif = lower.endsWith(".gif") || lower.includes("giphy.com") || lower.includes("tenor.com")
          if (isGif) {
            return (
              <div key={`${index}-${tIndex}`} className="my-1.5">
                <img
                  src={token.value}
                  alt="GIF"
                  className="max-h-64 max-w-sm rounded-xl object-contain border border-border shadow-xs cursor-pointer hover:opacity-95"
                  onClick={() => window.open(token.value, "_blank", "noopener")}
                  loading="lazy"
                />
              </div>
            )
          }
          return (
            <a
              key={`${index}-${tIndex}`}
              href={token.value}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 break-all hover:opacity-80 transition-opacity"
            >
              {token.value}
            </a>
          )
        }
        return (
          <span key={`${index}-${tIndex}`}>
            <Inline text={token.value} onPrimary={isAuthor} />
          </span>
        )
      })
    })
  }

  // Photos and videos as a WhatsApp-style grid (tap opens the full-screen
  // viewer); voice notes with speed; files as cards with Download.
  const renderAttachments = () => {
    const atts = message.attachments || []
    if (atts.length === 0) return null
    const tiles: GridTile[] = []
    const others: React.ReactNode[] = []
    atts.forEach((att: TeamChatAttachment, i: number) => {
      const l = attachmentLinks(att)
      if (!l.view) return
      const key = attachmentKey(message.id, i)
      if (l.kind === "image" || l.kind === "video") {
        tiles.push({ key, kind: l.kind, src: l.kind === "image" ? l.thumb : l.view, name: att.name, width: att.width, height: att.height })
      } else if (l.kind === "audio") {
        others.push(<VoiceNote key={key} src={l.view} downloadUrl={l.download} label={att.name?.includes("voice_note") ? "Voice message" : att.name} />)
      } else {
        others.push(<FileCard key={key} name={att.name} size={att.size} mime={att.mime_type || att.type} openUrl={l.view} downloadUrl={l.download} />)
      }
    })
    const openTile = (key: string) => {
      if (gallery && !isPending) gallery.open(key)
      else {
        const t = tiles.find((x) => x.key === key)
        if (t) window.open(t.src, "_blank", "noopener")
      }
    }
    return (
      <div className={cn("mt-2 flex flex-col gap-2", isAuthor ? "items-end" : "items-start")}>
        {tiles.length > 0 && <PhotoGrid tiles={tiles} onOpen={openTile} />}
        {others}
      </div>
    )
  }

  // Aggregate reactions by emoji
  const reactionMap = new Map<string, { count: number; reactedByMe: boolean }>()
  for (const r of message.reactions || []) {
    const existing = reactionMap.get(r.emoji) || { count: 0, reactedByMe: false }
    reactionMap.set(r.emoji, {
      count: existing.count + 1,
      reactedByMe: existing.reactedByMe || r.user_id === currentUserId,
    })
  }

  return (
    <>
      <div
        id={`message-${message.id}`}
        className={cn(
          "group relative flex gap-2 px-4 transition-colors",
          isGrouped ? "py-0.5" : "pt-2 pb-0.5",
          isAuthor ? "flex-row-reverse" : "flex-row"
        )}
      >
        {/* Sender Avatar for others only */}
        {!isAuthor && (
          !isGrouped ? (
            <Avatar className="h-8 w-8 shrink-0 mt-0.5 border border-border">
              <AvatarImage src={message.sender?.avatar_url || undefined} alt={senderName} />
              <AvatarFallback className="text-xs bg-muted font-medium text-foreground">
                {initials}
              </AvatarFallback>
            </Avatar>
          ) : (
            <div className="w-8 shrink-0" />
          )
        )}

        <div className={cn("min-w-0 flex flex-col max-w-[75%]", isAuthor ? "items-end" : "items-start")}>
          {/* Header (shown only when !isGrouped) */}
          {!isGrouped && (
            <div className={cn("flex items-center gap-2 mb-1", isAuthor && "flex-row-reverse")}>
              {!isAuthor && (
                <>
                  <span className="font-semibold text-xs text-foreground truncate">
                    {senderName}
                  </span>

                  {senderRole === "owner" ? (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium border border-amber-500/30 bg-amber-500/10 text-amber-500">
                      <Crown className="h-2.5 w-2.5" />
                      Owner
                    </span>
                  ) : senderRole === "admin" ? (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium border border-primary/30 bg-primary/10 text-primary">
                      <Shield className="h-2.5 w-2.5" />
                      Team Leader
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-medium border border-border bg-muted/60 text-muted-foreground">
                      <UserCog className="h-2.5 w-2.5" />
                      Team Member
                    </span>
                  )}
                </>
              )}

              <span
                title={format(new Date(message.created_at), "EEE d MMM yyyy, HH:mm")}
                className="text-[10px] text-muted-foreground opacity-70 flex items-center gap-1 cursor-default"
              >
                {message.pinned_at && <Pin className="h-2.5 w-2.5 text-primary" aria-label="Pinned" />}
                {isEdited && <span className="italic text-[9px] text-muted-foreground/80">(edited)</span>}
                {time}
              </span>
            </div>
          )}

          {/* Bubble around Quoted Reply + Content */}
          {isEditing ? (
            <div className="mt-1 space-y-2 w-full min-w-[280px]">
              <textarea
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                rows={2}
                className="w-full rounded-lg border border-primary/50 bg-background p-2 text-xs focus:outline-hidden focus:ring-1 focus:ring-primary"
                autoFocus
                aria-label="Edit message"
                onFocus={(e) => {
                  const end = e.currentTarget.value.length
                  e.currentTarget.setSelectionRange(end, end)
                }}
                onKeyDown={(e) => {
                  // Enter saves, Shift+Enter is a new line, Esc cancels.
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    handleSaveEdit()
                  } else if (e.key === "Escape") {
                    e.preventDefault()
                    setIsEditing(false)
                    setEditContent(message.content || "")
                  }
                }}
              />
              <p className="text-[10px] text-muted-foreground">Enter to save · Esc to cancel</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={handleSaveEdit}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  <Check className="h-3.5 w-3.5" /> Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false)
                    setEditContent(message.content || "")
                  }}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium bg-muted text-muted-foreground hover:bg-muted/80"
                >
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              </div>
            </div>
          ) : (
            <div
              className={cn(
                "rounded-2xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words shadow-2xs",
                isAuthor
                  ? "bg-primary text-primary-foreground rounded-br-md"
                  : "bg-muted text-foreground rounded-bl-md",
                isMentioned && !isAuthor && "ring-2 ring-amber-400",
                localStatus === "sending" && "opacity-70",
                localStatus === "failed" && "ring-2 ring-destructive/70 opacity-80"
              )}
            >
              {message.forwarded && (
                <span className={cn("mb-0.5 flex items-center gap-1 text-[11px] italic", isAuthor ? "text-primary-foreground/75" : "text-muted-foreground")}>
                  <Forward className="h-3 w-3" /> Forwarded
                </span>
              )}
              {/* Quoted Reply Preview inside the bubble */}
              {message.reply_to && (
                <button
                  type="button"
                  onClick={() => onJumpToMessage?.(message.reply_to!.id)}
                  className={cn(
                    "flex w-full items-center gap-2 mb-1.5 px-2.5 py-1 rounded-md text-left text-xs cursor-pointer transition-colors max-w-lg",
                    isAuthor
                      ? "bg-primary-foreground/15 border-l-2 border-primary-foreground text-primary-foreground hover:bg-primary-foreground/20"
                      : "bg-background/60 border-l-2 border-primary text-foreground hover:bg-background/80"
                  )}
                  title="Click to view original message"
                  aria-label={`Go to the message from ${message.reply_to.sender_name || "Teammate"} this replies to`}
                >
                  <CornerUpLeft className={cn("h-3 w-3 shrink-0", isAuthor ? "text-primary-foreground" : "text-primary")} />
                  <span className={cn("font-semibold text-[11px] truncate max-w-[120px]", isAuthor ? "text-primary-foreground" : "text-primary")}>
                    {message.reply_to.sender_name || "Teammate"}:
                  </span>
                  <span className={cn("truncate text-[11px]", isAuthor ? "text-primary-foreground/80" : "text-muted-foreground")}>
                    {message.reply_to.content}
                  </span>
                </button>
              )}

              {renderFormattedContent()}
            </div>
          )}

          {/* Multimedia Attachments */}
          {renderAttachments()}

          {/* Still sending / not sent (src/lib/team-chat/outbox.ts) */}
          {localStatus === "sending" && (
            <span className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground" role="status">
              <Clock className="h-3 w-3" /> Sending…
            </span>
          )}
          {localStatus === "failed" && (
            <div className="mt-1 flex flex-wrap items-center justify-end gap-2 text-[11px]" role="alert">
              <span className="flex items-center gap-1 font-medium text-destructive">
                <AlertCircle className="h-3.5 w-3.5" />
                Not sent{message.local_error ? ` · ${message.local_error}` : ""}
              </span>
              <button
                type="button"
                onClick={() => onRetry?.(message.id)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 font-medium text-foreground hover:bg-muted"
              >
                <RotateCw className="h-3 w-3" /> Retry
              </button>
              <button
                type="button"
                onClick={() => onDiscard?.(message.id)}
                className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Discard
              </button>
            </div>
          )}

          {/* Reactions row */}
          {reactionMap.size > 0 && (
            <div className={cn("flex flex-wrap gap-1.5 mt-1.5", isAuthor ? "justify-end" : "justify-start")}>
              {Array.from(reactionMap.entries()).map(([emoji, { count, reactedByMe }]) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onToggleReaction(message.id, emoji)}
                  aria-label={`${emoji} ${count}${reactedByMe ? ", including you" : ""}. Click to ${reactedByMe ? "remove yours" : "add yours"}`}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs border transition-colors",
                    reactedByMe
                      ? "bg-primary/15 border-primary/40 text-primary"
                      : "bg-card border-border hover:bg-muted text-muted-foreground"
                  )}
                >
                  <span>{emoji}</span>
                  <span className="text-[10px] font-medium">{count}</span>
                </button>
              ))}
            </div>
          )}

          {/* The task made from this message (migration 111) */}
          {message.task && (
            <div
              className={cn(
                "mt-1.5 flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2.5 py-1.5 text-[11px]",
                isTaskOpen(message.task.status)
                  ? "border-emerald-500/30 bg-emerald-500/5"
                  : "border-border bg-muted/40 text-muted-foreground"
              )}
            >
              <CheckSquare className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <a
                href={`/tasks?task=${message.task.id}`}
                className={cn("max-w-[220px] truncate font-medium hover:underline", !isTaskOpen(message.task.status) && "line-through")}
                title={message.task.title}
              >
                {message.task.title}
              </a>
              <span
                className={cn(
                  "rounded-full px-1.5 py-px text-[10px] font-semibold",
                  message.task.status === "completed"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : message.task.status === "cancelled"
                      ? "bg-muted text-muted-foreground"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                )}
              >
                {TASK_STATUS_LABEL[message.task.status] || message.task.status}
              </span>
              {message.task.assignee_name && <span className="text-muted-foreground">{message.task.assignee_name}</span>}
              {message.task.target_date && (
                <span className="flex items-center gap-0.5 text-muted-foreground">
                  <CalendarDays className="h-3 w-3" />
                  {format(new Date(`${message.task.target_date.slice(0, 10)}T00:00:00`), "d MMM")}
                </span>
              )}
              {onTaskDone && isTaskOpen(message.task.status) && message.task.status !== "review" && (
                <button
                  type="button"
                  onClick={() => onTaskDone(message)}
                  className="ml-auto inline-flex items-center gap-1 rounded-md border border-emerald-500/40 px-1.5 py-px font-medium text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                >
                  <Check className="h-3 w-3" /> Mark done
                </button>
              )}
            </div>
          )}

          {/* My reminder (migration 111) */}
          {message.my_reminder_at && (
            <button
              type="button"
              onClick={() => onRemind?.(message)}
              className="mt-1 inline-flex items-center gap-1 rounded-full bg-orange-500/10 px-2 py-0.5 text-[10px] font-medium text-orange-700 hover:bg-orange-500/20 dark:text-orange-300"
              title="Change or cancel the reminder"
            >
              <AlarmClock className="h-3 w-3" /> Reminder · {reminderLabel(message.my_reminder_at)}
            </button>
          )}

          {/* Thread under this message (migration 111) */}
          {onOpenThread && (message.reply_count ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => onOpenThread(message)}
              className="mt-1 inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/10"
            >
              <MessagesSquare className="h-3.5 w-3.5" />
              {replyCountLabel(message.reply_count ?? 0)}
              {message.last_reply_at && (
                <span className="font-normal text-muted-foreground">· {format(new Date(message.last_reply_at), "d MMM, HH:mm")}</span>
              )}
            </button>
          )}
        </div>

        {/* Touch screens: ⋯ shows the actions (no hover there) */}
        {!isPending && (
          <button
            type="button"
            onClick={() => setActionsOpen((v) => !v)}
            className="hidden pointer-coarse:flex self-center shrink-0 rounded-full p-1.5 text-muted-foreground hover:bg-muted"
            aria-label="Message actions"
            aria-expanded={actionsOpen}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        )}

        {/* Action bar: on hover, on keyboard focus, or after ⋯ */}
        {!isPending && (
        <div
          role="toolbar"
          aria-label="Message actions"
          onClick={() => setActionsOpen(false)}
          className={cn(
            "absolute top-2 items-center gap-1 rounded-lg border border-border bg-popover/90 backdrop-blur-sm p-1 shadow-sm z-10",
            actionsOpen ? "flex" : "hidden group-hover:flex group-focus-within:flex",
            isAuthor ? "left-4" : "right-4"
          )}
        >
          {/* Quick Reaction Emojis */}
          {["👍", "❤️", "😂", "🚀", "🔥"].map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onToggleReaction(message.id, emoji)}
              className="rounded p-1 hover:bg-muted text-xs transition-colors"
              title={`React with ${emoji}`}
              aria-label={`React with ${emoji}`}
            >
              {emoji}
            </button>
          ))}

          <div className="h-3.5 w-px bg-border/80 mx-0.5" />

          {/* Reply Button */}
          <button
            type="button"
            onClick={() => onReplyMessage?.(message)}
            className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted text-xs transition-colors"
            title="Quote Reply"
            aria-label="Reply"
          >
            <Reply className="h-3.5 w-3.5" />
          </button>
          {onOpenThread && (
            <button
              type="button"
              onClick={() => onOpenThread(message)}
              className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted text-xs transition-colors"
              title="Reply in thread"
              aria-label="Reply in thread"
            >
              <MessagesSquare className="h-3.5 w-3.5" />
            </button>
          )}
          {onRemind && (
            <button
              type="button"
              onClick={() => onRemind(message)}
              className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted text-xs transition-colors"
              title={message.my_reminder_at ? "Change reminder" : "Remind me about this"}
              aria-label={message.my_reminder_at ? "Change reminder" : "Remind me about this"}
            >
              <AlarmClock className="h-3.5 w-3.5" />
            </button>
          )}
          {onForward && (
            <button
              type="button"
              onClick={() => onForward(message)}
              className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted text-xs transition-colors"
              title="Forward"
              aria-label="Forward"
            >
              <Forward className="h-3.5 w-3.5" />
            </button>
          )}
          {onTogglePin && (
            <button
              type="button"
              onClick={() => onTogglePin(message)}
              className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted text-xs transition-colors"
              title={message.pinned_at ? "Unpin" : "Pin in this chat"}
              aria-label={message.pinned_at ? "Unpin" : "Pin in this chat"}
            >
              {message.pinned_at ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
            </button>
          )}
          {/* Convert to CRM Task Button */}
          <button
            type="button"
            onClick={() => onConvertToTask?.(message)}
            className="rounded p-1 text-muted-foreground hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-500/10 text-xs transition-colors"
            title="Convert to Task"
            aria-label="Make a task from this message"
          >
            <CheckSquare className="h-3.5 w-3.5" />
          </button>

          {/* Edit Button (author only) */}
          {canEdit && !isEditing && (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted text-xs transition-colors"
              title="Edit message (↑ in an empty box)"
              aria-label="Edit message"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Delete Button */}
          {canDelete && (
            <>
              {confirmDelete ? (
                <div className="flex items-center gap-1 pl-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteMessage?.(message.id)
                      setConfirmDelete(false)
                    }}
                    className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors shadow-2xs whitespace-nowrap"
                  >
                    {!isAuthor ? `Delete ${senderName}'s message?` : "Delete"}
                    {(message.reply_count ?? 0) > 0 && ` and its ${replyCountLabel(message.reply_count ?? 0)}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-muted transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setConfirmDelete(true)
                  }}
                  className="rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 text-xs transition-colors"
                  title="Delete message"
                  aria-label="Delete message"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}
        </div>
        )}
      </div>

    </>
  )
}
