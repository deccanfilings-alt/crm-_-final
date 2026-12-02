import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Guard for "start sending this existing broadcast"
 * (POST /api/whatsapp/broadcast with { broadcastId }).
 *
 * The broadcasts page creates a broadcast (status 'sending', nothing
 * sent, no heartbeat yet), inserts its recipients, then asks the server
 * to start it. That request must start exactly that fresh broadcast,
 * once. It must never start:
 *   - another account's broadcast;
 *   - an old, paused, interrupted or already-running broadcast (that
 *     would send month-old messages to every still-pending recipient);
 *   - the same broadcast twice (two quick calls -> duplicate messages).
 *
 * So the start is one atomic claim: set heartbeat_at on the row only if
 * it is in the caller's account, still 'sending', has never had a
 * heartbeat, has sent nothing, and was created within the last
 * FRESH_BROADCAST_WINDOW_MS. The engine (processBroadcast) runs only if
 * that update touched the row.
 */

/** Long enough for the page to insert recipients in batches. */
export const FRESH_BROADCAST_WINDOW_MS = 15 * 60 * 1000;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StartClaim = { ok: true } | { ok: false; status: number; error: string };

export async function claimFreshBroadcastStart(
  admin: SupabaseClient,
  args: { broadcastId: unknown; accountId: string; now?: Date },
): Promise<StartClaim> {
  const { broadcastId, accountId } = args;
  if (typeof broadcastId !== "string" || !UUID_RE.test(broadcastId)) {
    return { ok: false, status: 400, error: "Invalid broadcast id" };
  }
  const now = args.now ?? new Date();
  const freshSince = new Date(now.getTime() - FRESH_BROADCAST_WINDOW_MS).toISOString();

  const { data, error } = await admin
    .from("broadcasts")
    .update({ heartbeat_at: now.toISOString() })
    .eq("id", broadcastId)
    .eq("account_id", accountId)
    .eq("status", "sending")
    .is("heartbeat_at", null)
    .eq("sent_count", 0)
    .gte("created_at", freshSince)
    .select("id");

  if (error) {
    console.error("[broadcast] start claim failed:", error.message);
    return { ok: false, status: 500, error: "Could not start the broadcast" };
  }
  if (!data || data.length === 0) {
    return {
      ok: false,
      status: 409,
      error:
        "This broadcast can't be started: it isn't a new broadcast in your account, " +
        "or it has already started. Old, paused or interrupted broadcasts are not resent from here.",
    };
  }
  return { ok: true };
}
