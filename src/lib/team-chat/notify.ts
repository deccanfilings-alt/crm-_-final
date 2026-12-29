// Team chat alerts for every message (docs/notifications.md, "Team chat").
// One alert per chat per person: more messages update it ("3 new messages
// · latest") until it's read. Opening the chat marks it read
// (/api/team-chat/rooms/[roomId]/read). People @mentioned in a channel get
// the separate mention alert instead (src/lib/team-chat/mentions.ts).
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendPush, type PushMessage } from "@/lib/notifications/push";

export interface RoomMessage {
  accountId: string;
  roomId: string;
  roomName: string;
  isDirect: boolean;
  isPrivate: boolean;
  dmUserIds: string[] | null;
  senderId: string;
  senderName: string;
  content: string;
  messageId: string;
  /** Already alerted by the mention alert (channels only). */
  mentionedUserIds: string[];
}

/** Message text for an alert: contact tags shown as names, one line, 140 characters. */
export function roomPreview(content: string): string {
  return content
    .replace(/@\{contact:[a-f0-9-]+:([^}]+)\}/g, "@$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

export function roomAlertText(m: Pick<RoomMessage, "isDirect" | "roomName" | "senderName">, count: number, preview: string) {
  const latest = m.isDirect ? preview : `${m.senderName}: ${preview}`;
  return {
    title: m.isDirect ? `💬 ${m.senderName}` : `💬 #${m.roomName}`,
    body: count > 1 ? `${count} new messages · ${latest}` : latest,
  };
}

/** Who hears about a message in this chat (everyone who can see it, minus the sender and the @mentioned). */
export async function roomRecipients(db: SupabaseClient, m: RoomMessage): Promise<string[]> {
  let ids: string[] = [];
  if (m.isDirect) {
    ids = m.dmUserIds ?? [];
  } else if (m.isPrivate) {
    const { data, error } = await db.from("team_room_members").select("user_id").eq("room_id", m.roomId);
    if (error) throw new Error(error.message);
    ids = (data ?? []).map((r) => String(r.user_id));
  } else {
    const { data, error } = await db.from("profiles").select("user_id").eq("account_id", m.accountId);
    if (error) throw new Error(error.message);
    ids = (data ?? []).map((r) => String(r.user_id));
  }
  const skip = new Set([m.senderId, ...(m.isDirect ? [] : m.mentionedUserIds)]);
  return [...new Set(ids)].filter((id) => !skip.has(id));
}

/**
 * People who muted this chat (migration 110) get no alert or push. @mentions
 * still reach them through the mention alert. Before 110 nobody is muted.
 */
export async function withoutMuted(db: SupabaseClient, roomId: string, userIds: string[], now = new Date()): Promise<string[]> {
  if (userIds.length === 0) return userIds;
  try {
    const { data, error } = await db
      .from("team_room_prefs")
      .select("user_id")
      .eq("room_id", roomId)
      .in("user_id", userIds)
      .gt("muted_until", now.toISOString());
    if (error) return userIds;
    const muted = new Set((data ?? []).map((r) => String(r.user_id)));
    return userIds.filter((id) => !muted.has(id));
  } catch {
    // Never lose an alert because of the mute check.
    return userIds;
  }
}

/** Create or update each person's alert for this chat. Never throws. */
export async function notifyRoomMessage(db: SupabaseClient, m: RoomMessage): Promise<number> {
  try {
    const recipients = await withoutMuted(db, m.roomId, await roomRecipients(db, m));
    if (recipients.length === 0) return 0;
    const preview = roomPreview(m.content);
    const link = `/team-chat?room=${m.roomId}&m=${m.messageId}`;
    const pushes: PushMessage[] = [];

    await Promise.all(
      recipients.map(async (userId) => {
        const { data: open } = await db
          .from("notifications")
          .select("id, metadata")
          .eq("user_id", userId)
          .eq("type", "team_message")
          .eq("read", false)
          .eq("metadata->>room_id", m.roomId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const prev = open as { id: string; metadata: Record<string, unknown> | null } | null;
        const count = (Number(prev?.metadata?.count) || 0) + 1;
        const { title, body } = roomAlertText(m, count, preview);
        const metadata = { room_id: m.roomId, message_id: m.messageId, count };
        const { error } = prev
          ? await db
              .from("notifications")
              .update({ title, body, link, metadata, created_at: new Date().toISOString() })
              .eq("id", prev.id)
          : await db.from("notifications").insert({
              account_id: m.accountId,
              user_id: userId,
              type: "team_message",
              title,
              body,
              link,
              read: false,
              metadata,
            });
        if (error) console.error("[team-chat] alert not saved:", error.message);
        else pushes.push({ userId, type: "team_message", title, body, link, tag: `room-${m.roomId}` });
      }),
    );
    await sendPush(db, pushes);
    return pushes.length;
  } catch (e) {
    console.error("[team-chat] alerts failed:", e instanceof Error ? e.message : e);
    return 0;
  }
}
