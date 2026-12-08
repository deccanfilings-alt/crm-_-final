/**
 * "Handled by": the staff member who looks after a client (migration 092).
 *
 * The rule: a client's new work (website jobs, recurring tasks, new jobs
 * and tasks made without an assignee) goes to the person who handles
 * them. A client nobody handles yet goes to the front office's
 * "To assign" list; the first person their work is assigned to becomes
 * the one who handles them.
 *
 * Every helper here tolerates migration 092 not being applied yet (the
 * code deploys first): reads return null and writes do nothing.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const CONTACT_SOURCES = ["ads", "referral", "website", "existing", "walk_in", "other"] as const;
export type ContactSource = (typeof CONTACT_SOURCES)[number];

export const CONTACT_SOURCE_LABELS: Record<ContactSource, string> = {
  ads: "Ads",
  referral: "Referral",
  website: "Website",
  existing: "Existing client",
  walk_in: "Walk-in / call",
  other: "Other",
};

export function isContactSource(v: unknown): v is ContactSource {
  return typeof v === "string" && (CONTACT_SOURCES as readonly string[]).includes(v);
}

/** New-client sources: these land in the front office's "To assign" list. */
export const NEW_CLIENT_SOURCES: readonly ContactSource[] = ["ads", "referral", "website", "walk_in", "other"];

type Db = SupabaseClient;

/** Who handles this client, or null (none yet, unknown client, or before 092). */
export async function getHandledBy(db: Db, accountId: string, contactId: string | null | undefined): Promise<string | null> {
  if (!contactId) return null;
  const { data, error } = await db
    .from("contacts")
    .select("handled_by")
    .eq("id", contactId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error || !data) return null;
  return ((data as { handled_by?: string | null }).handled_by ?? null) || null;
}

/**
 * Make `userId` the person who handles the client, only if nobody does yet.
 * Never overwrites an existing choice. Returns true if it set it.
 */
export async function claimClientIfUnhandled(
  db: Db,
  accountId: string,
  contactId: string | null | undefined,
  userId: string | null | undefined,
): Promise<boolean> {
  if (!contactId || !userId) return false;
  const { data, error } = await db
    .from("contacts")
    .update({ handled_by: userId, updated_at: new Date().toISOString() })
    .eq("id", contactId)
    .eq("account_id", accountId)
    .is("handled_by", null)
    .select("id");
  return !error && Array.isArray(data) && data.length > 0;
}

/** Record where a client came from, only if not recorded yet. */
export async function setSourceIfUnknown(db: Db, accountId: string, contactId: string, source: ContactSource): Promise<void> {
  await db.from("contacts").update({ source }).eq("id", contactId).eq("account_id", accountId).is("source", null);
}

/**
 * Who a client's new WhatsApp chat goes to: the person who handles them,
 * if they are still in the account. Null for unknown clients, clients
 * nobody handles, and handlers who have left (the chat stays unassigned).
 */
export async function chatOwnerFor(db: Db, accountId: string, contactId: string | null | undefined): Promise<string | null> {
  const handler = await getHandledBy(db, accountId, contactId);
  if (!handler) return null;
  const { data, error } = await db
    .from("profiles")
    .select("user_id")
    .eq("user_id", handler)
    .eq("account_id", accountId)
    .maybeSingle();
  return !error && data ? handler : null;
}
