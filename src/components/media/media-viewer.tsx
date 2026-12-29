"use client"

// WhatsApp-style full-screen viewer for photos and videos, shared by Team
// Chat and Inbox: who sent it and when, Download that really saves, open in
// a new tab, reply, jump to the message, ← / → through every photo and video
// in the chat, zoom (scroll, double-click, pinch, + / −) and drag to pan,
// swipe on phones, Esc to close.

import React, { useCallback, useEffect, useRef, useState } from "react"
import { format } from "date-fns"
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  ImageOff,
  Reply,
  MessageSquareText,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { clampZoom, stepIndex, MAX_ZOOM, type GalleryItem } from "@/lib/media/gallery"
import { startDownload } from "@/lib/media/download"

interface MediaViewerProps {
  items: GalleryItem[]
  /** Index of the open item, or null when closed. */
  index: number | null
  onIndexChange: (index: number | null) => void
  onReply?: (item: GalleryItem) => void
  onShowInChat?: (item: GalleryItem) => void
}

type Pt = { x: number; y: number }

export function MediaViewer({ items, index, onIndexChange, onReply, onShowInChat }: MediaViewerProps) {
  const open = index !== null && items.length > 0
  const i = open ? Math.min(index!, items.length - 1) : 0
  const item = open ? items[i] : null

  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState<Pt>({ x: 0, y: 0 })
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const stripRef = useRef<HTMLDivElement>(null)

  // Fresh view for each photo.
  const itemKey = item?.key
  const [shownKey, setShownKey] = useState(itemKey)
  if (shownKey !== itemKey) {
    setShownKey(itemKey)
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setStatus("loading")
  }

  useEffect(() => {
    if (!open) return
    const el = stripRef.current?.querySelector<HTMLElement>(`[data-idx="${i}"]`)
    el?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" })
  }, [open, i])

  const go = useCallback(
    (step: number) => {
      if (!open) return
      onIndexChange(stepIndex(i, step, items.length))
    },
    [open, i, items.length, onIndexChange],
  )

  const zoomBy = useCallback((factor: number) => {
    setZoom((z) => {
      const next = clampZoom(z * factor)
      if (next === 1) setPan({ x: 0, y: 0 })
      return next
    })
  }, [])

  const download = useCallback(() => {
    if (item) startDownload(item.downloadUrl)
  }, [item])

  // Keyboard (Esc is handled by the dialog).
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === "ArrowLeft") go(-1)
      else if (e.key === "ArrowRight") go(1)
      else if (e.key === "+" || e.key === "=") zoomBy(1.5)
      else if (e.key === "-") zoomBy(1 / 1.5)
      else if (e.key === "0") {
        setZoom(1)
        setPan({ x: 0, y: 0 })
      } else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, go, zoomBy])

  // Pointers: drag to pan when zoomed, swipe to move when not, pinch to zoom.
  const pointers = useRef(new Map<number, Pt>())
  const gesture = useRef<{ start: Pt; pan: Pt; pinch?: { dist: number; zoom: number }; moved: boolean } | null>(null)

  const onPointerDown = (e: React.PointerEvent) => {
    if (item?.kind !== "image") return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = Array.from(pointers.current.values())
    if (pts.length === 2) {
      gesture.current = {
        start: pts[0],
        pan,
        pinch: { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), zoom },
        moved: true,
      }
    } else {
      gesture.current = { start: { x: e.clientX, y: e.clientY }, pan, moved: false }
    }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    const pts = Array.from(pointers.current.values())
    if (g.pinch && pts.length === 2) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      setZoom(clampZoom((g.pinch.zoom * dist) / Math.max(g.pinch.dist, 1)))
      return
    }
    const dx = e.clientX - g.start.x
    const dy = e.clientY - g.start.y
    if (Math.abs(dx) + Math.abs(dy) > 4) g.moved = true
    if (zoom > 1) setPan({ x: g.pan.x + dx, y: g.pan.y + dy })
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current
    pointers.current.delete(e.pointerId)
    if (pointers.current.size > 0) return
    gesture.current = null
    if (!g || g.pinch) {
      if (zoom <= 1) setPan({ x: 0, y: 0 })
      return
    }
    const dx = e.clientX - g.start.x
    const dy = e.clientY - g.start.y
    // Swipe left / right to the next / previous photo when not zoomed.
    if (zoom === 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1)
  }

  const onWheel = (e: React.WheelEvent) => {
    if (item?.kind !== "image") return
    zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2)
  }

  const onDoubleClick = () => {
    if (item?.kind !== "image") return
    if (zoom > 1) {
      setZoom(1)
      setPan({ x: 0, y: 0 })
    } else setZoom(2.5)
  }

  const iconBtn =
    "inline-flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-30"

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onIndexChange(null)}>
      <DialogContent
        showCloseButton={false}
        className="top-0 left-0 flex h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-black/95 p-0 text-white ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{item ? `${item.kind === "video" ? "Video" : "Photo"}: ${item.name}` : "Media"}</DialogTitle>
        <DialogDescription className="sr-only">
          Use left and right arrow keys to move between photos, plus and minus to zoom, Escape to close.
        </DialogDescription>
        {item && (
          <>
            {/* Top bar */}
            <div className="flex shrink-0 items-center gap-2 px-2 py-2 sm:px-4">
              <button type="button" onClick={() => onIndexChange(null)} className={iconBtn} aria-label="Close" title="Close (Esc)">
                <X className="h-5 w-5" />
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{item.senderName || item.name}</p>
                <p className="truncate text-xs text-white/60">
                  {item.at ? format(new Date(item.at), "d MMM yyyy, h:mm a") : item.name}
                  {items.length > 1 ? ` · ${i + 1} of ${items.length}` : ""}
                </p>
              </div>
              {item.kind === "image" && (
                <div className="hidden items-center sm:flex">
                  <button type="button" onClick={() => zoomBy(1 / 1.5)} disabled={zoom <= 1} className={iconBtn} aria-label="Zoom out" title="Zoom out (−)">
                    <ZoomOut className="h-5 w-5" />
                  </button>
                  <button type="button" onClick={() => zoomBy(1.5)} disabled={zoom >= MAX_ZOOM} className={iconBtn} aria-label="Zoom in" title="Zoom in (+)">
                    <ZoomIn className="h-5 w-5" />
                  </button>
                </div>
              )}
              {onReply && (
                <button type="button" onClick={() => { onReply(item); onIndexChange(null) }} className={iconBtn} aria-label="Reply" title="Reply">
                  <Reply className="h-5 w-5" />
                </button>
              )}
              {onShowInChat && (
                <button type="button" onClick={() => { onIndexChange(null); onShowInChat(item) }} className={iconBtn} aria-label="Show in chat" title="Show in chat">
                  <MessageSquareText className="h-5 w-5" />
                </button>
              )}
              <a
                href={item.openUrl || item.src}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(iconBtn, "hidden sm:inline-flex")}
                aria-label="Open in a new tab"
                title="Open in a new tab"
              >
                <ExternalLink className="h-5 w-5" />
              </a>
              <button type="button" onClick={download} className={iconBtn} aria-label="Download" title="Download">
                <Download className="h-5 w-5" />
              </button>
            </div>

            {/* Stage */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
              {i > 0 && (
                <button
                  type="button"
                  onClick={() => go(-1)}
                  className="absolute left-2 top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:inline-flex"
                  aria-label="Previous"
                  title="Previous (←)"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
              )}
              {i < items.length - 1 && (
                <button
                  type="button"
                  onClick={() => go(1)}
                  className="absolute right-2 top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:inline-flex"
                  aria-label="Next"
                  title="Next (→)"
                >
                  <ChevronRight className="h-6 w-6" />
                </button>
              )}

              {status === "loading" && item.kind === "image" && (
                <div className="absolute inset-0 flex items-center justify-center">
                  {item.thumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.thumb} alt="" className="max-h-full max-w-full scale-95 object-contain opacity-60 blur-sm" />
                  )}
                  <div className="absolute h-9 w-9 animate-spin rounded-full border-2 border-white/80 border-t-transparent" />
                </div>
              )}

              {status === "error" ? (
                <div className="flex flex-col items-center gap-3 text-center text-white/70">
                  <ImageOff className="h-12 w-12" />
                  <p className="text-sm">This {item.kind === "video" ? "video" : "photo"} couldn&apos;t be shown here.</p>
                  <button type="button" onClick={download} className="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-medium text-white hover:bg-white/25">
                    <Download className="h-4 w-4" /> Download it
                  </button>
                </div>
              ) : item.kind === "video" ? (
                <video
                  key={item.key}
                  src={item.src}
                  controls
                  autoPlay
                  playsInline
                  onLoadedData={() => setStatus("ready")}
                  onError={() => setStatus("error")}
                  className="max-h-full max-w-full"
                />
              ) : (
                <div
                  className={cn("flex h-full w-full touch-none select-none items-center justify-center", zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in")}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onWheel={onWheel}
                  onDoubleClick={onDoubleClick}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    key={item.key}
                    src={item.src}
                    alt={item.caption || item.name}
                    draggable={false}
                    onLoad={() => setStatus("ready")}
                    onError={() => setStatus("error")}
                    style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                    className={cn(
                      "max-h-full max-w-full object-contain transition-opacity duration-150 will-change-transform",
                      status === "ready" ? "opacity-100" : "opacity-0",
                    )}
                  />
                </div>
              )}
            </div>

            {/* Caption + strip */}
            {(item.caption || items.length > 1) && (
              <div className="shrink-0 space-y-2 px-3 pb-3 pt-2">
                {item.caption && <p className="mx-auto max-w-3xl whitespace-pre-wrap break-words text-center text-sm text-white/90">{item.caption}</p>}
                {items.length > 1 && (
                  <div ref={stripRef} className="mx-auto flex max-w-full gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]" role="listbox" aria-label="All photos and videos in this chat">
                    {items.map((it, k) => (
                      <button
                        key={it.key}
                        type="button"
                        data-idx={k}
                        role="option"
                        aria-selected={k === i}
                        aria-label={`${it.kind === "video" ? "Video" : "Photo"} ${k + 1}${it.senderName ? ` from ${it.senderName}` : ""}`}
                        onClick={() => onIndexChange(k)}
                        className={cn(
                          "relative h-14 w-14 shrink-0 overflow-hidden rounded-md bg-white/10 ring-offset-black transition-opacity",
                          k === i ? "ring-2 ring-white ring-offset-1" : "opacity-60 hover:opacity-100",
                        )}
                      >
                        {it.kind === "video" && !it.thumb ? (
                          <span className="block h-full w-full bg-white/15" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={it.thumb || it.src} alt="" loading="lazy" className="h-full w-full object-cover" />
                        )}
                        {it.kind === "video" && <span className="absolute inset-0 flex items-center justify-center text-sm text-white drop-shadow">▶</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
