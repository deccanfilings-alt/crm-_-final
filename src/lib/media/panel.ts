// "Media, files and links" list for one chat (like WhatsApp's contact info
// page). Shared shapes; Team Chat and Inbox fill them from their messages.

import { splitLinks } from "@/lib/team-chat/linkify"
import type { GalleryItem } from "./gallery"

export interface PanelFile {
  key: string
  messageId: string
  name: string
  size?: number | null
  mime?: string | null
  kind: "audio" | "file"
  openUrl: string
  downloadUrl: string
  senderName?: string
  at: string
}

export interface PanelLink {
  key: string
  messageId: string
  url: string
  senderName?: string
  at: string
}

export interface ChatMedia {
  /** Oldest first (the viewer's order). */
  media: GalleryItem[]
  files: PanelFile[]
  links: PanelLink[]
}

/** Web links in a message, without duplicates. */
export function linksIn(text: string | null | undefined): string[] {
  const out: string[] = []
  for (const t of splitLinks(text || "")) if (t.type === "url" && !out.includes(t.value)) out.push(t.value)
  return out
}

/** "example.com" from a link (for the list), or the link itself. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}
