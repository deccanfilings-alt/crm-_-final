// Shared, pure helpers for showing photos, videos, voice notes and files
// in Team Chat and Inbox (the WhatsApp-style viewer, photo grids, file
// cards). Safe to import on the client and the server.

export type MediaKind = "image" | "video" | "audio" | "file";

/** One photo or video the full-screen viewer can show. */
export interface GalleryItem {
  /** Unique in the gallery (message id + file index). */
  key: string;
  messageId: string;
  kind: "image" | "video";
  /** What <img>/<video> loads (may be a same-origin route). */
  src: string;
  /** A smaller copy for the strip / grid, if there is one. */
  thumb?: string;
  name: string;
  senderName?: string;
  at?: string;
  caption?: string;
  /** Link that saves the file (answers with Content-Disposition: attachment). */
  downloadUrl: string;
  /** Link that opens it in a new tab (defaults to src). */
  openUrl?: string;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif|svg)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|3gp|mkv)$/i;
const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|m4a|aac|amr|weba)$/i;

/** What kind of media a file is, from its MIME type or name. */
export function mediaKind(mime: string | null | undefined, name: string | null | undefined): MediaKind {
  const m = (mime || "").toLowerCase()
  const n = (name || "").toLowerCase().split("?")[0]
  // The file's type wins over its name (voice notes are recorded as .webm).
  if (m.startsWith("image/")) return "image"
  if (m.startsWith("audio/") || n.includes("voice_note")) return "audio"
  if (m.startsWith("video/")) return "video"
  if (IMAGE_EXT.test(n)) return "image"
  if (AUDIO_EXT.test(n)) return "audio"
  if (VIDEO_EXT.test(n)) return "video"
  return "file"
}

export interface FileBadge {
  /** Short label on the icon: PDF, XLS, DOC… */
  label: string
  /** Tailwind classes for the icon tile. */
  tone: string
}

/** The coloured label for a file card (like WhatsApp's document icons). */
export function fileBadge(name: string | null | undefined, mime?: string | null): FileBadge {
  const n = (name || "").toLowerCase()
  const ext = n.includes(".") ? n.slice(n.lastIndexOf(".") + 1) : ""
  const m = (mime || "").toLowerCase()
  if (ext === "pdf" || m === "application/pdf") return { label: "PDF", tone: "bg-red-500/15 text-red-600 dark:text-red-400" }
  if (["xls", "xlsx", "csv", "ods"].includes(ext) || m.includes("spreadsheet") || m.includes("excel") || m === "text/csv")
    return { label: ext === "csv" ? "CSV" : "XLS", tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" }
  if (["doc", "docx", "odt", "rtf"].includes(ext) || m.includes("word")) return { label: "DOC", tone: "bg-blue-500/15 text-blue-600 dark:text-blue-400" }
  if (["ppt", "pptx", "odp"].includes(ext) || m.includes("presentation")) return { label: "PPT", tone: "bg-orange-500/15 text-orange-600 dark:text-orange-400" }
  if (["zip", "rar", "7z", "gz", "tar"].includes(ext) || m.includes("zip")) return { label: "ZIP", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" }
  if (["txt", "log", "md"].includes(ext) || m.startsWith("text/")) return { label: "TXT", tone: "bg-slate-500/15 text-slate-600 dark:text-slate-300" }
  if (ext && ext.length <= 4) return { label: ext.toUpperCase(), tone: "bg-primary/10 text-primary" }
  return { label: "FILE", tone: "bg-primary/10 text-primary" }
}

/** 1536 → "1.5 KB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes < 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 75 → "1:15". */
export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return "0:00"
  const s = Math.floor(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 5

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return MIN_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
}

/** Index after moving by `step`, stopping at the ends (like WhatsApp). */
export function stepIndex(index: number, step: number, count: number): number {
  if (count <= 0) return 0
  return Math.min(count - 1, Math.max(0, index + step))
}

/**
 * Photo grid for a message with several photos: at most 4 tiles, the last
 * one showing "+N" for the rest (WhatsApp albums).
 */
export function albumTiles(count: number): { shown: number; more: number } {
  if (count <= 4) return { shown: Math.max(0, count), more: 0 }
  return { shown: 4, more: count - 4 }
}

const MIME_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/3gpp": ".3gp",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/ogg": ".ogg",
  "audio/opus": ".ogg",
  "audio/aac": ".aac",
  "audio/mp4": ".m4a",
  "audio/amr": ".amr",
  "audio/wav": ".wav",
  "audio/webm": ".weba",
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/msword": ".doc",
  "text/csv": ".csv",
  "text/plain": ".txt",
}

/** A safe file name to save as, with an extension when the type tells us one. */
export function saveAsName(name: string | null | undefined, mime?: string | null): string {
  let n = (name || "").replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").trim()
  n = n.replace(/^\.+/, "").slice(0, 150).trim()
  if (!n) n = "file"
  const base = (mime || "").toLowerCase().split(";")[0].trim()
  const ext = MIME_EXT[base]
  if (ext && !/\.[a-z0-9]{2,5}$/i.test(n)) n += ext
  return n
}

/** Content-Disposition header that makes the browser save (not show) the file. */
export function attachmentHeader(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** Size of a small preview copy: longest side at most `max`, never enlarged. */
export function thumbSize(width: number, height: number, max = 480): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 }
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** CSS aspect-ratio for a photo tile, kept between tall and wide limits (so the grey placeholder has the right shape). */
export function tileAspect(width?: number | null, height?: number | null): number {
  if (!width || !height || width <= 0 || height <= 0) return 4 / 3
  return Math.min(16 / 9, Math.max(3 / 4, width / height))
}
