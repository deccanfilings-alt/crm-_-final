// A person's Google access token, refreshed when needed (migration 098).
import type { SupabaseClient } from "@supabase/supabase-js";

import { GoogleAuthError, googleConfig, refreshAccess, type GoogleConfig } from "./oauth";

export class GoogleNotConnectedError extends Error {
  constructor(message = "Connect your Google account first (Settings → Google).") {
    super(message);
    this.name = "GoogleNotConnectedError";
  }
}

export interface GoogleAccess {
  token: string;
  connectionId: string;
  driveFolderId: string | null;
}

export interface Crypto {
  encrypt: (s: string) => string;
  decrypt: (s: string) => string;
}

/** Before migration 098 the table doesn't exist. */
export function isGoogleSchemaMissing(err: { code?: string } | null | undefined): boolean {
  return !!err?.code && ["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"].includes(err.code);
}

export async function getGoogleAccess(
  admin: SupabaseClient,
  userId: string,
  crypto: Crypto,
  opts: { cfg?: GoogleConfig; loadCfg?: (accountId: string) => Promise<GoogleConfig>; fetchImpl?: typeof fetch; now?: Date } = {},
): Promise<GoogleAccess> {
  const { data: row, error } = await admin
    .from("google_connections")
    .select("id, account_id, status, refresh_token_enc, access_token_enc, access_expires_at, drive_folder_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isGoogleSchemaMissing(error)) throw new GoogleNotConnectedError("Google isn't switched on yet (migration 098).");
    throw new Error("Couldn't load the Google connection");
  }
  if (!row) throw new GoogleNotConnectedError();
  const cfg = opts.cfg ?? (opts.loadCfg ? await opts.loadCfg(row.account_id as string) : googleConfig());
  if (!cfg.configured) throw new GoogleNotConnectedError("Google isn't set up yet: the owner or a Team Leader adds it in Settings → Google Drive & Sheets.");
  if (row.status === "error") throw new GoogleNotConnectedError("Your Google connection stopped working: connect it again (Settings → Google).");

  const now = (opts.now ?? new Date()).getTime();
  const base = { connectionId: row.id as string, driveFolderId: (row.drive_folder_id as string | null) ?? null };
  if (row.access_token_enc && row.access_expires_at && new Date(row.access_expires_at as string).getTime() - now > 60_000) {
    try {
      return { ...base, token: crypto.decrypt(row.access_token_enc as string) };
    } catch {
      /* fall through to refresh */
    }
  }

  try {
    const t = await refreshAccess(cfg, crypto.decrypt(row.refresh_token_enc as string), opts.fetchImpl);
    await admin
      .from("google_connections")
      .update({
        access_token_enc: crypto.encrypt(t.accessToken),
        access_expires_at: t.expiresAt.toISOString(),
        last_used_at: new Date(now).toISOString(),
        last_error: null,
        updated_at: new Date(now).toISOString(),
      })
      .eq("id", row.id);
    return { ...base, token: t.accessToken };
  } catch (err) {
    if (err instanceof GoogleAuthError && err.revoked) {
      await admin
        .from("google_connections")
        .update({ status: "error", last_error: "Google access was removed or expired.", updated_at: new Date(now).toISOString() })
        .eq("id", row.id);
      throw new GoogleNotConnectedError("Your Google connection stopped working: connect it again (Settings → Google).");
    }
    throw err;
  }
}

/** Calls a Google API with the token; returns parsed JSON or throws a readable error. */
export async function googleApi<T = Record<string, unknown>>(
  token: string,
  url: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const res = await fetchImpl(url, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.body && typeof init.body === "string" ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string } };
    const msg = data.error?.message || `HTTP ${res.status}`;
    if (res.status === 401) throw new GoogleNotConnectedError("Google sign-in expired: connect it again (Settings → Google).");
    if (res.status === 403 && /has not been used|disabled/i.test(msg)) {
      throw new Error("The Drive / Sheets API isn't turned on in Google Cloud for this CRM yet.");
    }
    throw new Error(`Google: ${msg.slice(0, 200)}`);
  }
  if (res.status === 204) return {} as T;
  return (await res.json()) as T;
}
