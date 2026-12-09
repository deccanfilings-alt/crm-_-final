// Shared bits for the /api/google routes.
import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";

import { loadGoogleConfig } from "./app-settings";
import { getGoogleAccess, GoogleNotConnectedError, type GoogleAccess } from "./connection";
import { googleConfig } from "./oauth";

export const googleCrypto = { encrypt, decrypt };

export function newState(): string {
  return randomBytes(24).toString("hex");
}

/** Where to send people back to: the CRM's own address, not the internal host. */
export function appOrigin(): string {
  return new URL(googleConfig().redirectUri).origin;
}

export function settingsRedirect(result: string): NextResponse {
  return NextResponse.redirect(`${appOrigin()}/settings?tab=google&google=${encodeURIComponent(result)}`, 302);
}

/** The CRM's Google key for an account (Settings, else environment). */
export function configFor(accountId: string) {
  return loadGoogleConfig(supabaseAdmin(), accountId, decrypt);
}

export async function accessFor(userId: string): Promise<{ admin: SupabaseClient; access: GoogleAccess; saveFolderId: (id: string) => Promise<void> }> {
  const admin = supabaseAdmin();
  const access = await getGoogleAccess(admin, userId, googleCrypto, { loadCfg: (accountId) => loadGoogleConfig(admin, accountId, decrypt) });
  const saveFolderId = async (id: string) => {
    await admin.from("google_connections").update({ drive_folder_id: id, updated_at: new Date().toISOString() }).eq("id", access.connectionId);
  };
  return { admin, access, saveFolderId };
}

/** Readable JSON error for Google failures. */
export function googleErrorResponse(err: unknown, what: string): NextResponse {
  if (err instanceof GoogleNotConnectedError) return NextResponse.json({ error: err.message, reconnect: true }, { status: 409 });
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[google] ${what} failed:`, msg);
  return NextResponse.json({ error: msg.startsWith("Google") || msg.startsWith("The Drive") ? msg : `Couldn't ${what}. Please try again.` }, { status: 502 });
}
