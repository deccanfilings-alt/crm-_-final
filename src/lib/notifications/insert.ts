// Every alert for staff goes through here: it saves the alert (the bell
// and the open CRM tab pick it up) and sends it to the person's browsers
// as a web push (src/lib/notifications/push.ts). docs/notifications.md.
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { sendPush, vapidPublicKey } from "./push";

export interface NotificationRow {
  user_id: string;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  [key: string]: unknown;
}

/**
 * Same as `db.from("notifications").insert(rows)` (same result), plus a
 * web push once the rows are saved. The push is sent in the background
 * with the service role, so it works whichever client `db` is.
 */
export async function insertNotifications(
  db: SupabaseClient,
  rows: NotificationRow | NotificationRow[],
) {
  const list = Array.isArray(rows) ? rows : [rows];
  const result = await db.from("notifications").insert(rows);
  if (!result.error && list.length > 0) void pushRows(list);
  return result;
}

/** Background push; a failure here must never affect the saved alert. */
async function pushRows(list: NotificationRow[]) {
  try {
    if (!vapidPublicKey()) return;
    await sendPush(
      supabaseAdmin(),
      list.map((r) => ({ userId: r.user_id, type: r.type, title: r.title, body: r.body, link: r.link })),
    );
  } catch (e) {
    console.error("[push] failed:", e instanceof Error ? e.message : e);
  }
}
