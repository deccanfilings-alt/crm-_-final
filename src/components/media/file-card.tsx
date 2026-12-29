"use client"

// Document card like WhatsApp's: coloured type tile (PDF, XLS, DOC…), name,
// size and type, Download that saves, and Open (new tab) for files a browser
// can show.

import React from "react"
import { Download, ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import { fileBadge, formatBytes } from "@/lib/media/gallery"
import { startDownload } from "@/lib/media/download"

interface FileCardProps {
  name: string
  size?: number | null
  mime?: string | null
  /** Opens the file (new tab). */
  openUrl: string
  /** Saves the file. */
  downloadUrl: string
  onPrimary?: boolean
  className?: string
}

const VIEWABLE = /\.(pdf|txt|csv|png|jpe?g|gif|webp)$/i

export function FileCard({ name, size, mime, openUrl, downloadUrl, onPrimary = false, className }: FileCardProps) {
  const badge = fileBadge(name, mime)
  const sizeText = formatBytes(size)
  const canOpen = VIEWABLE.test(name) || (mime || "").startsWith("application/pdf") || (mime || "").startsWith("text/")
  const muted = onPrimary ? "text-primary-foreground/75" : "text-muted-foreground"

  return (
    <div
      className={cn(
        "flex w-full min-w-[220px] max-w-xs items-center gap-2.5 rounded-xl px-2.5 py-2",
        onPrimary ? "bg-primary-foreground/10" : "border border-border bg-card",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => (canOpen ? window.open(openUrl, "_blank", "noopener") : startDownload(downloadUrl))}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        title={canOpen ? `Open ${name}` : `Download ${name}`}
      >
        <span className={cn("flex h-10 w-9 shrink-0 items-center justify-center rounded-md text-[10px] font-bold", onPrimary ? "bg-primary-foreground/20 text-primary-foreground" : badge.tone)}>
          {badge.label}
        </span>
        <span className="min-w-0">
          <span className={cn("block truncate text-sm font-medium", onPrimary ? "text-primary-foreground" : "text-foreground")}>{name}</span>
          <span className={cn("block text-[11px]", muted)}>
            {[badge.label === "FILE" ? null : badge.label, sizeText].filter(Boolean).join(" · ") || "File"}
          </span>
        </span>
      </button>
      {canOpen && (
        <a
          href={openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={cn("hidden shrink-0 rounded-full p-1.5 transition-colors sm:inline-flex", onPrimary ? "text-primary-foreground/80 hover:bg-primary-foreground/15" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
          aria-label={`Open ${name} in a new tab`}
          title="Open"
        >
          <ExternalLink className="h-4 w-4" />
        </a>
      )}
      <button
        type="button"
        onClick={() => startDownload(downloadUrl)}
        className={cn("shrink-0 rounded-full p-1.5 transition-colors", onPrimary ? "text-primary-foreground/80 hover:bg-primary-foreground/15" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
        aria-label={`Download ${name}`}
        title="Download"
      >
        <Download className="h-4 w-4" />
      </button>
    </div>
  )
}
