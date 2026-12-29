import { describe, it, expect } from "vitest"
import type { Message } from "@/types"
import { inboxMediaLinks, inboxGallery, inboxPanel } from "./media"

const msg = (id: string, extra: Partial<Message>): Message => ({
  id,
  conversation_id: "c1",
  sender_type: "customer",
  content_type: "text",
  status: "delivered",
  created_at: "2026-12-29T12:50:00",
  ...extra,
})

const label = (m: Message) => (m.sender_type === "customer" ? "Client" : "Team")

describe("inbox media links", () => {
  it("WhatsApp media saves through the media route", () => {
    const l = inboxMediaLinks(msg("m1", { content_type: "image", media_url: "/api/whatsapp/media/123" }))
    expect(l?.view).toBe("/api/whatsapp/media/123")
    expect(l?.name).toBe("WhatsApp photo 2026-12-29 1250")
    expect(l?.download).toBe("/api/whatsapp/media/123?download=WhatsApp%20photo%202026-12-29%201250")
  })

  it("documents keep their file name", () => {
    const l = inboxMediaLinks(msg("m1", { content_type: "document", content_text: "GST return.pdf", media_url: "/api/whatsapp/media/9" }))
    expect(l?.name).toBe("GST return.pdf")
    expect(l?.download).toContain("download=GST%20return.pdf")
  })

  it("external links are left alone; no media is null", () => {
    expect(inboxMediaLinks(msg("m1", { content_type: "image", media_url: "https://cdn.example.com/a.jpg" }))?.download).toBe("https://cdn.example.com/a.jpg")
    expect(inboxMediaLinks(msg("m1", { content_type: "image" }))).toBeNull()
  })
})

describe("inbox gallery and panel", () => {
  const messages = [
    msg("a", { content_type: "image", media_url: "/api/whatsapp/media/1", content_text: "invoice" }),
    msg("b", { content_type: "video", media_url: "/api/whatsapp/media/2", sender_type: "agent" }),
    msg("c", { content_type: "image", media_url: "/api/whatsapp/media/3", hidden_at: "2026-12-29" }),
    msg("d", { content_type: "document", media_url: "/api/whatsapp/media/4", content_text: "PAN.pdf" }),
    msg("e", { content_type: "audio", media_url: "/api/whatsapp/media/5" }),
    msg("f", { content_type: "text", content_text: "pay at https://pay.example.com/x" }),
  ]

  it("viewer gets photos and videos, skipping hidden ones", () => {
    const g = inboxGallery(messages, label)
    expect(g.map((x) => [x.key, x.kind, x.senderName])).toEqual([
      ["a", "image", "Client"],
      ["b", "video", "Team"],
    ])
    expect(g[0].caption).toBe("invoice")
  })

  it("panel gets files, audio and links", () => {
    const p = inboxPanel(messages, label)
    expect(p.files.map((f) => [f.name, f.kind])).toEqual([
      ["PAN.pdf", "file"],
      ["WhatsApp audio 2026-12-29 1250", "audio"],
    ])
    expect(p.links.map((l) => l.url)).toEqual(["https://pay.example.com/x"])
  })
})
