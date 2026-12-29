import { describe, it, expect } from "vitest"
import type { TeamMessage } from "@/types"
import { parseTeamChatPath, teamChatFileUrl } from "./files"
import { attachmentLinks, teamChatGallery, teamChatPanel } from "./media"

const ACC = "11111111-2222-3333-4444-555555555555"
const ROOM = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
const path = (f: string) => `account-${ACC}/room-${ROOM}/${f}`

const msg = (id: string, extra: Partial<TeamMessage>): TeamMessage => ({
  id,
  room_id: ROOM,
  account_id: ACC,
  sender_id: "u1",
  content: "[Attachment]",
  created_at: "2026-12-29T10:00:00Z",
  updated_at: "2026-12-29T10:00:00Z",
  ...extra,
})

describe("team chat file paths", () => {
  it("accepts only real chat file paths", () => {
    expect(parseTeamChatPath(path("1-a.pdf"))).toEqual({ path: path("1-a.pdf"), accountId: ACC, roomId: ROOM, fileName: "1-a.pdf" })
    expect(parseTeamChatPath(path("../x"))).toBeNull()
    expect(parseTeamChatPath(`account-${ACC}/room-${ROOM}/a/b.pdf`)).toBeNull()
    expect(parseTeamChatPath(`account-x/room-${ROOM}/a.pdf`)).toBeNull()
    expect(parseTeamChatPath(path(".."))).toBeNull()
    expect(parseTeamChatPath("")).toBeNull()
  })

  it("builds open and save links", () => {
    expect(teamChatFileUrl("a/b c")).toBe("/api/team-chat/files?path=a%2Fb%20c")
    expect(teamChatFileUrl("a", "x y.pdf")).toBe("/api/team-chat/files?path=a&download=x%20y.pdf")
  })
})

describe("team chat media", () => {
  it("links attachments through the files route, old ones directly", () => {
    const l = attachmentLinks({ path: path("1-p.jpg"), thumb_path: path("2-thumb_p.jpg"), name: "p.jpg", type: "image/jpeg" })
    expect(l.kind).toBe("image")
    expect(l.view).toBe(teamChatFileUrl(path("1-p.jpg")))
    expect(l.thumb).toBe(teamChatFileUrl(path("2-thumb_p.jpg")))
    expect(l.download).toBe(teamChatFileUrl(path("1-p.jpg"), "p.jpg"))
    const old = attachmentLinks({ url: "https://x/y.png", name: "y.png" })
    expect(old).toMatchObject({ kind: "image", view: "https://x/y.png", download: "https://x/y.png" })
  })

  it("gallery has photos and videos in order, not files or unsent messages", () => {
    const messages = [
      msg("m1", { attachments: [{ path: path("a.jpg"), name: "a.jpg", type: "image/jpeg" }, { path: path("b.pdf"), name: "b.pdf" }] }),
      msg("m2", { content: "look", attachments: [{ path: path("c.mp4"), name: "c.mp4", type: "video/mp4" }], sender_id: "u2" }),
      msg("local-1", { attachments: [{ path: path("d.jpg"), name: "d.jpg" }], local_status: "sending" }),
    ]
    const g = teamChatGallery(messages, { u1: "Asha", u2: "Ravi" })
    expect(g.map((x) => x.key)).toEqual(["m1:0", "m2:0"])
    expect(g[0]).toMatchObject({ kind: "image", senderName: "Asha", caption: undefined })
    expect(g[1]).toMatchObject({ kind: "video", senderName: "Ravi", caption: "look" })
  })

  it("panel lists files, voice notes and links", () => {
    const messages = [
      msg("m1", { attachments: [{ path: path("b.pdf"), name: "b.pdf", size: 10 }, { path: path("voice_note_1.webm"), name: "voice_note_1.webm" }] }),
      msg("m2", { content: "portal https://gst.gov.in ok", attachments: [] }),
    ]
    const p = teamChatPanel(messages)
    expect(p.files.map((f) => [f.name, f.kind])).toEqual([
      ["b.pdf", "file"],
      ["voice_note_1.webm", "audio"],
    ])
    expect(p.links.map((l) => l.url)).toEqual(["https://gst.gov.in"])
    expect(p.media).toEqual([])
  })
})
