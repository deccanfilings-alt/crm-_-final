import type { SupabaseClient } from "@supabase/supabase-js";

import type { BridgeContext } from "./handlers";

type Env = Record<string, string | undefined>;

/** The CRM account that receives website orders (BRIDGE_ACCOUNT_ID), or why not. */
export async function loadBridgeContext(
  admin: SupabaseClient,
  env: Env = process.env,
): Promise<{ ok: true; ctx: BridgeContext } | { ok: false; error: string }> {
  const accountId = env.BRIDGE_ACCOUNT_ID?.trim();
  if (!accountId) return { ok: false, error: "BRIDGE_ACCOUNT_ID is not set" };
  const { data, error } = await admin.from("accounts").select("id, owner_user_id").eq("id", accountId).maybeSingle();
  if (error) return { ok: false, error: "CRM database is not reachable" };
  if (!data) return { ok: false, error: "BRIDGE_ACCOUNT_ID doesn't match an account" };
  return {
    ok: true,
    ctx: {
      admin,
      accountId: data.id as string,
      ownerUserId: data.owner_user_id as string,
      unpaidLeadsEnabled: env.BRIDGE_UNPAID_LEADS === "true",
    },
  };
}
