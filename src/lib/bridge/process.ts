import type { SupabaseClient } from "@supabase/supabase-js";

import { parseBridgeEvent, payloadHash } from "./events";
import { applyBridgeEvent, type BridgeContext } from "./handlers";
import { whatsappSent } from "./whatsapp-copy";
import { claimEvent, failEvent, finishEvent } from "./inbox";

/**
 * One website event, start to finish (docs/bridge-events.md §5-§6):
 * validate -> check configuration -> claim in the inbox -> apply ->
 * record the outcome. Returns the HTTP status and JSON body to send.
 */

export interface BridgeResponse {
  status: number;
  body: Record<string, unknown>;
}

const err = (status: number, code: string, error: string, retryable: boolean): BridgeResponse => ({
  status,
  body: { ok: false, code, error, retryable },
});

export async function processBridgeEvent(
  admin: SupabaseClient,
  body: unknown,
  env: Record<string, string | undefined> = process.env,
): Promise<BridgeResponse> {
  const parsed = parseBridgeEvent(body);
  if (!parsed.ok) return err(400, "invalid_payload", parsed.error, false);
  const ev = parsed.event;

  // Which CRM account receives website orders: explicit, never guessed.
  const accountId = env.BRIDGE_ACCOUNT_ID?.trim();
  if (!accountId) return err(503, "not_ready", "CRM bridge is not configured (BRIDGE_ACCOUNT_ID)", true);
  const { data: account, error: accErr } = await admin
    .from("accounts")
    .select("id, owner_user_id")
    .eq("id", accountId)
    .maybeSingle();
  if (accErr) return err(503, "not_ready", "CRM database is not reachable", true);
  if (!account) return err(503, "not_ready", "CRM bridge account not found (BRIDGE_ACCOUNT_ID)", true);

  const claim = await claimEvent(admin, {
    event_id: ev.event_id,
    event_type: ev.event_type,
    order_id: ev.order_id,
    hash: payloadHash(body),
  });
  switch (claim.kind) {
    case "unavailable":
      console.error("[bridge] inbox unavailable:", claim.detail);
      return err(503, "not_ready", "CRM can't record events right now", true);
    case "busy":
      return err(503, "not_ready", "This event_id is being processed right now", true);
    case "conflict":
      return err(409, "event_id_conflict", "event_id was already used with a different body", false);
    case "duplicate":
      return {
        status: 200,
        body: { ok: true, event_id: ev.event_id, result: "duplicate", details: { original_result: claim.status } },
      };
    case "claimed":
      break;
  }

  try {
    const ctx: BridgeContext = {
      admin,
      accountId: account.id as string,
      ownerUserId: account.owner_user_id as string,
      unpaidLeadsEnabled: env.BRIDGE_UNPAID_LEADS === "true",
    };
    const outcome = ev.event_type === "whatsapp_sent" ? await whatsappSent(ctx, ev) : await applyBridgeEvent(ctx, ev);
    // The inbox only knows processed / ignored; a copy of a message the CRM
    // already has is recorded as ignored and answered as "duplicate".
    await finishEvent(
      admin,
      ev.event_id,
      outcome.result === "duplicate" ? "ignored" : outcome.result,
      outcome.result === "duplicate" ? { ...outcome.details, duplicate: true } : outcome.details,
    );
    console.log(`[bridge] ${ev.event_type} ${ev.event_id} order ${ev.order_id ?? "-"}: ${outcome.result}`);
    return { status: 200, body: { ok: true, event_id: ev.event_id, result: outcome.result, details: outcome.details } };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[bridge] ${ev.event_type} ${ev.event_id} failed:`, message);
    await failEvent(admin, ev.event_id, message).catch(() => undefined);
    return err(500, "internal_error", "CRM could not apply the event", true);
  }
}
