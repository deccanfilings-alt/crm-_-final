// Alerts for client WhatsApp messages (docs/notifications.md).
//
// Who hears about a client's message:
//   1. the person the chat is assigned to            ("my_chat")
//   2. else the person who handles the client         ("my_client")
//   3. else the owner, Team Leaders and Team Members  ("unassigned"); not viewers
// Each person can turn each of these off (notification_preferences,
// migration 103). One alert per chat: while it's unread, more messages
// update it ("3 new messages") instead of adding new ones. Opening the
// chat marks it read (PATCH /api/notifications { conversation_id }).
import type { SupabaseClient } from "@supabase/supabase-js";

import { getPreferences, wantsClientAlert } from "./preferences";
import { sendPush, type PushMessage } from "./push";

export type ClientAlertReason = "my_chat" | "my_client" | "unassigned";

export interface Member {
  user_id: string;
  account_role: string | null;
}

const ALERTED_ROLES = new Set(["owner", "admin", "agent"]);

export function pickRecipients(args: {
  assignedAgentId: string | null;
  handledBy: string | null;
  members: Member[];
}): { reason: ClientAlertReason; userIds: string[] } {
  const inTeam = (id: string | null) => !!id && args.members.some((m) => m.user_id === id);
  if (inTeam(args.assignedAgentId)) return { reason: "my_chat", userIds: [args.assignedAgentId!] };
  if (inTeam(args.handledBy)) return { reason: "my_client", userIds: [args.handledBy!] };
  return {
    reason: "unassigned",
    userIds: args.members.filter((m) => ALERTED_ROLES.has(m.account_role ?? "")).map((m) => m.user_id),
  };
}

const PREVIEW = 140;

export function previewText(text: string | null | undefined, type: string): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t) return t.length > PREVIEW ? `${t.slice(0, PREVIEW - 1)}…` : t;
  const kinds: Record<string, string> = {
    image: "📷 Photo",
    document: "📄 Document",
    audio: "🎤 Voice message",
    video: "🎥 Video",
    location: "📍 Location",
    sticker: "Sticker",
  };
  return kinds[type] ?? "New message";
}

/** Title and body for an alert covering `count` unread messages. */
export function alertText(clientName: string, count: number, latest: string, reason: ClientAlertReason) {
  const who = clientName.trim() || "A client";
  const prefix = reason === "unassigned" ? "Unassigned · " : "";
  return {
    title: `💬 ${prefix}${who}`,
    body: count > 1 ? `${count} new messages · ${latest}` : latest,
  };
}

type Db = SupabaseClient;

/**
 * Create or update the alert for this chat for everyone who should hear
 * about it. Never throws: a failed alert must not break the webhook.
 */
export async function notifyClientMessage(
  db: Db,
  msg: {
    accountId: string;
    conversationId: string;
    contactId: string;
    clientName: string;
    assignedAgentId: string | null;
    text: string | null;
    type: string;
  },
): Promise<{ notified: number; reason: ClientAlertReason | null }> {
  try {
    const [{ data: members, error: mErr }, { data: contact }] = await Promise.all([
      db.from("profiles").select("user_id, account_role").eq("account_id", msg.accountId),
      db.from("contacts").select("handled_by").eq("id", msg.contactId).maybeSingle(),
    ]);
    if (mErr) throw new Error(mErr.message);
    const { reason, userIds } = pickRecipients({
      assignedAgentId: msg.assignedAgentId,
      handledBy: (contact as { handled_by?: string | null } | null)?.handled_by ?? null,
      members: (members ?? []) as Member[],
    });
    if (userIds.length === 0) return { notified: 0, reason };

    const prefs = await getPreferences(db, userIds);
    const recipients = userIds.filter((id) => wantsClientAlert(prefs.get(id), reason));
    const latest = previewText(msg.text, msg.type);
    const link = `/inbox?c=${msg.conversationId}`;

    let notified = 0;
    const pushes: PushMessage[] = [];
    for (const userId of recipients) {
      // The chat's unread alert for this person, if there is one.
      const { data: open } = await db
        .from("notifications")
        .select("id, metadata")
        .eq("user_id", userId)
        .eq("type", "client_message")
        .eq("read", false)
        .eq("metadata->>conversation_id", msg.conversationId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const prev = open as { id: string; metadata: Record<string, unknown> | null } | null;
      const count = (Number(prev?.metadata?.count) || 0) + 1;
      const { title, body } = alertText(msg.clientName, count, latest, reason);
      const metadata = { conversation_id: msg.conversationId, contact_id: msg.contactId, count, reason };
      const { error } = prev
        ? await db
            .from("notifications")
            .update({ title, body, metadata, created_at: new Date().toISOString() })
            .eq("id", prev.id)
        : await db.from("notifications").insert({
            account_id: msg.accountId,
            user_id: userId,
            type: "client_message",
            title,
            body,
            link,
            read: false,
            metadata,
          });
      if (error) console.error("[alerts] client message alert not saved:", error.message);
      else {
        notified++;
        // One notice per chat on the device too: the newest replaces the last.
        pushes.push({ userId, type: "client_message", title, body, link, tag: `chat-${msg.conversationId}` });
      }
    }
    await sendPush(db, pushes);
    return { notified, reason };
  } catch (e) {
    console.error("[alerts] client message alerts failed:", e instanceof Error ? e.message : e);
    return { notified: 0, reason: null };
  }
}
