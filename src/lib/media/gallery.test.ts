import { describe, it, expect } from "vitest"
import {
  mediaKind,
  fileBadge,
  formatBytes,
  formatDuration,
  clampZoom,
  stepIndex,
  albumTiles,
  saveAsName,
  attachmentHeader,
  thumbSize,
  tileAspect,
  MAX_ZOOM,
} from "./gallery"
import { withDownload } from "./download-url"
import { linksIn, linkHost } from "./panel"

describe("media helpers", () => {
  it("tells photos, videos, audio and files apart", () => {
    expect(mediaKind("image/png", "x")).toBe("image")
    expect(mediaKind("", "Scan.JPG")).toBe("image")
    expect(mediaKind("video/mp4", "")).toBe("video")
    expect(mediaKind("", "clip.mov")).toBe("video")
    expect(mediaKind("audio/ogg", "")).toBe("audio")
    expect(mediaKind("", "voice_note_123.webm")).toBe("audio")
    expect(mediaKind("application/pdf", "a.pdf")).toBe("file")
    expect(mediaKind(undefined, undefined)).toBe("file")
  })

  it("labels file cards like WhatsApp", () => {
    expect(fileBadge("GST.pdf").label).toBe("PDF")
    expect(fileBadge("list.xlsx").label).toBe("XLS")
    expect(fileBadge("list.csv").label).toBe("CSV")
    expect(fileBadge("letter.docx").label).toBe("DOC")
    expect(fileBadge("x", "application/pdf").label).toBe("PDF")
    expect(fileBadge("noext").label).toBe("FILE")
  })

  it("formats sizes and times", () => {
    expect(formatBytes(500)).toBe("500 B")
    expect(formatBytes(1536)).toBe("1.5 KB")
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB")
    expect(formatBytes(undefined)).toBe("")
    expect(formatDuration(75)).toBe("1:15")
    expect(formatDuration(Infinity)).toBe("0:00")
  })

  it("keeps zoom and paging in range", () => {
    expect(clampZoom(0.2)).toBe(1)
    expect(clampZoom(99)).toBe(MAX_ZOOM)
    expect(clampZoom(NaN)).toBe(1)
    expect(stepIndex(0, -1, 5)).toBe(0)
    expect(stepIndex(4, 1, 5)).toBe(4)
    expect(stepIndex(2, 1, 5)).toBe(3)
    expect(stepIndex(0, 1, 0)).toBe(0)
  })

  it("makes 2x2 albums with +N", () => {
    expect(albumTiles(1)).toEqual({ shown: 1, more: 0 })
    expect(albumTiles(4)).toEqual({ shown: 4, more: 0 })
    expect(albumTiles(7)).toEqual({ shown: 4, more: 3 })
  })

  it("makes safe save-as names with extensions", () => {
    expect(saveAsName("WhatsApp photo 2026-12-29 1250", "image/jpeg")).toBe("WhatsApp photo 2026-12-29 1250.jpg")
    expect(saveAsName("report.pdf", "application/pdf")).toBe("report.pdf")
    expect(saveAsName('a/b\\c:"d"?', null)).toBe("a b c d")
    expect(saveAsName("", null)).toBe("file")
    expect(saveAsName("..hidden", null)).toBe("hidden")
  })

  it("builds a Content-Disposition that saves, also for non-English names", () => {
    expect(attachmentHeader("GST list.pdf")).toBe(`attachment; filename="GST list.pdf"; filename*=UTF-8''GST%20list.pdf`)
    const h = attachmentHeader("बिल.pdf")
    expect(h).toContain(`filename="___.pdf"`)
    expect(h).toContain("filename*=UTF-8''%E0%A4")
  })

  it("adds the download parameter", () => {
    expect(withDownload("/api/whatsapp/media/1", "a b")).toBe("/api/whatsapp/media/1?download=a%20b")
    expect(withDownload("/x?y=1", "")).toBe("/x?y=1&download=")
  })

  it("sizes preview copies and tiles", () => {
    expect(thumbSize(4000, 3000)).toEqual({ width: 480, height: 360 })
    expect(thumbSize(200, 100)).toEqual({ width: 200, height: 100 })
    expect(thumbSize(0, 10)).toEqual({ width: 0, height: 0 })
    expect(tileAspect(1000, 100)).toBeCloseTo(16 / 9)
    expect(tileAspect(100, 1000)).toBe(3 / 4)
    expect(tileAspect(undefined, 5)).toBe(4 / 3)
  })

  it("finds links", () => {
    expect(linksIn("see https://a.com/x, and https://a.com/x and http://b.in")).toEqual(["https://a.com/x", "http://b.in"])
    expect(linksIn(null)).toEqual([])
    expect(linkHost("https://www.gst.gov.in/login")).toBe("gst.gov.in")
    expect(linkHost("nope")).toBe("nope")
  })
})
