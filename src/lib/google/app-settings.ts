// The CRM's Google key per account (migration 098): Settings first, then the environment.
import type { SupabaseClient } from "@supabase/supabase-js";

import { googleConfig, type GoogleConfig } from "./oauth";

type Env = Record<string, string | undefined>;

export type ConfigSource = "settings" | "env" | "none";

export async function loadGoogleConfig(
  admin: SupabaseClient,
  accountId: string,
  decrypt: (s: string) => string,
  env: Env = process.env,
): Promise<GoogleConfig & { source: ConfigSource }> {
  const { data } = await admin
    .from("google_app_settings")
    .select("client_id, client_secret_enc")
    .eq("account_id", accountId)
    .maybeSingle();
  if (data?.client_id && data.client_secret_enc) {
    try {
      const cfg = googleConfig(env, { clientId: data.client_id as string, clientSecret: decrypt(data.client_secret_enc as string) });
      return { ...cfg, source: "settings" };
    } catch {
      /* unreadable secret: fall back to the environment */
    }
  }
  const cfg = googleConfig(env);
  return { ...cfg, source: cfg.configured ? "env" : "none" };
}
