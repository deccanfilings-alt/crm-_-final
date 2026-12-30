// Each person's alert settings (notification_preferences, migration 103).
// Missing row, or the table not created yet = everything on, sound on,
// no quiet hours.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ClientAlertReason } from "./client-message";

export interface AlertPreferences {
  client_my_chats: boolean;
  client_my_clients: boolean;
  client_unassigned: boolean;
  team_chat: boolean;
  tasks: boolean;
  sound: boolean;
  /** "HH:MM" India time, both set or both null. */
  quiet_from: string | null;
  quiet_to: string | null;
}

export const DEFAULT_PREFERENCES: AlertPreferences = {
  client_my_chats: true,
  client_my_clients: true,
  client_unassigned: true,
  team_chat: true,
  tasks: true,
  sound: true,
  quiet_from: null,
  quiet_to: null,
};

export const PREFERENCE_FLAGS = ["client_my_chats", "client_my_clients", "client_unassigned", "team_chat", "tasks", "sound"] as const;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A request body checked into settings; error text for bad input. */
export function parsePreferences(body: unknown): { ok: true; value: AlertPreferences } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Send the settings as an object" };
  const o = body as Record<string, unknown>;
  const out: AlertPreferences = { ...DEFAULT_PREFERENCES };
  for (const k of PREFERENCE_FLAGS) {
    if (o[k] === undefined) continue;
    if (typeof o[k] !== "boolean") return { ok: false, error: `${k} must be true or false` };
    out[k] = o[k] as boolean;
  }
  const time = (v: unknown) => (v === null || v === undefined || v === "" ? null : typeof v === "string" ? v.slice(0, 5) : "bad");
  const from = time(o.quiet_from);
  const to = time(o.quiet_to);
  if ((from && !TIME_RE.test(from)) || (to && !TIME_RE.test(to))) return { ok: false, error: "Quiet hours must be HH:MM" };
  if (!!from !== !!to) return { ok: false, error: "Set both quiet-hours times, or neither" };
  if (from && from === to) return { ok: false, error: "Quiet hours can't start and end at the same time" };
  out.quiet_from = from;
  out.quiet_to = to;
  return { ok: true, value: out };
}

export function fromRow(row: Record<string, unknown> | null | undefined): AlertPreferences {
  if (!row) return { ...DEFAULT_PREFERENCES };
  const out: AlertPreferences = { ...DEFAULT_PREFERENCES };
  for (const k of PREFERENCE_FLAGS) if (typeof row[k] === "boolean") out[k] = row[k] as boolean;
  const t = (v: unknown) => (typeof v === "string" && v.length >= 5 ? v.slice(0, 5) : null);
  out.quiet_from = t(row.quiet_from);
  out.quiet_to = t(row.quiet_to);
  if (!out.quiet_from || !out.quiet_to) out.quiet_from = out.quiet_to = null;
  return out;
}

export function wantsClientAlert(p: AlertPreferences | undefined, reason: ClientAlertReason): boolean {
  const prefs = p ?? DEFAULT_PREFERENCES;
  if (reason === "my_chat") return prefs.client_my_chats;
  if (reason === "my_client") return prefs.client_my_clients;
  return prefs.client_unassigned;
}

/** Is "HH:MM" (India time) inside quiet hours? Handles overnight ranges like 21:00–08:00. */
export function inQuietHours(p: Pick<AlertPreferences, "quiet_from" | "quiet_to">, nowHHMM: string): boolean {
  if (!p.quiet_from || !p.quiet_to) return false;
  return p.quiet_from < p.quiet_to
    ? nowHHMM >= p.quiet_from && nowHHMM < p.quiet_to
    : nowHHMM >= p.quiet_from || nowHHMM < p.quiet_to;
}

/** India time now as "HH:MM". */
export function indiaHHMM(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 16);
}

/** Should a pop-up / sound be shown for this kind of alert? (The bell always gets it.) */
export function shouldPopUp(p: AlertPreferences, type: string, now = new Date()): boolean {
  if (inQuietHours(p, indiaHHMM(now))) return false;
  if (type === "team_message" || type === "team_mention" || type === "team_thread" || type === "team_call_started") return p.team_chat;
  if (type.startsWith("task") || type === "job_assigned") return p.tasks;
  return true;
}

/** Settings for these people (defaults for anyone without a row, or before migration 103). */
export async function getPreferences(db: SupabaseClient, userIds: string[]): Promise<Map<string, AlertPreferences>> {
  const out = new Map<string, AlertPreferences>();
  if (userIds.length === 0) return out;
  const { data, error } = await db.from("notification_preferences").select("*").in("user_id", userIds);
  if (error) {
    if (!["42P01", "PGRST205", "42703"].includes(error.code ?? "")) console.warn("[alerts] settings not read:", error.message);
    return out;
  }
  for (const row of (data ?? []) as Array<Record<string, unknown>>) out.set(String(row.user_id), fromRow(row));
  return out;
}
