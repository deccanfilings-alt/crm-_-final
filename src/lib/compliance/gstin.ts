/**
 * One client, several GSTINs (migration 109). A filing link and its tasks
 * carry the GSTIN they are for; '' means the client's only / main one, which
 * is how every link made before 109 reads.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** 2-digit state code + 13 letters/digits (the database checks the same). */
export const GSTIN_RE = /^[0-9]{2}[A-Z0-9]{13}$/;

/** "36abcde1234f1z5 " -> "36ABCDE1234F1Z5"; blank -> ""; not a GSTIN -> null. */
export function cleanGstin(v: unknown): string | null {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, "").toUpperCase();
  if (!s) return "";
  return GSTIN_RE.test(s) ? s : null;
}

/** Business name as stored: trimmed, at most 200 characters, blank -> null. */
export function cleanBusinessName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim().slice(0, 200);
  return s || null;
}

/** What a task or row says after the filing: the business name, else the GSTIN. "" for the main one. */
export function registrationLabel(gstin: string | null | undefined, business: string | null | undefined): string {
  if (!gstin) return "";
  return business?.trim() ? business.trim().slice(0, 60) : gstin;
}

/** Key of one filing link: client, filing and GSTIN. */
export const linkKey = (contactId: string, typeId: string, gstin: string | null | undefined) => `${contactId}|${typeId}|${gstin ?? ""}`;

/** Is migration 109 in? (client_compliances.gstin exists.) */
export async function gstinReady(db: SupabaseClient): Promise<boolean> {
  const { error } = await db.from("client_compliances").select("gstin").limit(1);
  return !error;
}

export const NEEDS_109 = "Several GSTINs per client switch on after one database update (migration 109).";
