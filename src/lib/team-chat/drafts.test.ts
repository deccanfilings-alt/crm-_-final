import { describe, it, expect } from "vitest"
import { loadDraft, saveDraft, clearDraft, DRAFT_DAYS } from "./drafts"

function memStore() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    size: () => m.size,
  }
}

const file = { path: "acc/room/a.pdf", name: "a.pdf", size: 10, type: "application/pdf", url: "blob:x" }

describe("team chat drafts", () => {
  it("keeps each chat's draft apart", () => {
    const s = memStore()
    saveDraft("r1", { text: "hello", mentions: [], attachments: [] }, 1000, s)
    saveDraft("r2", { text: "other", mentions: [{ user_id: "u1", full_name: "Asha" }], attachments: [file] }, 1000, s)
    expect(loadDraft("r1", 2000, s)?.text).toBe("hello")
    const d2 = loadDraft("r2", 2000, s)
    expect(d2?.text).toBe("other")
    expect(d2?.mentions).toEqual([{ user_id: "u1", full_name: "Asha" }])
    expect(d2?.attachments[0].path).toBe("acc/room/a.pdf")
    // preview links are not kept
    expect((d2?.attachments[0] as { url?: string }).url).toBeUndefined()
    expect(loadDraft("r3", 2000, s)).toBeNull()
  })

  it("an empty box forgets the draft", () => {
    const s = memStore()
    saveDraft("r1", { text: "hi", mentions: [], attachments: [] }, 1000, s)
    saveDraft("r1", { text: "   ", mentions: [], attachments: [] }, 1000, s)
    expect(s.size()).toBe(0)
  })

  it("files alone are a draft", () => {
    const s = memStore()
    saveDraft("r1", { text: "", mentions: [], attachments: [file] }, 1000, s)
    expect(loadDraft("r1", 1000, s)?.attachments).toHaveLength(1)
  })

  it("old drafts expire", () => {
    const s = memStore()
    saveDraft("r1", { text: "old", mentions: [], attachments: [] }, 0, s)
    expect(loadDraft("r1", DRAFT_DAYS * 86_400_000 + 1, s)).toBeNull()
    expect(s.size()).toBe(0)
  })

  it("broken stored data is ignored", () => {
    const s = memStore()
    s.setItem("team-chat-draft:r1", "{not json")
    expect(loadDraft("r1", 0, s)).toBeNull()
    s.setItem("team-chat-draft:r2", JSON.stringify({ text: 5 }))
    expect(loadDraft("r2", 0, s)).toBeNull()
  })

  it("clearDraft removes it, and no storage is fine", () => {
    const s = memStore()
    saveDraft("r1", { text: "x", mentions: [], attachments: [] }, 0, s)
    clearDraft("r1", s)
    expect(loadDraft("r1", 0, s)).toBeNull()
    expect(() => saveDraft("r1", { text: "x", mentions: [], attachments: [] }, 0, null)).not.toThrow()
    expect(loadDraft("r1", 0, null)).toBeNull()
  })
})
