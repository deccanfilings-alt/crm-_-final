"use client"

// "Media, files & links" for one chat, like WhatsApp's contact info page:
// a photo/video grid (tap opens the full-screen viewer), every file with
// Download, and every link, newest first, each with "Show in chat".

import React, { useMemo, useState } from "react"
import { format } from "date-fns"
import { Link2, MessageSquareText, Play } from "lucide-react"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import { FileCard } from "./file-card"
import { VoiceNote } from "./voice-note"
import { linkHost, type ChatMedia } from "@/lib/media/panel"

type Tab = "media" | "files" | "links"

interface MediaPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: ChatMedia
  loading?: boolean
  /** Some older messages may not be included (shown as a note). */
  partial?: boolean
  onOpenMedia: (index: number) => void
  onShowInChat: (messageId: string) => void
}

function Meta({ senderName, at }: { senderName?: string; at: string }) {
  return (
    <p className="truncate text-[11px] text-muted-foreground">
      {[senderName, format(new Date(at), "d MMM yyyy, h:mm a")].filter(Boolean).join(" · ")}
    </p>
  )
}

export function MediaPanel({ open, onOpenChange, data, loading, partial, onOpenMedia, onShowInChat }: MediaPanelProps) {
  const [tab, setTab] = useState<Tab>("media")
  const media = useMemo(() => data.media.map((m, i) => ({ m, i })).reverse(), [data.media])
  const files = useMemo(() => [...data.files].reverse(), [data.files])
  const links = useMemo(() => [...data.links].reverse(), [data.links])

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "media", label: "Media", count: data.media.length },
    { id: "files", label: "Files", count: data.files.length },
    { id: "links", label: "Links", count: data.links.length },
  ]

  const showInChat = (messageId: string) => {
    onOpenChange(false)
    onShowInChat(messageId)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b border-border px-4 py-3">
          <SheetTitle>Media, files and links</SheetTitle>
          <SheetDescription className="sr-only">Everything shared in this chat, newest first.</SheetDescription>
        </SheetHeader>

        <div role="tablist" aria-label="What to show" className="flex border-b border-border px-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex-1 border-b-2 px-2 py-2.5 text-sm font-medium transition-colors",
                tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label} <span className="text-xs text-muted-foreground">({t.count})</span>
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3" role="tabpanel">
          {loading ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Loading…</p>
          ) : tab === "media" ? (
            media.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">No photos or videos in this chat yet.</p>
            ) : (
              <div className="grid grid-cols-3 gap-1">
                {media.map(({ m, i }) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => onOpenMedia(i)}
                    className="relative aspect-square overflow-hidden rounded-md bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    aria-label={`Open ${m.kind === "video" ? "video" : "photo"}${m.senderName ? ` from ${m.senderName}` : ""}, ${m.at ? format(new Date(m.at), "d MMM yyyy") : ""}`}
                  >
                    {m.kind === "video" && !m.thumb ? (
                      <video src={`${m.src}#t=0.1`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.thumb || m.src} alt="" loading="lazy" className="h-full w-full object-cover" />
                    )}
                    {m.kind === "video" && (
                      <span className="absolute inset-0 flex items-center justify-center">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white">
                          <Play className="h-4 w-4 translate-x-px" />
                        </span>
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )
          ) : tab === "files" ? (
            files.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">No files in this chat yet.</p>
            ) : (
              <ul className="space-y-3">
                {files.map((f) => (
                  <li key={f.key} className="space-y-1">
                    {f.kind === "audio" ? (
                      <VoiceNote src={f.openUrl} downloadUrl={f.downloadUrl} label={f.name} className="max-w-none" />
                    ) : (
                      <FileCard name={f.name} size={f.size} mime={f.mime} openUrl={f.openUrl} downloadUrl={f.downloadUrl} className="max-w-none" />
                    )}
                    <div className="flex items-center justify-between gap-2 px-1">
                      <Meta senderName={f.senderName} at={f.at} />
                      <button type="button" onClick={() => showInChat(f.messageId)} className="shrink-0 text-[11px] font-medium text-primary hover:underline">
                        Show in chat
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : links.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No links in this chat yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {links.map((l) => (
                <li key={l.key} className="flex items-start gap-3 py-2.5">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <Link2 className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <a href={l.url} target="_blank" rel="noopener noreferrer" className="block truncate text-sm font-medium text-primary hover:underline">
                      {linkHost(l.url)}
                    </a>
                    <p className="truncate text-xs text-muted-foreground">{l.url}</p>
                    <Meta senderName={l.senderName} at={l.at} />
                  </div>
                  <button
                    type="button"
                    onClick={() => showInChat(l.messageId)}
                    className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label="Show in chat"
                    title="Show in chat"
                  >
                    <MessageSquareText className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {partial && !loading && (
            <p className="mt-4 text-center text-[11px] text-muted-foreground">Showing the latest 500 messages with files or links.</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
