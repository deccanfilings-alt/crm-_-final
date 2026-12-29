// Inbox (WhatsApp / Instagram / Facebook) media → links and gallery items.

import type { Message } from "@/types"
import { toChatMediaDisplayUrl, CHAT_MEDIA_PROXY_PREFIX } from "@/lib/storage/chat-media"
import type { GalleryItem } from "@/lib/media/gallery"
import { withDownload } from "@/lib/media/download-url"
import { linksIn, type ChatMedia, type PanelFile, type PanelLink } from "@/lib/media/panel"

export interface InboxMediaLinks {
  view: string
  /** Saves the file when the link is one of ours; external links just open. */
  download: string
  /** Name to save as. */
  name: string
}

function stamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`
}

const LABEL: Partial<Record<Message["content_type"], string>> = {
  image: "WhatsApp photo",
  video: "WhatsApp video",
  audio: "WhatsApp audio",
  document: "Document",
}

export function inboxMediaLinks(message: Message): InboxMediaLinks | null {
  const view = toChatMediaDisplayUrl(message.media_url)
  if (!view) return null
  const fileName =
    message.content_type === "document" && message.content_text?.trim()
      ? message.content_text.trim()
      : `${LABEL[message.content_type] ?? "File"} ${stamp(message.created_at)}`.trim()
  let download = view
  if (view.startsWith("/api/whatsapp/media/")) {
    // The server adds the right extension from the file's type.
    download = withDownload(view, fileName)
  } else if (view.startsWith(CHAT_MEDIA_PROXY_PREFIX)) {
    // Stored files already have an extension in their path: keep it unless the name has one.
    download = withDownload(view, /\.[a-z0-9]{2,5}$/i.test(fileName) ? fileName : "")
  }
  return { view, download, name: fileName }
}

/** Every photo and video in the thread, oldest first. */
export function inboxGallery(messages: Message[], senderLabel: (m: Message) => string): GalleryItem[] {
  const items: GalleryItem[] = []
  for (const m of messages) {
    if (m.content_type !== "image" && m.content_type !== "video") continue
    if (m.revoked_at || m.hidden_at) continue
    const l = inboxMediaLinks(m)
    if (!l) continue
    items.push({
      key: m.id,
      messageId: m.id,
      kind: m.content_type,
      src: l.view,
      name: l.name,
      senderName: senderLabel(m),
      at: m.created_at,
      caption: m.content_text || undefined,
      downloadUrl: l.download,
      openUrl: l.view,
    })
  }
  return items
}

/** Everything for the "Media, files & links" panel of a conversation. */
export function inboxPanel(messages: Message[], senderLabel: (m: Message) => string): ChatMedia {
  const files: PanelFile[] = []
  const links: PanelLink[] = []
  for (const m of messages) {
    if (m.revoked_at || m.hidden_at) continue
    if (m.content_type === "document" || m.content_type === "audio") {
      const l = inboxMediaLinks(m)
      if (l)
        files.push({
          key: m.id,
          messageId: m.id,
          name: l.name,
          kind: m.content_type === "audio" ? "audio" : "file",
          openUrl: l.view,
          downloadUrl: l.download,
          senderName: senderLabel(m),
          at: m.created_at,
        })
    } else if (m.content_type === "text" || m.content_type === "image" || m.content_type === "video") {
      linksIn(m.content_text).forEach((url, k) =>
        links.push({ key: `${m.id}:l${k}`, messageId: m.id, url, senderName: senderLabel(m), at: m.created_at }),
      )
    }
  }
  return { media: inboxGallery(messages, senderLabel), files, links }
}
