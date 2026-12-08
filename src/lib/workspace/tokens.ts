import { createHash, randomBytes, randomInt } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_VERSION_HEADER, parseAppVersion } from "./app-version";

/**
 * Pairing codes and device tokens for the Workspace app. Only SHA-256
 * hashes are stored; the raw values are shown / returned once.
 */

export const PAIRING_TTL_MS = 10 * 60 * 1000;
// No 0/O, 1/I/L: the code is read off a screen and typed by hand.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** 8 characters shown as ABCD-EFGH (~40 bits, valid 10 minutes, single use). */
export function newPairingCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Upper-case, drop spaces and dashes, then the canonical ABCD-EFGH form. */
export function normalizePairingCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== 8 || [...s].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/**
 * Chrome extension devices: the CRM names them "Chrome · …" when they pair
 * (kind: "chrome"), and their segments are cut down to work sites only
 * (segments.ts, workOnly). A host name can't contain "·", so a Workspace
 * app PC can't land in or out of this group by its name.
 */
export const CHROME_DEVICE_PREFIX = "Chrome · ";

export function isChromeDevice(deviceName: string): boolean {
  return deviceName.startsWith(CHROME_DEVICE_PREFIX);
}

export function newDeviceToken(): string {
  return `dfw_${randomBytes(32).toString("hex")}`;
}

export interface Device {
  id: string;
  account_id: string;
  user_id: string;
  device_name: string;
}

const SEEN_EVERY_MS = 5 * 60 * 1000;

/**
 * The device behind `Authorization: Bearer dfw_…`, or null. The device
 * must not be revoked and its user must still be in the same account.
 */
export async function deviceFromRequest(admin: SupabaseClient, request: Request): Promise<Device | null> {
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer (dfw_[0-9a-f]{64})$/.exec(header.trim());
  if (!m) return null;
  const { data, error } = await admin
    .from("workspace_devices")
    .select("id, account_id, user_id, device_name, last_seen_at, revoked_at")
    .eq("token_hash", sha256(m[1]))
    .maybeSingle();
  if (error) throw new Error(`load device: ${error.message}`);
  if (!data || data.revoked_at) return null;

  const { data: profile, error: pErr } = await admin
    .from("profiles")
    .select("account_id")
    .eq("user_id", data.user_id)
    .maybeSingle();
  if (pErr) throw new Error(`load profile: ${pErr.message}`);
  if (!profile || profile.account_id !== data.account_id) return null;

  // Last seen, and the app version it reports (0.1.10+), at most every 5 minutes.
  const last = data.last_seen_at ? Date.parse(data.last_seen_at) : 0;
  if (Date.now() - last > SEEN_EVERY_MS) {
    const seen = { last_seen_at: new Date().toISOString() };
    const version = parseAppVersion(request.headers.get(APP_VERSION_HEADER));
    let { error: upErr } = await admin
      .from("workspace_devices")
      .update(version ? { ...seen, app_version: version } : seen)
      .eq("id", data.id);
    // Before migration 096 there's no app_version column: keep last seen working.
    if (upErr && version && isWorkspaceSchemaMissing(upErr)) {
      ({ error: upErr } = await admin.from("workspace_devices").update(seen).eq("id", data.id));
    }
    if (upErr) console.error("[workspace] last_seen update failed:", upErr.message);
  }
  return { id: data.id, account_id: data.account_id, user_id: data.user_id, device_name: data.device_name };
}

type PgError = { code?: string; message?: string } | null | undefined;

/** Migration 087 not applied yet. */
export function isWorkspaceSchemaMissing(err: PgError): boolean {
  return !!err?.code && ["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"].includes(err.code);
}
