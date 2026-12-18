/**
 * Compliance calendar: tell the owner and Team Leaders when the nightly run
 * found filings it couldn't give to anyone (docs/work-assignment.md,
 * "Compliance calendar"). Without this, those filings got no task and
 * nobody knew: the count only showed after "Make tasks now".
 *
 * One alert per person per night, in the bell and as a push (task alerts
 * setting). It goes to staff only; clients are never messaged.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { insertNotifications, type NotificationRow } from "@/lib/notifications/insert";
import type { PlanResult } from "./generate";

export type Unassigned = PlanResult["unassigned"][number];

/** How many examples the alert names. */
const EXAMPLES = 3;

/** Pure: the alert text for one account. */
export function unassignedAlert(
  items: readonly Unassigned[],
  names: { client: ReadonlyMap<string, string>; filing: ReadonlyMap<string, string> },
): { title: string; body: string } {
  const n = items.length;
  const examples = items
    .slice(0, EXAMPLES)
    .map((u) => `${names.filing.get(u.compliance_type_id) ?? "Filing"} · ${u.period} for ${names.client.get(u.contact_id) ?? "a client"}`);
  const more = n > EXAMPLES ? ` and ${n - EXAMPLES} more` : "";
  return {
    title: `⚠️ ${n} compliance ${n === 1 ? "filing has" : "filings have"} nobody to do ${n === 1 ? "it" : "them"}`,
    body: `${examples.join("; ")}${more}. No task was made. Set the client's Handled by, or a person on the filing, then press Make tasks now.`,
  };
}

/**
 * Sends the alert to every owner and Team Leader (admin) of each account
 * with unassigned filings. Never throws: an alert must not fail the run.
 * Returns how many alerts were saved.
 */
export async function alertUnassigned(db: SupabaseClient, items: readonly Unassigned[]): Promise<number> {
  if (!items.length) return 0;
  try {
    const byAccount = new Map<string, Unassigned[]>();
    for (const u of items) byAccount.set(u.account_id, [...(byAccount.get(u.account_id) ?? []), u]);

    const contactIds = [...new Set(items.slice(0, 500).map((u) => u.contact_id))];
    const typeIds = [...new Set(items.map((u) => u.compliance_type_id))];
    const [contacts, types, leads] = await Promise.all([
      db.from("contacts").select("id, name").in("id", contactIds),
      db.from("compliance_types").select("id, name").in("id", typeIds),
      db.from("profiles").select("user_id, account_id").in("account_id", [...byAccount.keys()]).in("account_role", ["owner", "admin"]),
    ]);
    const names = {
      client: new Map((contacts.data ?? []).map((c: { id: string; name: string | null }) => [c.id, c.name || "a client"])),
      filing: new Map((types.data ?? []).map((t: { id: string; name: string }) => [t.id, t.name])),
    };

    const rows: NotificationRow[] = [];
    for (const [accountId, list] of byAccount) {
      const { title, body } = unassignedAlert(list, names);
      for (const p of (leads.data ?? []) as { user_id: string; account_id: string }[]) {
        if (p.account_id !== accountId) continue;
        rows.push({
          account_id: accountId,
          user_id: p.user_id,
          type: "task_compliance_unassigned",
          title,
          body,
          link: "/compliance",
          metadata: { count: list.length },
        });
      }
    }
    if (!rows.length) return 0;
    const { error } = await insertNotifications(db, rows);
    if (error) throw error;
    return rows.length;
  } catch (e) {
    console.error("[compliance] unassigned alert failed:", e instanceof Error ? e.message : e);
    return 0;
  }
}
