import { describe, expect, it, vi } from "vitest"

const inserted: unknown[] = []
vi.mock("@/lib/notifications/insert", () => ({
  insertNotifications: vi.fn(async (_db: unknown, rows: unknown[]) => {
    inserted.push(...rows)
    return { error: null }
  }),
}))

import { reminderAlertText, sendDueTeamReminders, stillCanSee } from "./reminders"

type Row = Record<string, unknown>
function fakeDb(tables: Record<string, Row[]>, opts: { missing?: boolean } = {}) {
  const from = (table: string) => {
    const checks: Array<(r: Row) => boolean> = []
    let op = "select"
    let payload: Row = {}
    const rows = () => (tables[table] ?? []).filter((r) => checks.every((f) => f(r)))
    const run = () => {
      if (opts.missing && table === "team_message_reminders")
        return { data: null, error: { code: "PGRST205", message: "team_message_reminders not found" } }
      if (op === "update") {
        const hit = rows()
        hit.forEach((r) => Object.assign(r, payload))
        return { data: hit.map((r) => ({ id: r.id })), error: null }
      }
      return { data: rows(), error: null }
    }
    const b: Record<string, unknown> = {
      select: () => b,
      update: (p: Row) => ((op = "update"), (payload = p), b),
      eq: (c: string, v: unknown) => (checks.push((r) => r[c] === v), b),
      is: (c: string, v: unknown) => (checks.push((r) => (r[c] ?? null) === v), b),
      in: (c: string, v: unknown[]) => (checks.push((r) => v.includes(r[c])), b),
      lte: (c: string, v: string) => (checks.push((r) => String(r[c]) <= v), b),
      order: () => b,
      limit: () => b,
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    }
    return b
  }
  return { from } as never
}

const now = new Date("2026-12-29T10:00:00.000Z")

describe("team chat reminders", () => {
  it("who can still see the chat", () => {
    expect(stillCanSee({ is_direct: true, is_private: false, dm_user_ids: ["a", "b"] }, "a", false, false)).toBe(true)
    expect(stillCanSee({ is_direct: true, is_private: false, dm_user_ids: ["a", "b"] }, "c", false, true)).toBe(false)
    expect(stillCanSee({ is_direct: false, is_private: true, dm_user_ids: null }, "c", false, false)).toBe(false)
    expect(stillCanSee({ is_direct: false, is_private: true, dm_user_ids: null }, "c", false, true)).toBe(true)
    expect(stillCanSee({ is_direct: false, is_private: false, dm_user_ids: null }, "c", false, false)).toBe(true)
  })

  it("alert text", () => {
    expect(reminderAlertText("#gst", "Ravi", "File *GSTR-3B*")).toEqual({ title: "⏰ Reminder · #gst", body: "Ravi: File GSTR-3B" })
  })

  it("sends what's due once, only while the person can see the chat", async () => {
    inserted.length = 0
    const tables: Record<string, Row[]> = {
      team_message_reminders: [
        { id: "r1", account_id: "acc", user_id: "asha", message_id: "m1", room_id: "gst", remind_at: "2026-12-29T09:55:00.000Z", sent_at: null },
        { id: "r2", account_id: "acc", user_id: "ravi", message_id: "m2", room_id: "secret", remind_at: "2026-12-29T09:00:00.000Z", sent_at: null },
        { id: "r3", account_id: "acc", user_id: "asha", message_id: "m1", room_id: "gst", remind_at: "2026-12-29T11:00:00.000Z", sent_at: null },
      ],
      team_messages: [
        { id: "m1", content: "Call the client", sender_id: "ravi", thread_id: null },
        { id: "m2", content: "Private", sender_id: "asha", thread_id: "t1" },
      ],
      team_rooms: [
        { id: "gst", name: "gst", is_direct: false, is_private: false, dm_user_ids: null },
        { id: "secret", name: "secret", is_direct: false, is_private: true, dm_user_ids: null },
      ],
      team_room_members: [],
      profiles: [
        { user_id: "asha", full_name: "Asha", account_role: "agent" },
        { user_id: "ravi", full_name: "Ravi", account_role: "agent" },
      ],
    }
    const db = fakeDb(tables)
    expect(await sendDueTeamReminders(db, now)).toBe(1)
    expect(inserted).toEqual([
      expect.objectContaining({
        user_id: "asha",
        type: "team_reminder",
        title: "⏰ Reminder · #gst",
        body: "Ravi: Call the client",
        link: "/team-chat?room=gst&m=m1",
      }),
    ])
    // Claimed, so the next run sends nothing; the later one is untouched.
    expect(tables.team_message_reminders.map((r) => Boolean(r.sent_at))).toEqual([true, true, false])
    expect(await sendDueTeamReminders(db, now)).toBe(0)
  })

  it("does nothing before migration 111", async () => {
    expect(await sendDueTeamReminders(fakeDb({}, { missing: true }), now)).toBe(0)
  })
})
