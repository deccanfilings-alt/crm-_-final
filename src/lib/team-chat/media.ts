// Team Chat attachments → links and gallery items for the viewer.

import type { TeamChatAttachment, TeamMessage } from "@/types"
import { mediaKind, saveAsName, type GalleryItem, type MediaKind } from "@/lib/media/gallery"
import { teamChatFileUrl } from "./files"
import { linksIn, type ChatMedia, type PanelFile, type PanelLink } from "@/lib/media/panel"

export interface AttachmentLinks {
  kind: MediaKind
  /** Shows / plays the file. */
  view: string
  /** Small copy for photos, else view. */
  thumb: string
  /** Saves the file. */
  download: string
}

export function attachmentLinks(att: TeamChatAttachment): AttachmentLinks {
  const mime = att.mime_type || att.type
  const kind = mediaKind(mime, att.name || att.path || att.url)
  const name = saveAsName(att.name, mime)
  if (att.path) {
    const view = teamChatFileUrl(att.path)
    return {
      kind,
      view,
      thumb: att.thumb_path ? teamChatFileUrl(att.thumb_path) : view,
      download: teamChatFileUrl(att.path, name),
    }
  }
  // Old messages kept a direct link.
  const url = att.url || ""
  return { kind, view: url, thumb: url, download: url }
}

export const attachmentKey = (messageId: string, index: number) => `${messageId}:${index}`

/** Every photo and video in these messages, oldest first, for ← / → in the viewer. */
export function teamChatGallery(messages: TeamMessage[], memberNames: Record<string, string> = {}): GalleryItem[] {
  const items: GalleryItem[] = []
  for (const m of messages) {
    if (m.local_status) continue
    const caption = m.content && m.content !== "[Attachment]" ? m.content : undefined
    ;(m.attachments || []).forEach((att, idx) => {
      const l = attachmentLinks(att)
      if ((l.kind !== "image" && l.kind !== "video") || !l.view) return
      items.push({
        key: attachmentKey(m.id, idx),
        messageId: m.id,
        kind: l.kind,
        src: l.view,
        thumb: att.thumb_path ? l.thumb : undefined,
        name: att.name || "file",
        senderName: m.sender?.full_name || memberNames[m.sender_id] || undefined,
        at: m.created_at,
        caption,
        downloadUrl: l.download,
        openUrl: l.view,
      })
    })
  }
  return items
}

/** Everything for the "Media, files & links" panel of a chat. */
export function teamChatPanel(messages: TeamMessage[], memberNames: Record<string, string> = {}): ChatMedia {
  const files: PanelFile[] = []
  const links: PanelLink[] = []
  for (const m of messages) {
    if (m.local_status) continue
    const senderName = m.sender?.full_name || memberNames[m.sender_id] || undefined
    ;(m.attachments || []).forEach((att, idx) => {
      const l = attachmentLinks(att)
      if ((l.kind !== "audio" && l.kind !== "file") || !l.view) return
      files.push({
        key: attachmentKey(m.id, idx),
        messageId: m.id,
        name: att.name || "file",
        size: att.size,
        mime: att.mime_type || att.type,
        kind: l.kind,
        openUrl: l.view,
        downloadUrl: l.download,
        senderName,
        at: m.created_at,
      })
    })
    linksIn(m.content).forEach((url, k) => links.push({ key: `${m.id}:l${k}`, messageId: m.id, url, senderName, at: m.created_at }))
  }
  return { media: teamChatGallery(messages, memberNames), files, links }
}
