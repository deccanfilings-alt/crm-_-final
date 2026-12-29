// Team Chat phase 4 (migration 111): threads, "remind me", and the task made
// from a message. Pure helpers, used by the API routes and the page.

export const NEEDS_111 =
  "Threads and reminders need a database update (migration 111). Ask the admin to run it."

/** Was this error caused by migration 111 not having run yet? */
export function isMissing111(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return (
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    /thread_id|reply_count|last_reply_at|team_message_id|team_message_reminders/i.test(error.message || "")
  )
}

/** Most replies loaded in one thread panel. */
export const MAX_THREAD_REPLIES = 200

export type RemindChoice = "20m" | "1h" | "3h" | "tomorrow"

export const REMIND_CHOICES: { id: RemindChoice; label: string }[] = [
  { id: "20m", label: "In 20 minutes" },
  { id: "1h", label: "In 1 hour" },
  { id: "3h", label: "In 3 hours" },
  { id: "tomorrow", label: "Tomorrow, 9 AM" },
]

/** When a choice goes off (local time of the device that sets it). */
export function remindAt(choice: RemindChoice, now = new Date()): Date {
  if (choice === "tomorrow") {
    const d = new Date(now)
    d.setDate(d.getDate() + 1)
    d.setHours(9, 0, 0, 0)
    return d
  }
  const minutes = choice === "20m" ? 20 : choice === "1h" ? 60 : 180
  return new Date(now.getTime() + minutes * 60_000)
}

/** Furthest ahead a reminder can be set. */
export const MAX_REMIND_DAYS = 90

/** A reminder time the server accepts: a valid date, from now to 90 days ahead. */
export function parseRemindAt(value: unknown, now = new Date()): Date | null {
  if (typeof value !== "string") return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  if (d.getTime() < now.getTime() - 60_000) return null
  if (d.getTime() > now.getTime() + MAX_REMIND_DAYS * 86_400_000) return null
  return d
}

/** "Today 4:30 pm", "Tomorrow 9:00 am", "3 Jan, 9:00 am". */
export function reminderLabel(at: string | Date, now = new Date()): string {
  const d = typeof at === "string" ? new Date(at) : at
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase()
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  if (day(d) === day(now)) return `Today ${time}`
  if (day(d) === day(tomorrow)) return `Tomorrow ${time}`
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${time}`
}

/** "1 reply", "4 replies". */
export function replyCountLabel(n: number): string {
  return n === 1 ? "1 reply" : `${n} replies`
}

/**
 * Who hears about a thread reply: whoever started the thread, everyone who
 * replied in it, and anyone @mentioned - never the person replying.
 */
export function threadAudience(
  rootSenderId: string | null | undefined,
  replierIds: (string | null | undefined)[],
  senderId: string,
): string[] {
  const ids = new Set<string>()
  if (rootSenderId) ids.add(rootSenderId)
  for (const id of replierIds) if (id) ids.add(id)
  ids.delete(senderId)
  return [...ids]
}

export interface MessageTask {
  id: string
  title: string
  status: string
  assignee_id: string | null
  assignee_name?: string | null
  target_date: string | null
}

export const TASK_STATUS_LABEL: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "In review",
  completed: "Done",
  cancelled: "Cancelled",
}

export function isTaskOpen(status: string): boolean {
  return status !== "completed" && status !== "cancelled"
}

/** Link to open a message (or its thread) from an alert or reminder. */
export function messageLink(roomId: string, messageId: string, threadId?: string | null): string {
  return threadId
    ? `/team-chat?room=${roomId}&m=${threadId}&thread=${threadId}`
    : `/team-chat?room=${roomId}&m=${messageId}`
}
