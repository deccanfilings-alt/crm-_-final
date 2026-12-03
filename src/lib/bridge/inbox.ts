import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Exactly-once handling of website events (migration 084,
 * integration_inbox_events). Before an event is applied it is claimed:
 *
 *   new event_id                      -> claimed, apply it
 *   seen, same body, finished         -> duplicate (return what happened)
 *   seen, different body              -> conflict (409)
 *   seen, still being applied (<2min) -> busy (503, retry later)
 *   seen, failed or stuck (>=2min)    -> taken over and applied again
 *
 * Applying is itself idempotent (one job per order item, conditional
 * stage moves), so a take-over after a crash can't double anything.
 */

export const PROCESSING_STALE_MS = 2 * 60 * 1000;

const MISSING = ["42P01", "PGRST205", "42703", "PGRST204"];

export type Claim =
  | { kind: "claimed" }
  | { kind: "duplicate"; status: "processed" | "ignored"; result: unknown }
  | { kind: "conflict" }
  | { kind: "busy" }
  | { kind: "unavailable"; detail: string };

interface InboxRow {
  status: "processing" | "processed" | "ignored" | "failed";
  payload_hash: string;
  attempts: number;
  updated_at: string;
  result: unknown;
}

export async function claimEvent(
  admin: SupabaseClient,
  ev: { event_id: string; event_type: string; order_id: string | null; hash: string },
  now: Date = new Date(),
): Promise<Claim> {
  const { data: inserted, error: insErr } = await admin
    .from("integration_inbox_events")
    .upsert(
      {
        event_id: ev.event_id,
        source: "website",
        event_type: ev.event_type,
        order_id: ev.order_id,
        payload_hash: ev.hash,
        status: "processing",
        attempts: 1,
        updated_at: now.toISOString(),
      },
      { onConflict: "event_id", ignoreDuplicates: true },
    )
    .select("event_id");
  if (insErr) {
    return {
      kind: "unavailable",
      detail: MISSING.includes(insErr.code ?? "") ? "migration 084 not applied" : insErr.message || "database error",
    };
  }
  if (inserted && inserted.length > 0) return { kind: "claimed" };

  const { data: row, error: selErr } = await admin
    .from("integration_inbox_events")
    .select("status, payload_hash, attempts, updated_at, result")
    .eq("event_id", ev.event_id)
    .maybeSingle<InboxRow>();
  if (selErr || !row) return { kind: "unavailable", detail: selErr?.message || "inbox row vanished" };

  if (row.payload_hash !== ev.hash) return { kind: "conflict" };
  if (row.status === "processed" || row.status === "ignored") {
    return { kind: "duplicate", status: row.status, result: row.result };
  }

  const stale = now.getTime() - Date.parse(row.updated_at) >= PROCESSING_STALE_MS;
  if (row.status === "processing" && !stale) return { kind: "busy" };

  // Take over a failed or stuck attempt. Matching the exact updated_at
  // means only one concurrent caller wins.
  const { data: taken, error: takeErr } = await admin
    .from("integration_inbox_events")
    .update({ status: "processing", attempts: row.attempts + 1, updated_at: now.toISOString(), error: null })
    .eq("event_id", ev.event_id)
    .eq("status", row.status)
    .eq("updated_at", row.updated_at)
    .select("event_id");
  if (takeErr) return { kind: "unavailable", detail: takeErr.message };
  return taken && taken.length > 0 ? { kind: "claimed" } : { kind: "busy" };
}

export async function finishEvent(
  admin: SupabaseClient,
  eventId: string,
  status: "processed" | "ignored",
  result: unknown,
): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await admin
    .from("integration_inbox_events")
    .update({ status, result, processed_at: now, updated_at: now, error: null })
    .eq("event_id", eventId);
  if (error) throw new Error(`could not record the event result: ${error.message}`);
}

export async function failEvent(admin: SupabaseClient, eventId: string, message: string): Promise<void> {
  await admin
    .from("integration_inbox_events")
    .update({ status: "failed", error: message.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("event_id", eventId);
}
