// Web push: alerts that reach a person's browser while the CRM is closed.
// docs/notifications.md. Server only (uses the web-push library).
//
// Needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (and optionally VAPID_SUBJECT)
// in the environment. Without them, or before migration 104, nothing is sent
// and alerts still show while a CRM tab is open.
import type { SupabaseClient } from "@supabase/supabase-js";
import webpush from "web-push";

import { DEFAULT_PREFERENCES, getPreferences, shouldPopUp } from "./preferences";

export interface PushMessage {
  userId: string;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  /** Same tag = the new notice replaces the old one (one per chat). */
  tag?: string;
}

/** What the service worker (public/sw.js) receives. */
export interface PushPayload {
  title: string;
  body: string;
  link: string;
  tag?: string;
  silent: boolean;
}

let configured: boolean | null = null;

/** The key browsers need to subscribe, or null if push isn't set up. */
export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY?.trim() || null;
}

function ready(): boolean {
  if (configured !== null) return configured;
  const pub = vapidPublicKey();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return (configured = false);
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT?.trim() || "https://crm.deccanfilings.com", pub, priv);
    configured = true;
  } catch (e) {
    console.error("[push] keys not usable:", e instanceof Error ? e.message : e);
    configured = false;
  }
  return configured;
}

/** Only for tests. */
export function resetPushConfigForTests() {
  configured = null;
}

/** Links must stay inside the CRM. */
function safeLink(link?: string | null): string {
  return link && link.startsWith("/") && !link.startsWith("//") ? link : "/dashboard";
}

/**
 * Send push notices to every browser each person turned alerts on in.
 * Respects their alert settings (team chat / tasks off, quiet hours, sound).
 * Browsers that have gone away are forgotten. Never throws; returns how many
 * notices were sent.
 */
export async function sendPush(db: SupabaseClient, messages: PushMessage[], now = new Date()): Promise<number> {
  try {
    if (messages.length === 0 || !ready()) return 0;
    const userIds = [...new Set(messages.map((m) => m.userId))];
    const prefs = await getPreferences(db, userIds);
    const wanted = messages.filter((m) => shouldPopUp(prefs.get(m.userId) ?? DEFAULT_PREFERENCES, m.type, now));
    if (wanted.length === 0) return 0;

    const { data: subs, error } = await db
      .from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth")
      .in("user_id", [...new Set(wanted.map((m) => m.userId))]);
    if (error) {
      // Before migration 104 the table doesn't exist: nothing to send to.
      if (!["42P01", "PGRST205"].includes(error.code ?? "")) console.error("[push] browsers not loaded:", error.message);
      return 0;
    }
    if (!subs?.length) return 0;

    const gone: string[] = [];
    let sent = 0;
    await Promise.all(
      wanted.flatMap((m) => {
        const payload: PushPayload = {
          title: m.title,
          body: (m.body ?? "").slice(0, 300),
          link: safeLink(m.link),
          ...(m.tag ? { tag: m.tag } : {}),
          silent: !(prefs.get(m.userId) ?? DEFAULT_PREFERENCES).sound,
        };
        return subs
          .filter((s) => s.user_id === m.userId)
          .map(async (s) => {
            try {
              await webpush.sendNotification(
                { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                JSON.stringify(payload),
                { TTL: 60 * 60, urgency: "high" },
              );
              sent++;
            } catch (e) {
              const status = (e as { statusCode?: number }).statusCode;
              // 404 / 410: the browser unsubscribed or the address expired.
              if (status === 404 || status === 410) gone.push(s.id);
              else console.error("[push] not delivered:", status ?? (e instanceof Error ? e.message : e));
            }
          });
      }),
    );
    if (gone.length) await db.from("push_subscriptions").delete().in("id", gone);
    return sent;
  } catch (e) {
    console.error("[push] failed:", e instanceof Error ? e.message : e);
    return 0;
  }
}
