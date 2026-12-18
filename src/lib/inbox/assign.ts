// Assigning a chat to a team member (Inbox: chat header and contact panel).
//
// The change is saved with the caller's own client, so the database rules
// (RLS) decide who may assign, as before. When the chat goes to someone new
// (not the person assigning), they get an alert: the bell, the open CRM tab,
// and a push to their browsers and phone (insertNotifications).
// docs/notifications.md, "Chat assigned to you".
import type { SupabaseClient } from "@supabase/supabase-js";

import { insertNotifications } from "@/lib/notifications/insert";

export type AssignOutcome =
  | { ok: true; changed: boolean; notified: boolean }
  | { ok: false; status: 400 | 403 | 404 | 500; error: string };

interface ConvRow {
  id: string;
  account_id: string;
  assigned_agent_id: string | null;
  contact?: { name?: string | null; phone?: string | null } | { name?: string | null; phone?: string | null }[] | null;
}

/** The alert's text: who the chat is with, and who assigned it. */
export function assignedNotice(contactLabel: string, byName: string | null): { title: string; body: string } {
  return {
    title: `Chat assigned to you: ${contactLabel}`.slice(0, 200),
    body: `${byName || "A teammate"} assigned this chat to you. Open it to reply.`.slice(0, 500),
  };
}

export async function assignConversation(
  input: {
    /** RLS-scoped client of the person assigning. */
    db: SupabaseClient;
    /** Service-role client: reads names, saves the alert. */
    admin: SupabaseClient;
    accountId: string;
    actorId: string;
    conversationId: string;
    agentId: string | null;
  },
): Promise<AssignOutcome> {
  const { db, admin, accountId, actorId, conversationId, agentId } = input;

  const { data: conv, error: convErr } = await admin
    .from("conversations")
    .select("id, account_id, assigned_agent_id, contact:contacts(name, phone)")
    .eq("id", conversationId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (convErr) return { ok: false, status: 500, error: "Could not load the chat" };
  if (!conv) return { ok: false, status: 404, error: "Chat not found" };
  const row = conv as ConvRow;

  let assigneeName: string | null = null;
  if (agentId) {
    const { data: member } = await admin
      .from("profiles")
      .select("user_id, full_name")
      .eq("user_id", agentId)
      .eq("account_id", accountId)
      .maybeSingle();
    if (!member) return { ok: false, status: 400, error: "That person isn't in this team" };
    assigneeName = (member as { full_name?: string | null }).full_name ?? null;
  }

  const { data: saved, error: saveErr } = await db
    .from("conversations")
    .update({ assigned_agent_id: agentId })
    .eq("id", conversationId)
    .eq("account_id", accountId)
    .select("id")
    .maybeSingle();
  if (saveErr) return { ok: false, status: 500, error: "Failed to update assignment" };
  if (!saved) return { ok: false, status: 403, error: "You can't assign this chat" };

  const changed = (row.assigned_agent_id ?? null) !== agentId;
  if (!changed || !agentId || agentId === actorId) return { ok: true, changed, notified: false };

  const contact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
  const label = contact?.name || contact?.phone || "a client";
  const { data: actor } = await admin.from("profiles").select("full_name").eq("user_id", actorId).maybeSingle();
  const notice = assignedNotice(label, (actor as { full_name?: string | null } | null)?.full_name ?? null);

  try {
    const { error } = await insertNotifications(admin, {
      account_id: accountId,
      user_id: agentId,
      type: "conversation_assigned",
      title: notice.title,
      body: notice.body,
      link: `/inbox?c=${conversationId}`,
      read: false,
      metadata: { conversation_id: conversationId, reason: "assigned", assigned_by: actorId, assignee_name: assigneeName },
    });
    if (error) {
      console.error("[inbox] could not send the assignment alert:", error.message);
      return { ok: true, changed, notified: false };
    }
  } catch (e) {
    console.error("[inbox] could not send the assignment alert:", e instanceof Error ? e.message : e);
    return { ok: true, changed, notified: false };
  }
  return { ok: true, changed, notified: true };
}
