// Sends "remind me" alerts that are due (migration 111). Runs inside the
// task-reminders job (every 5 minutes, already in CRON_JOBS), so no new job.
// Only the person who set the reminder gets it, and only while they can
// still see the chat.
import type { SupabaseClient } from "@supabase/supabase-js"

import { insertNotifications, type NotificationRow } from "@/lib/notifications/insert"
import { roomPreview } from "./notify"
import { isMissing111, messageLink } from "./threads"

interface DueReminder {
  id: string
  account_id: string
  user_id: string
  message_id: string
  room_id: string
}

/** Can this person still see the chat? (Same idea as can_view_team_room.) */
export function stillCanSee(
  room: { is_direct: boolean | null; is_private: boolean | null; dm_user_ids: string[] | null },
  userId: string,
  isMember: boolean,
  isAdmin: boolean,
): boolean {
  if (room.is_direct) return (room.dm_user_ids ?? []).includes(userId)
  if (room.is_private) return isMember || isAdmin
  return true
}

export function reminderAlertText(roomLabel: string, senderName: string, content: string) {
  return {
    title: `⏰ Reminder · ${roomLabel}`,
    body: `${senderName}: ${roomPreview(content) || "a message"}`,
  }
}

/** Sends what's due; returns how many were sent. Never throws. */
export async function sendDueTeamReminders(db: SupabaseClient, now = new Date()): Promise<number> {
  try {
    const { data, error } = await db
      .from("team_message_reminders")
      .select("id, account_id, user_id, message_id, room_id")
      .is("sent_at", null)
      .lte("remind_at", now.toISOString())
      .order("remind_at", { ascending: true })
      .limit(100)
    if (error) {
      if (!isMissing111(error)) console.error("[team-chat] reminders:", error.message)
      return 0
    }
    const due = (data ?? []) as DueReminder[]
    if (due.length === 0) return 0

    // Claim them first, so a second run never sends the same one again.
    const { data: claimed, error: claimErr } = await db
      .from("team_message_reminders")
      .update({ sent_at: now.toISOString() })
      .in("id", due.map((r) => r.id))
      .is("sent_at", null)
      .select("id")
    if (claimErr) {
      console.error("[team-chat] reminders claim:", claimErr.message)
      return 0
    }
    const mine = new Set((claimed ?? []).map((r) => String(r.id)))
    const list = due.filter((r) => mine.has(r.id))
    if (list.length === 0) return 0

    const ids = (key: keyof DueReminder) => [...new Set(list.map((r) => r[key]))]
    const [{ data: msgs }, { data: rooms }, { data: members }, { data: people }] = await Promise.all([
      db.from("team_messages").select("id, content, sender_id, thread_id").in("id", ids("message_id")),
      db.from("team_rooms").select("id, name, is_direct, is_private, dm_user_ids").in("id", ids("room_id")),
      db.from("team_room_members").select("room_id, user_id").in("room_id", ids("room_id")).in("user_id", ids("user_id")),
      db.from("profiles").select("user_id, full_name, account_role").in("user_id", ids("user_id")),
    ])
    const msgOf = new Map((msgs ?? []).map((m) => [String(m.id), m]))
    const roomOf = new Map((rooms ?? []).map((r) => [String(r.id), r]))
    const memberSet = new Set((members ?? []).map((m) => `${m.room_id}:${m.user_id}`))
    const personOf = new Map((people ?? []).map((p) => [String(p.user_id), p]))

    const senderIds = [...new Set((msgs ?? []).map((m) => String(m.sender_id)))]
    const { data: senders } = senderIds.length
      ? await db.from("profiles").select("user_id, full_name").in("user_id", senderIds)
      : { data: [] as { user_id: string; full_name: string | null }[] }
    const senderName = new Map((senders ?? []).map((p) => [String(p.user_id), p.full_name || "Teammate"]))

    const rows: NotificationRow[] = []
    for (const r of list) {
      const msg = msgOf.get(r.message_id)
      const room = roomOf.get(r.room_id)
      if (!msg || !room) continue
      const person = personOf.get(r.user_id)
      const isAdmin = person?.account_role === "owner" || person?.account_role === "admin"
      if (!stillCanSee(room, r.user_id, memberSet.has(`${r.room_id}:${r.user_id}`), isAdmin)) continue
      const from = msg.sender_id === r.user_id ? "You" : senderName.get(String(msg.sender_id)) || "Teammate"
      const label = room.is_direct ? (from === "You" ? "your message" : from) : `#${room.name}`
      const { title, body } = reminderAlertText(label, from, String(msg.content || ""))
      rows.push({
        account_id: r.account_id,
        user_id: r.user_id,
        type: "team_reminder",
        title,
        body,
        link: messageLink(r.room_id, r.message_id, (msg.thread_id as string | null) ?? null),
        read: false,
        metadata: { room_id: r.room_id, message_id: r.message_id },
      })
    }
    if (rows.length === 0) return 0
    const { error: insErr } = await insertNotifications(db, rows)
    if (insErr) {
      console.error("[team-chat] reminder alerts not saved:", insErr.message)
      return 0
    }
    return rows.length
  } catch (e) {
    console.error("[team-chat] reminders failed:", e instanceof Error ? e.message : e)
    return 0
  }
}
