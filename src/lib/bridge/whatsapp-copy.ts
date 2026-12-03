import { renderTemplateBody } from "@/lib/whatsapp/render-template-body";
import { applyEarlyStatuses } from "@/lib/whatsapp/status-backlog";
import { isUniqueViolation } from "@/lib/contacts/dedupe";
import type { WhatsappSentEvent } from "./events";
import { upsertContact, type BridgeContext } from "./handlers";

/**
 * `whatsapp_sent` (docs/bridge-events.md §4.6): the website sent the client a
 * WhatsApp template through Meta on the CRM's number. Meta never copies
 * those to the CRM, so the website tells us and we add the message to the
 * client's chat, so staff see what the client was sent and the delivered /
 * read ticks.
 *
 * Nothing is sent to the client, and unread counts, assignment and the
 * conversation's open/closed state are left alone.
 */

export type CopyOutcome = { result: "processed" | "ignored" | "duplicate"; details: Record<string, unknown> };

type Row = Record<string, unknown>;

/** messages.origin / website_order_id come from migration 086. */
function isMissingColumn(error: { code?: string; message?: string } | null) {
  return !!error && (error.code === "42703" || error.code === "PGRST204" || /column .* does not exist|schema cache/i.test(error.message ?? ""));
}

/** The approved template body rendered with the params, or the website's summary. */
export async function copyText(ctx: BridgeContext, ev: WhatsappSentEvent): Promise<{ text: string; rendered: boolean }> {
  const { data } = await ctx.admin
    .from("message_templates")
    .select("language, body_text")
    .eq("account_id", ctx.accountId)
    .eq("name", ev.message.template)
    .eq("status", "Approved");
  const rows = ((data ?? []) as Array<{ language: string | null; body_text: string | null }>).filter((r) => r.body_text);
  const pick = (ev.message.language && rows.find((r) => r.language === ev.message.language)) || (rows.length === 1 ? rows[0] : null);
  if (!pick?.body_text) return { text: ev.message.summary, rendered: false };
  const text = renderTemplateBody(pick.body_text, ev.message.params);
  // A placeholder the params didn't fill means the template changed: the summary is safer.
  if (/\{\{[^}]+\}\}/.test(text)) return { text: ev.message.summary, rendered: false };
  return { text, rendered: true };
}

async function findOrCreateConversation(ctx: BridgeContext, contactId: string, preview: string, at: string) {
  const find = () =>
    ctx.admin
      .from("conversations")
      .select("id, last_message_at")
      .eq("account_id", ctx.accountId)
      .eq("contact_id", contactId)
      .eq("channel", "whatsapp")
      .order("last_message_at", { ascending: false })
      .limit(1);
  const { data: found, error } = await find();
  if (error) throw new Error(`load conversation: ${error.message}`);
  if (found && found.length > 0) return { conv: found[0] as Row, created: false };

  // New thread, closed like a broadcast copy: it shouldn't land in anyone's
  // open queue. The client's reply reopens it as usual.
  const { data: made, error: insErr } = await ctx.admin
    .from("conversations")
    .insert({
      account_id: ctx.accountId,
      user_id: ctx.ownerUserId,
      contact_id: contactId,
      channel: "whatsapp",
      status: "closed",
      last_message_at: at,
      last_message_text: preview,
    })
    .select("id, last_message_at")
    .single();
  if (insErr) {
    if (isUniqueViolation(insErr)) {
      const { data: raced } = await find();
      if (raced && raced.length > 0) return { conv: raced[0] as Row, created: false };
    }
    throw new Error(`create conversation: ${insErr.message}`);
  }
  return { conv: made as Row, created: true };
}

export async function whatsappSent(ctx: BridgeContext, ev: WhatsappSentEvent): Promise<CopyOutcome> {
  const waId = ev.message.wa_message_id;

  // The CRM's connected number must be the one the website sent from.
  const { data: configs, error: cfgErr } = await ctx.admin
    .from("whatsapp_config")
    .select("phone_number_id")
    .eq("account_id", ctx.accountId);
  if (cfgErr) throw new Error(`load WhatsApp setup: ${cfgErr.message}`);
  const numbers = ((configs ?? []) as Array<{ phone_number_id: string | null }>).map((c) => c.phone_number_id).filter(Boolean);
  if (numbers.length === 0) return { result: "ignored", details: { reason: "WhatsApp is not connected in the CRM" } };
  if (ev.message.phone_number_id && !numbers.includes(ev.message.phone_number_id)) {
    return { result: "ignored", details: { reason: "sent from a number the CRM isn't connected to" } };
  }

  // Already in the CRM (a retry with a new event_id, or the same wamid twice).
  const { data: existing, error: exErr } = await ctx.admin.from("messages").select("id").eq("message_id", waId).limit(1);
  if (exErr) throw new Error(`check message: ${exErr.message}`);
  if (existing && existing.length > 0) return { result: "duplicate", details: { message_id: (existing[0] as Row).id } };

  const contactId = await upsertContact(ctx, ev.customer);
  const { text, rendered } = await copyText(ctx, ev);
  const { conv, created } = await findOrCreateConversation(ctx, contactId, text, ev.occurred_at);
  const conversationId = conv.id as string;

  const base = {
    conversation_id: conversationId,
    sender_type: "bot",
    sender_id: null,
    content_type: "template",
    content_text: text,
    template_name: ev.message.template,
    message_id: waId,
    status: "sent",
    created_at: new Date(ev.occurred_at).toISOString(),
  };
  let ins = await ctx.admin
    .from("messages")
    .insert({ ...base, origin: "website", website_order_id: ev.order_id })
    .select("id")
    .single();
  if (ins.error && isMissingColumn(ins.error)) {
    // Code deployed before migration 086: keep the message, lose the label.
    ins = await ctx.admin.from("messages").insert(base).select("id").single();
  }
  if (ins.error) throw new Error(`insert message: ${ins.error.message}`);

  // Meta's ticks may have arrived first (the copy can take a minute).
  const appliedStatus = await applyEarlyStatuses(ctx.admin, waId);

  // Preview only; unread count, assignment and status stay as they are.
  // An older copy arriving late doesn't push a newer message off the preview.
  const last = conv.last_message_at as string | null;
  if (!created && (!last || Date.parse(last) <= Date.parse(ev.occurred_at))) {
    const { error: upErr } = await ctx.admin
      .from("conversations")
      .update({ last_message_text: text, last_message_at: base.created_at })
      .eq("id", conversationId);
    if (upErr) console.error("[bridge] whatsapp_sent preview update failed:", upErr.message);
  }

  return {
    result: "processed",
    details: {
      contact_id: contactId,
      conversation_id: conversationId,
      conversation_created: created,
      message_id: (ins.data as Row).id,
      rendered_template: rendered,
      ...(appliedStatus ? { early_status: appliedStatus } : {}),
    },
  };
}
