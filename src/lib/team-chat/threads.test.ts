import { describe, expect, it } from "vitest"
import {
  isMissing111,
  isTaskOpen,
  messageLink,
  parseRemindAt,
  remindAt,
  reminderLabel,
  replyCountLabel,
  threadAudience,
} from "./threads"

const now = new Date(2026, 11, 29, 15, 0, 0)

describe("remind me", () => {
  it("works out the times", () => {
    expect(remindAt("20m", now).getTime() - now.getTime()).toBe(20 * 60_000)
    expect(remindAt("3h", now).getHours()).toBe(18)
    const t = remindAt("tomorrow", now)
    expect([t.getDate(), t.getHours(), t.getMinutes()]).toEqual([30, 9, 0])
  })

  it("accepts only now up to 90 days ahead", () => {
    expect(parseRemindAt(new Date(now.getTime() + 3_600_000).toISOString(), now)).not.toBeNull()
    expect(parseRemindAt(new Date(now.getTime() - 3_600_000).toISOString(), now)).toBeNull()
    expect(parseRemindAt(new Date(now.getTime() + 91 * 86_400_000).toISOString(), now)).toBeNull()
    expect(parseRemindAt("soon", now)).toBeNull()
    expect(parseRemindAt(5, now)).toBeNull()
  })

  it("labels", () => {
    expect(reminderLabel(new Date(2026, 11, 29, 16, 30), now)).toMatch(/^Today 4:30/)
    expect(reminderLabel(new Date(2026, 11, 30, 9, 0), now)).toMatch(/^Tomorrow 9:00/)
    expect(reminderLabel(new Date(2027, 0, 3, 9, 0), now)).toMatch(/^3 Jan/)
  })
})

describe("threads", () => {
  it("counts", () => {
    expect(replyCountLabel(1)).toBe("1 reply")
    expect(replyCountLabel(4)).toBe("4 replies")
  })

  it("audience: starter + repliers, never the one replying", () => {
    expect(threadAudience("asha", ["ravi", "asha", null, "ravi", "me"], "me").sort()).toEqual(["asha", "ravi"])
    expect(threadAudience(null, [], "me")).toEqual([])
  })

  it("links", () => {
    expect(messageLink("r", "m")).toBe("/team-chat?room=r&m=m")
    expect(messageLink("r", "m", "t")).toBe("/team-chat?room=r&m=t&thread=t")
  })

  it("tasks", () => {
    expect(isTaskOpen("todo")).toBe(true)
    expect(isTaskOpen("review")).toBe(true)
    expect(isTaskOpen("completed")).toBe(false)
    expect(isTaskOpen("cancelled")).toBe(false)
  })

  it("knows when migration 111 is missing", () => {
    expect(isMissing111({ code: "42703", message: "column thread_id does not exist" })).toBe(true)
    expect(isMissing111({ code: "PGRST205", message: "team_message_reminders" })).toBe(true)
    expect(isMissing111({ code: "23505", message: "duplicate" })).toBe(false)
    expect(isMissing111(null)).toBe(false)
  })
})
