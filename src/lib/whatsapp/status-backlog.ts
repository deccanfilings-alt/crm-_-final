import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Early WhatsApp statuses (migration 086).
 *
 * Meta's sent / delivered / read webhooks can arrive before the CRM has the
 * message itself: the website's copy of a template it sent (bridge event
 * `whatsapp_sent`) can take up to a minute. A status for an unknown message
 * id is kept here for 48 hours, and applied when the message is inserted.
 */

export const BACKLOG_TABLE = "whatsapp_status_backlog";
export const BACKLOG_TTL_MS = 48 * 60 * 60 * 1000;

const LADDER = ["sending", "sent", "delivered", "read"] as const;
const rank = (s: string) => (LADDER as readonly string[]).indexOf(s);

export interface EarlyStatus {
  status: string;
  error_details: unknown;
  status_at: string;
}

/**
 * The status a message should end on, given the statuses Meta reported:
 * the furthest along sent -> delivered -> read; `failed` only if nothing
 * later than `sent` was reported (same rule as broadcast recipients).
 */
export function finalStatus(rows: EarlyStatus[]): EarlyStatus | null {
  let best: EarlyStatus | null = null;
  for (const r of rows) {
    if (rank(r.status) < 0) continue;
    if (!best || rank(r.status) > rank(best.status)) best = r;
  }
  const failed = rows.find((r) => r.status === "failed");
  if (failed && (!best || rank(best.status) <= rank("sent"))) return failed;
  return best;
}

/** True when the table is missing (migration 086 not applied yet). */
function isMissingTable(error: { code?: string; message?: string } | null) {
  return !!error && (error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message ?? ""));
}

/** Keep a status for a message id the CRM doesn't have yet; drop rows older than 48 h. */
export async function recordEarlyStatus(
  admin: SupabaseClient,
  row: { message_id: string; phone_number_id: string | null; status: string; error_details: unknown; status_at: string },
  now: Date = new Date(),
): Promise<void> {
  const { error } = await admin
    .from(BACKLOG_TABLE)
    .upsert({ ...row, received_at: now.toISOString() }, { onConflict: "message_id,status", ignoreDuplicates: true });
  if (error) {
    if (!isMissingTable(error)) console.error("[status-backlog] could not keep early status:", error.message);
    return;
  }
  const cutoff = new Date(now.getTime() - BACKLOG_TTL_MS).toISOString();
  const { error: purgeErr } = await admin.from(BACKLOG_TABLE).delete().lt("received_at", cutoff);
  if (purgeErr) console.error("[status-backlog] purge failed:", purgeErr.message);
}

/**
 * Apply any early statuses to a message that was just inserted, then
 * forget them. Returns the status applied, or null.
 */
export async function applyEarlyStatuses(
  admin: SupabaseClient,
  messageId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const cutoff = new Date(now.getTime() - BACKLOG_TTL_MS).toISOString();
  const { data, error } = await admin
    .from(BACKLOG_TABLE)
    .select("status, error_details, status_at")
    .eq("message_id", messageId)
    .gte("received_at", cutoff);
  if (error) {
    if (!isMissingTable(error)) console.error("[status-backlog] read failed:", error.message);
    return null;
  }
  const pick = finalStatus((data ?? []) as EarlyStatus[]);
  if (pick && pick.status !== "sent") {
    const update: Record<string, unknown> = { status: pick.status };
    if (pick.status === "failed" && pick.error_details) update.error_details = pick.error_details;
    const { error: upErr } = await admin.from("messages").update(update).eq("message_id", messageId);
    if (upErr) {
      console.error("[status-backlog] apply failed:", upErr.message);
      return null;
    }
  }
  if ((data ?? []).length > 0) {
    await admin.from(BACKLOG_TABLE).delete().eq("message_id", messageId);
  }
  return pick?.status ?? null;
}

/**
 * Status webhook, message id not found in `messages` (and not a broadcast):
 * keep the status, then re-check once in case the copy was inserted in the
 * meantime (its own check of the backlog may have run just before ours).
 */
export async function keepEarlyStatus(
  admin: SupabaseClient,
  row: { message_id: string; phone_number_id: string | null; status: string; error_details: unknown; status_at: string },
  now: Date = new Date(),
): Promise<void> {
  await recordEarlyStatus(admin, row, now);
  const { data, error } = await admin.from("messages").select("id").eq("message_id", row.message_id).limit(1);
  if (!error && data && data.length > 0) await applyEarlyStatuses(admin, row.message_id, now);
}
