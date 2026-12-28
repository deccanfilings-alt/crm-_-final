/**
 * Server side of src/lib/compliance/conflicts.ts: checks a client's filings
 * in the database before more are added or one is switched back on.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { describeConflict, findConflict } from "./conflicts";
import { isMissingSchema } from "./generate";

export type TypeCode = { id: string; code: string; name: string };

/**
 * A message if adding `adding` to any of these clients would give one of them
 * two filings that can't go together (src/lib/compliance/conflicts.ts),
 * counting the active filings they already have for the same GSTIN
 * (migration 109; '' = the main one). Null if all is well.
 */
export async function findClientConflicts(
  db: SupabaseClient,
  accountId: string,
  contactIds: string[],
  adding: TypeCode[],
  /** A filing link to leave out (the one being switched back on). */
  exceptLinkId?: string,
  /** The GSTIN the new filings are for ('' = the main one). */
  gstin = "",
): Promise<string | null> {
  const codes = new Map<string, Set<string>>(contactIds.map((c) => [c, new Set(adding.map((t) => t.code))]));
  const names = new Map(adding.map((t) => [t.code, t.name]));
  for (let i = 0; i < contactIds.length; i += 200) {
    const part = contactIds.slice(i, i + 200);
    const query = (fields: string) => db.from("client_compliances").select(fields).eq("account_id", accountId).eq("active", true).in("contact_id", part);
    let res = await query("id, contact_id, gstin, type:compliance_types(code, name)");
    // Before migration 109 there is no GSTIN: every filing is the main one.
    if (res.error && isMissingSchema(res.error)) res = await query("id, contact_id, type:compliance_types(code, name)");
    if (res.error) throw res.error;
    for (const r of (res.data ?? []) as unknown as { id: string; contact_id: string; gstin?: string | null; type: { code: string; name: string } | null }[]) {
      if (!r.type || r.id === exceptLinkId || (r.gstin ?? "") !== gstin) continue;
      codes.get(r.contact_id)?.add(r.type.code);
      names.set(r.type.code, r.type.name);
    }
  }
  const bad: { contact: string; pair: [string, string] }[] = [];
  for (const [contact, set] of codes) {
    const pair = findConflict(set);
    if (pair) bad.push({ contact, pair });
  }
  if (!bad.length) return null;
  const { data: people } = await db.from("contacts").select("id, name").in("id", bad.slice(0, 3).map((b) => b.contact));
  const who = new Map((people ?? []).map((p: { id: string; name: string | null }) => [p.id, p.name || "A client"]));
  const first = bad[0];
  const more = bad.length > 1 ? ` (${bad.length} clients in all, also ${bad.slice(1, 3).map((b) => who.get(b.contact) ?? "a client").join(", ")})` : "";
  return `${who.get(first.contact) ?? "This client"}${gstin ? ` (GSTIN ${gstin})` : ""} would have both ${describeConflict(first.pair, names)}${more}. A client files these either monthly or quarterly: pause or remove one first. Nothing was added.`;
}
