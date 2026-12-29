"use client"

import React, { useState, useRef, useCallback, useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Send, AtSign, Paperclip, X, Image as ImageIcon, Users, UserCheck, Loader2, Megaphone, CircleDot, CornerUpLeft, Mic, Square } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import { uploadTeamChatFile } from "@/lib/storage/upload-media"
import { toast } from "sonner"
import type { TeamChatAttachment } from "@/types"
import { wrapSelection } from "@/lib/team-chat/format"
import { loadDraft, saveDraft } from "@/lib/team-chat/drafts"
import { makeThumbnail } from "@/lib/media/thumbnail"

interface MentionMember {
  user_id: string
  full_name: string
  avatar_url?: string | null
  account_role?: string | null
}

interface MentionContact {
  id: string
  name: string
  phone?: string | null
  avatar_url?: string | null
  conversation_id?: string | null
}

interface SpecialMention {
  id: string
  name: string
  label: string
  description: string
  badge: string
  icon: "channel" | "everyone" | "here"
}

const SPECIAL_MENTIONS: SpecialMention[] = [
  {
    id: "special-channel",
    name: "channel",
    label: "@channel",
    description: "Notify all members in this channel",
    badge: "Channel",
    icon: "channel",
  },
  {
    id: "special-everyone",
    name: "everyone",
    label: "@everyone",
    description: "Notify all organization team members",
    badge: "All Org",
    icon: "everyone",
  },
  {
    id: "special-here",
    name: "here",
    label: "@here",
    description: "Notify only online and active members",
    badge: "Online Only",
    icon: "here",
  },
]

interface TeamMessageComposerProps {
  roomId: string
  accountId: string
  onSendMessage: (
    content: string,
    taggedContactIds: string[],
    mentionedUserIds: string[],
    attachments?: TeamChatAttachment[],
    replyToId?: string | null
  ) => Promise<void>
  disabled?: boolean
  placeholder?: string
  onTyping?: () => void
  replyTo?: {
    id: string
    content: string
    sender_name?: string
  } | null
  onCancelReply?: () => void
  /** ↑ in an empty box: edit my last message. */
  onEditLast?: () => void
  /** Where the draft is kept (default: the chat). A thread box uses its own. */
  draftKey?: string
  /** Shrinks the box for side panels. */
  compact?: boolean
}

export function TeamMessageComposer({
  roomId,
  accountId,
  onSendMessage,
  disabled = false,
  placeholder = "Message #channel... Type @ to mention, or attach GIFs/media",
  onTyping,
  replyTo,
  onCancelReply,
  onEditLast,
  draftKey,
  compact = false,
}: TeamMessageComposerProps) {
  const draftId = draftKey ?? roomId
  const [content, setContent] = useState("")
  const [uploading, setUploading] = useState(false)
  const [attachments, setAttachments] = useState<TeamChatAttachment[]>([])

  const [showMentionMenu, setShowMentionMenu] = useState(false)
  const [mentionTab, setMentionTab] = useState<"team" | "contacts">("team")
  const [mentionQuery, setMentionQuery] = useState("")
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionMembers, setMentionMembers] = useState<MentionMember[]>([])
  const [mentionContacts, setMentionContacts] = useState<MentionContact[]>([])
  const [taggedContacts, setTaggedContacts] = useState<Map<string, MentionContact>>(new Map())
  const [mentionedUsers, setMentionedUsers] = useState<Map<string, MentionMember>>(new Map())
  const [isRecording, setIsRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const timerRef = useRef<NodeJS.Timeout | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const mentionMenuRef = useRef<HTMLDivElement>(null)
  const roomIdRef = useRef(draftId)
  roomIdRef.current = draftId

  // Drafts, per chat (src/lib/team-chat/drafts.ts). Saving comes first: on the
  // render where the chat changes it still holds the old chat's text, and
  // loadedRoomRef keeps it from being written under the new chat.
  const loadedRoomRef = useRef<string | null>(null)
  useEffect(() => {
    if (!draftId || loadedRoomRef.current !== draftId) return
    saveDraft(draftId, {
      text: content,
      mentions: Array.from(mentionedUsers.values()).map((m) => ({ user_id: m.user_id, full_name: m.full_name })),
      attachments,
    })
  }, [draftId, content, mentionedUsers, attachments])
  useEffect(() => {
    loadedRoomRef.current = draftId
    const d = draftId ? loadDraft(draftId) : null
    setContent(d?.text ?? "")
    setMentionedUsers(new Map((d?.mentions ?? []).map((m) => [m.user_id, m])))
    setAttachments(d?.attachments ?? [])
    setTaggedContacts(new Map())
    setShowMentionMenu(false)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.style.height = "auto"
      if (d?.text) el.style.height = `${Math.min(el.scrollHeight, 160)}px`
    })
  }, [draftId])

  // Fetch mentions based on query
  const fetchMentions = useCallback(async (q: string) => {
    try {
      const res = await fetch(`/api/team-chat/search-mentions?q=${encodeURIComponent(q)}`)
      if (res.ok) {
        const data = await res.json()
        setMentionMembers(data.members || [])
        setMentionContacts(data.contacts || [])
      }
    } catch {
      // Ignore background errors
    }
  }, [])

  // Detect @ character in textarea to trigger mention popup
  const handleContentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const el = e.target
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
    const val = el.value
    setContent(val)
    onTyping?.()

    const cursorPos = e.target.selectionStart || 0
    const textBeforeCursor = val.slice(0, cursorPos)
    const match = textBeforeCursor.match(/@([a-zA-Z0-9_-]*)$/)

    if (match) {
      const query = match[1]
      setMentionQuery(query)
      setShowMentionMenu(true)
      setMentionIndex(0)
      fetchMentions(query)
    } else {
      setShowMentionMenu(false)
    }
  }

  // Handle file uploads (Images, GIFs, Videos, Documents)
  const handleFileUpload = async (file: File) => {
    const startedIn = draftId
    setUploading(true)
    try {
      const { path } = await uploadTeamChatFile(accountId, roomId, file)
      const localPreviewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined
      const newAttachment: TeamChatAttachment = {
        path,
        url: localPreviewUrl,
        name: file.name,
        size: file.size,
        type: file.type || "application/octet-stream",
        mime_type: file.type || "application/octet-stream",
      }
      // Photos: a small preview copy, so chats load fast on phones. Optional.
      const thumb = await makeThumbnail(file)
      if (thumb) {
        newAttachment.width = thumb.width
        newAttachment.height = thumb.height
        try {
          const base = file.name.replace(/\.[^.]+$/, "") || "photo"
          const up = await uploadTeamChatFile(accountId, roomId, new File([thumb.blob], `thumb_${base}.jpg`, { type: "image/jpeg" }))
          newAttachment.thumb_path = up.path
        } catch {
          // The full photo is still there.
        }
      }
      if (roomIdRef.current !== startedIn) {
        // They moved to another chat meanwhile: the file stays with the chat it was meant for.
        const d = loadDraft(startedIn)
        saveDraft(startedIn, { text: d?.text ?? "", mentions: d?.mentions ?? [], attachments: [...(d?.attachments ?? []), newAttachment] })
        toast.success(`${file.name} is attached to your draft in the other chat`)
        return
      }
      setAttachments((prev) => [...prev, newAttachment])
      toast.success(`Attached ${file.name}`)
    } catch (err) {
      console.error("Attachment upload failed:", err)
      toast.error(err instanceof Error ? err.message : "Failed to upload file")
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  // Several files at once (like WhatsApp), up to 10, one after another.
  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? [])
    if (picked.length > 10) toast.info("Up to 10 files at a time: the first 10 are being attached")
    for (const f of picked.slice(0, 10)) await handleFileUpload(f)
  }

  // Handle paste for GIFs / images from clipboard
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items
    if (!items) return

    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        const file = items[i].getAsFile()
        if (file) {
          e.preventDefault()
          handleFileUpload(file)
          return
        }
      }
    }
  }

  const matchingSpecials = SPECIAL_MENTIONS.filter(
    (sm) =>
      sm.name.toLowerCase().includes(mentionQuery.toLowerCase()) ||
      sm.label.toLowerCase().includes(mentionQuery.toLowerCase()) ||
      sm.description.toLowerCase().includes(mentionQuery.toLowerCase())
  )


  // Start Voice Recording
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mediaRecorder = new MediaRecorder(stream)
      mediaRecorderRef.current = mediaRecorder
      audioChunksRef.current = []

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          audioChunksRef.current.push(e.data)
        }
      }

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop())
        if (audioChunksRef.current.length > 0) {
          const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' })
          const audioFile = new File([audioBlob], `voice_note_${Date.now()}.webm`, { type: 'audio/webm' })
          await handleFileUpload(audioFile)
        }
      }

      mediaRecorder.start()
      setIsRecording(true)
      setRecordSeconds(0)
      timerRef.current = setInterval(() => {
        setRecordSeconds((prev) => prev + 1)
      }, 1000)
    } catch (err) {
      console.error('Failed to access microphone:', err)
      toast.error('Could not access microphone')
    }
  }

  // Stop and save recording
  const stopRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current)
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    }
    setIsRecording(false)
  }

  // Cancel recording without saving
  const cancelRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current)
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      audioChunksRef.current = []
      mediaRecorderRef.current.stop()
    }
    setIsRecording(false)
  }

  // Insert a broadcast mention (@channel, @everyone, @here)
  const selectSpecialMention = (sm: SpecialMention) => {
    if (!textareaRef.current) return
    const cursorPos = textareaRef.current.selectionStart || 0
    const textBeforeCursor = content.slice(0, cursorPos)
    const textAfterCursor = content.slice(cursorPos)

    const replacedText = textBeforeCursor.replace(/@([a-zA-Z0-9_-]*)$/, `${sm.label} `)
    setContent(replacedText + textAfterCursor)
    setShowMentionMenu(false)

    setTimeout(() => {
      textareaRef.current?.focus()
    }, 10)
  }

  // Insert a teammate mention
  const selectMember = (member: MentionMember) => {
    if (!textareaRef.current) return
    const cursorPos = textareaRef.current.selectionStart || 0
    const textBeforeCursor = content.slice(0, cursorPos)
    const textAfterCursor = content.slice(cursorPos)

    const replacedText = textBeforeCursor.replace(/@([a-zA-Z0-9_-]*)$/, `@${member.full_name} `)
    setContent(replacedText + textAfterCursor)
    setMentionedUsers((prev) => new Map(prev).set(member.user_id, member))
    setShowMentionMenu(false)

    setTimeout(() => {
      textareaRef.current?.focus()
    }, 10)
  }

  // Insert a customer contact tag
  const selectContact = (contact: MentionContact) => {
    if (!textareaRef.current) return
    const cursorPos = textareaRef.current.selectionStart || 0
    const textBeforeCursor = content.slice(0, cursorPos)
    const textAfterCursor = content.slice(cursorPos)

    // Tag token: @{contact:id:name}
    const token = `@{contact:${contact.id}:${contact.name}} `
    const replacedText = textBeforeCursor.replace(/@([a-zA-Z0-9_-]*)$/, token)
    setContent(replacedText + textAfterCursor)
    setTaggedContacts((prev) => new Map(prev).set(contact.id, contact))
    setShowMentionMenu(false)

    setTimeout(() => {
      textareaRef.current?.focus()
    }, 10)
  }

  // Handle keyboard events (Arrow keys, Enter, Esc)
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showMentionMenu) {
      const activeListLength =
        mentionTab === "team"
          ? matchingSpecials.length + mentionMembers.length
          : mentionContacts.length

      if (e.key === "ArrowDown") {
        e.preventDefault()
        setMentionIndex((prev) => (prev + 1) % Math.max(activeListLength, 1))
        return
      }
      if (e.key === "ArrowUp") {
        e.preventDefault()
        setMentionIndex((prev) => (prev - 1 + Math.max(activeListLength, 1)) % Math.max(activeListLength, 1))
        return
      }
      if (e.key === "Tab") {
        e.preventDefault()
        setMentionTab((prev) => (prev === "team" ? "contacts" : "team"))
        setMentionIndex(0)
        return
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault()
        if (mentionTab === "team") {
          if (mentionIndex < matchingSpecials.length) {
            selectSpecialMention(matchingSpecials[mentionIndex])
          } else {
            const memberIdx = mentionIndex - matchingSpecials.length
            if (mentionMembers[memberIdx]) {
              selectMember(mentionMembers[memberIdx])
            }
          }
        } else if (mentionTab === "contacts" && mentionContacts[mentionIndex]) {
          selectContact(mentionContacts[mentionIndex])
        }
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        setShowMentionMenu(false)
        return
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSend()
      return
    }
    // Ctrl+B bold, Ctrl+I italic, Ctrl+Shift+X strike, Ctrl+E code (format.ts).
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    const mark = !mod || e.altKey ? null
      : k === "b" && !e.shiftKey ? "*"
      : k === "i" && !e.shiftKey ? "_"
      : k === "x" && e.shiftKey ? "~"
      : k === "e" && !e.shiftKey ? "`"
      : null
    if (mark) {
      const el = e.currentTarget
      if (el.selectionStart !== el.selectionEnd) {
        e.preventDefault()
        const w = wrapSelection(content, el.selectionStart, el.selectionEnd, mark)
        setContent(w.value)
        requestAnimationFrame(() => {
          textareaRef.current?.setSelectionRange(w.start, w.end)
        })
        return
      }
    }
    // ↑ in an empty box edits my last message; Esc drops the reply.
    if (e.key === "ArrowUp" && !content && attachments.length === 0 && onEditLast && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      onEditLast()
      return
    }
    if (e.key === "Escape" && replyTo) {
      e.preventDefault()
      onCancelReply?.()
    }
  }

  const handleSend = async () => {
    const hasContent = content.trim().length > 0
    const hasAttachments = attachments.length > 0
    if ((!hasContent && !hasAttachments) || disabled || uploading) return

    // Extract all tagged contact IDs from content tokens `@{contact:<id>:<name>}`
    const contactIdMatches = Array.from(content.matchAll(/@\{contact:([a-f0-9-]+):[^}]+\}/g)).map(
      (m) => m[1]
    )
    const taggedIds = Array.from(new Set([...contactIdMatches, ...Array.from(taggedContacts.keys())]))
    const mentionedIds = Array.from(mentionedUsers.entries())
      .filter(([id, member]: [string, any]) => {
        const name = member?.name || member?.full_name || ''
        return name && content.toLowerCase().includes(`@${name.toLowerCase()}`)
      })
      .map(([id]) => id)

    // The message shows at once in the chat ("Sending…") and the box is free
    // for the next one; if it fails it stays there with Retry (page + outbox.ts).
    const text = content.trim() || (hasAttachments ? "[Attachment]" : "")
    const files = attachments.map((att) => ({
      path: att.path,
      name: att.name,
      size: att.size,
      type: att.type || att.mime_type,
      mime_type: att.mime_type || att.type,
      thumb_path: att.thumb_path,
      width: att.width,
      height: att.height,
    }))
    const replyId = replyTo?.id || null
    onCancelReply?.()
    setContent("")
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto"
    }
    setAttachments([])
    setTaggedContacts(new Map())
    setMentionedUsers(new Map())
    setShowMentionMenu(false)
    Promise.resolve(onSendMessage(text, taggedIds, mentionedIds, files, replyId)).catch(() => {})
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  return (
    <div className={cn("relative border-t border-border/60 bg-card p-2", !compact && "sm:p-3")}>
      {/* Hidden File Input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileInputChange}
        multiple
        accept="image/*,video/*,audio/*,.gif,.pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt,.zip"
        className="hidden"
      />

      {/* Quoted Reply Preview Bar */}
      {replyTo && (
        <div className="flex items-center justify-between mb-2 px-3 py-1.5 rounded-lg bg-primary/10 border border-primary/20 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <CornerUpLeft className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="font-semibold text-primary truncate max-w-[120px]">
              Replying to {replyTo.sender_name || "Teammate"}:
            </span>
            <span className="truncate text-muted-foreground">{replyTo.content}</span>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            className="text-muted-foreground hover:text-foreground rounded p-0.5 ml-2 transition-colors cursor-pointer"
            title="Cancel reply (Esc)"
            aria-label="Cancel reply"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {/* Attachments Preview Bar */}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2 p-2 rounded-lg bg-muted/40 border border-border/60">
          {attachments.map((att, i) => {
            const isImageOrGif =
              att.type?.startsWith("image/") ||
              att.mime_type?.startsWith("image/") ||
              Boolean(att.url && (att.url.endsWith(".gif") || att.url.endsWith(".png") || att.url.endsWith(".jpg") || att.url.endsWith(".webp"))) ||
              att.name.endsWith(".gif") ||
              att.name.endsWith(".png") ||
              att.name.endsWith(".jpg") ||
              att.name.endsWith(".webp")

            return (
              <div
                key={i}
                className="relative group flex items-center gap-2 rounded-lg border border-border bg-card p-1.5 pr-3 shadow-xs"
              >
                {isImageOrGif && att.url ? (
                  <img
                    src={att.url}
                    alt={att.name}
                    className="h-10 w-10 rounded-md object-cover border border-border"
                  />
                ) : (
                  <div className="flex h-10 w-10 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <ImageIcon className="h-5 w-5" />
                  </div>
                )}
                <div className="max-w-[140px] truncate text-xs font-medium">
                  {att.name}
                </div>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                  className="rounded-full p-0.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                  title="Remove attachment"
                  aria-label={`Remove ${att.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* Floating Mention Autocomplete Menu */}
      {showMentionMenu && (
        <div
          ref={mentionMenuRef}
          className="absolute bottom-full left-2 sm:left-4 mb-2 w-[calc(100%-1rem)] sm:w-80 rounded-xl border border-border bg-popover text-popover-foreground shadow-xl z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-100"
        >
          {/* Tabs header */}
          <div className="flex border-b border-border/60 bg-muted/30 p-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setMentionTab("team")
                setMentionIndex(0)
              }}
              className={cn(
                "flex-1 py-1 px-2 rounded-md font-medium text-xs flex items-center justify-center gap-1.5 transition-colors",
                mentionTab === "team"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Users className="h-3.5 w-3.5 text-primary" />
              Teammates ({matchingSpecials.length + mentionMembers.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setMentionTab("contacts")
                setMentionIndex(0)
              }}
              className={cn(
                "flex-1 py-1 px-2 rounded-md font-medium text-xs flex items-center justify-center gap-1.5 transition-colors",
                mentionTab === "contacts"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <UserCheck className="h-3.5 w-3.5 text-emerald-500" />
              CRM Contacts ({mentionContacts.length})
            </button>
          </div>

          {/* List items */}
          <div className="max-h-56 overflow-y-auto p-1 text-xs">
            {mentionTab === "team" ? (
              matchingSpecials.length === 0 && mentionMembers.length === 0 ? (
                <div className="py-4 text-center text-muted-foreground text-xs">
                  No teammates or broadcast mentions found matching &quot;@{mentionQuery}&quot;
                </div>
              ) : (
                <>
                  {matchingSpecials.length > 0 && (
                    <div className="mb-1.5 pb-1 border-b border-border/50">
                      <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                        <Megaphone className="h-3 w-3 text-amber-500" />
                        Broadcast Mentions
                      </div>
                      {matchingSpecials.map((sm, idx) => {
                        const isSelected = idx === mentionIndex
                        return (
                          <button
                            key={sm.id}
                            type="button"
                            onClick={() => selectSpecialMention(sm)}
                            className={cn(
                              "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors cursor-pointer",
                              isSelected
                                ? "bg-amber-500 text-white font-medium"
                                : "hover:bg-amber-500/10 text-foreground"
                            )}
                          >
                            <div
                              className={cn(
                                "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-xs",
                                isSelected
                                  ? "bg-white/20 border-white/40 text-white"
                                  : "bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400"
                              )}
                            >
                              {sm.icon === "channel" ? (
                                <Megaphone className="h-3.5 w-3.5" />
                              ) : sm.icon === "everyone" ? (
                                <Users className="h-3.5 w-3.5" />
                              ) : (
                                <CircleDot className="h-3.5 w-3.5" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-xs flex items-center justify-between">
                                <span>{sm.label}</span>
                                <span
                                  className={cn(
                                    "text-[9px] px-1.5 py-0.2 rounded font-normal uppercase",
                                    isSelected
                                      ? "bg-white/20 text-white"
                                      : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                  )}
                                >
                                  {sm.badge}
                                </span>
                              </div>
                              <div
                                className={cn(
                                  "text-[10px] truncate",
                                  isSelected ? "text-white/80" : "text-muted-foreground"
                                )}
                              >
                                {sm.description}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {mentionMembers.length > 0 && (
                    <div>
                      {matchingSpecials.length > 0 && (
                        <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                          <Users className="h-3 w-3 text-primary" />
                          Individual Teammates
                        </div>
                      )}
                      {mentionMembers.map((member, idx) => {
                        const overallIndex = matchingSpecials.length + idx
                        const isSelected = overallIndex === mentionIndex
                        return (
                          <button
                            key={member.user_id}
                            type="button"
                            onClick={() => selectMember(member)}
                            className={cn(
                              "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors cursor-pointer",
                              isSelected ? "bg-primary text-primary-foreground font-medium" : "hover:bg-muted"
                            )}
                          >
                            <Avatar className="h-6 w-6">
                              <AvatarImage src={member.avatar_url || undefined} />
                              <AvatarFallback className="text-[10px] bg-primary/10 text-primary">
                                {member.full_name?.slice(0, 2).toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-xs">
                                {member.full_name}
                              </div>
                              <div className={cn("text-[10px]", isSelected ? "text-primary-foreground/80" : "text-muted-foreground")}>
                                {member.account_role || "member"}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </>
              )
            ) : mentionContacts.length === 0 ? (
              <div className="py-4 text-center text-muted-foreground text-xs">
                No customer contacts found matching &quot;@{mentionQuery}&quot;
              </div>
            ) : (
              mentionContacts.map((contact, idx) => {
                const isSelected = idx === mentionIndex
                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => selectContact(contact)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors",
                      isSelected ? "bg-emerald-600 text-white font-medium" : "hover:bg-muted"
                    )}
                  >
                    <Avatar className="h-6 w-6">
                      <AvatarImage src={contact.avatar_url || undefined} />
                      <AvatarFallback className="text-[10px] bg-emerald-500/10 text-emerald-600">
                        {contact.name?.slice(0, 2).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-xs">
                        {contact.name}
                      </div>
                      <div className={cn("text-[10px] font-mono truncate", isSelected ? "text-white/80" : "text-muted-foreground")}>
                        {contact.phone || "No phone"}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>

          <div className="border-t border-border/40 bg-muted/20 px-2.5 py-1 text-[10px] text-muted-foreground flex justify-between">
            <span>↑↓ to navigate</span>
            <span>[Tab] to switch Team/Contacts</span>
            <span>[Enter] to select</span>
          </div>
        </div>
      )}

      {/* Composer Input Area */}
      <div className="flex items-end gap-2 rounded-xl border border-border/80 bg-background px-3 py-2 focus-within:border-primary/50 focus-within:ring-1 focus-within:ring-primary/30 transition-all">
        {/* Mention Button */}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0 rounded-lg"
          onClick={() => {
            setContent((prev) => prev + "@")
            setShowMentionMenu(true)
            fetchMentions("")
            textareaRef.current?.focus()
          }}
          title="Mention teammate or tag customer contact (@)"
          aria-label="Mention a teammate or tag a client"
        >
          <AtSign className="h-4 w-4" />
        </Button>

        {/* Attachment Upload Button (GIFs, Images, Multimedia) */}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={uploading}
          className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0 rounded-lg"
          onClick={() => fileInputRef.current?.click()}
          title="Attach GIFs, images, videos or documents"
          aria-label="Attach a file"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
          ) : (
            <Paperclip className="h-4 w-4" />
          )}
        </Button>
        {/* Voice Note Button */}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={uploading}
          className={cn(
            "h-8 w-8 shrink-0 rounded-lg transition-colors",
            isRecording
              ? "text-destructive bg-destructive/10 animate-pulse"
              : "text-muted-foreground hover:text-foreground"
          )}
          onClick={isRecording ? stopRecording : startRecording}
          title={isRecording ? "Stop and attach voice note" : "Record voice message"}
          aria-label={isRecording ? `Stop recording (${recordSeconds} seconds) and attach` : "Record a voice note"}
        >
          {isRecording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </Button>

        <Textarea
          ref={textareaRef}
          value={content}
          onChange={handleContentChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder}
          disabled={disabled}
          className="min-h-[38px] max-h-[160px] flex-1 resize-none border-0 bg-transparent p-1 text-sm shadow-none focus-visible:ring-0 placeholder:text-muted-foreground"
          rows={1}
          aria-label="Message"
        />

        <Button
          type="button"
          size="sm"
          onClick={handleSend}
          disabled={(!content.trim() && attachments.length === 0) || disabled || uploading}
          className="h-8 px-2.5 sm:px-3 shrink-0 rounded-lg gap-1.5 shadow-sm"
          aria-label="Send message"
        >
          <span className="hidden sm:inline">Send</span>
          <Send className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}
