/**
 * Offline orders (office, phone, walk-in): jobs that didn't come from the
 * website. jobs.website_order_id is required and unique per item, so an
 * offline job stores "OFF-<receipt or reference>", or "OFF-<yymmdd>-<code>"
 * when none is given. They have no website item id, so they never sync to
 * the website (src/lib/bridge/outbox.ts skips jobs without one), and they
 * get no website link.
 */
import { normalizeOrderRef } from "@/lib/orders/order-task-match";

export const OFFLINE_PREFIX = "OFF-";

export function isOfflineOrder(orderId: string | null | undefined): boolean {
  return !!orderId && orderId.toUpperCase().startsWith(OFFLINE_PREFIX);
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * The stored order id for an offline job. `ref` is the receipt number or
 * other reference typed in (optional); `attempt` > 1 adds "-2", "-3" for more
 * services on the same receipt. Returns null when `ref` isn't usable.
 */
export function offlineOrderId(
  ref: unknown,
  opts: { now?: Date; attempt?: number; random?: () => number } = {},
): string | null {
  const suffix = opts.attempt && opts.attempt > 1 ? `-${opts.attempt}` : "";
  const typed = typeof ref === "string" ? ref.trim().replace(/^OFF-/i, "") : "";
  if (typed) {
    const clean = normalizeOrderRef(typed.replace(/\s+/g, "-"));
    if (!clean) return null;
    const id = `${OFFLINE_PREFIX}${clean}`.slice(0, 64 - suffix.length);
    return `${id}${suffix}`;
  }
  const now = opts.now ?? new Date();
  const ist = new Date(now.getTime() + 5.5 * 3600_000).toISOString(); // India date
  const day = `${ist.slice(2, 4)}${ist.slice(5, 7)}${ist.slice(8, 10)}`;
  const rnd = opts.random ?? Math.random;
  let code = "";
  for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(rnd() * CODE_CHARS.length)];
  return `${OFFLINE_PREFIX}${day}-${code}${suffix}`;
}

/** "Offline · 1234" for OFF-1234. */
export function offlineLabel(orderId: string): string {
  return `Offline · ${orderId.slice(OFFLINE_PREFIX.length)}`;
}
