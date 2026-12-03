import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { ACK_BUCKET } from "@/lib/jobs/acknowledgement";
import { deliverOutbox, type AckFile, type DeliverSummary } from "./outbox";

/** Read an acknowledgement file with the service role (bucket is private). */
export function storageAckDownloader(admin: SupabaseClient) {
  return async (path: string): Promise<AckFile | null> => {
    const { data, error } = await admin.storage.from(ACK_BUCKET).download(path);
    if (error || !data) return null;
    return { data: Buffer.from(await data.arrayBuffer()), contentType: data.type };
  };
}

export function runOutbox(limit = 25): Promise<DeliverSummary> {
  const admin = supabaseAdmin();
  return deliverOutbox(admin, { limit, downloadAck: storageAckDownloader(admin) });
}

/**
 * Deliver queued website updates right after the response is sent, so a
 * job change reaches the website within seconds without waiting for the
 * scheduler. Failures stay queued for the bridge-outbox cron or the next
 * change.
 */
export function deliverSoon(): void {
  after(async () => {
    try {
      await runOutbox(10);
    } catch (e) {
      console.error("[bridge-outbox] delivery failed:", e instanceof Error ? e.message : e);
    }
  });
}
