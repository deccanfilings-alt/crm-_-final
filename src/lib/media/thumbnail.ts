"use client"

import { thumbSize } from "./gallery"

/**
 * A small JPEG copy of a photo for chat bubbles (so phones don't load the
 * full photo just to show a preview), plus the photo's own size.
 * Returns null for files the browser can't draw (HEIC on Windows, etc.).
 */
export async function makeThumbnail(
  file: File,
  max = 480,
): Promise<{ blob: Blob; width: number; height: number } | null> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.type === "image/svg+xml") return null
  try {
    const bitmap = await createImageBitmap(file)
    const { width, height } = bitmap
    const t = thumbSize(width, height, max)
    if (!t.width) return null
    const canvas = document.createElement("canvas")
    canvas.width = t.width
    canvas.height = t.height
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0, t.width, t.height)
    bitmap.close?.()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72))
    return blob ? { blob, width, height } : null
  } catch {
    return null
  }
}
