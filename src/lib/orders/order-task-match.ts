/**
 * Matching website order references to CRM tasks created by
 * /api/webhooks/orders, without building a PostgREST filter string
 * from request data.
 *
 * Tasks from that webhook are written as
 *   title:       "Action Required: Order #<ref> - <service>"
 *   description: "... Order ID: <ref>"
 * so a task belongs to an order when its description has the exact line
 * "Order ID: <ref>" or its title has "#<ref>" as a whole token.
 * Substring matches ("#12" inside "#123") don't count.
 */

/** Longest order id / number we accept from the website. */
export const MAX_ORDER_REF_LENGTH = 64;

// Order ids/numbers are short alphanumeric strings like "DF-2026-0012".
const ORDER_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

/**
 * Normalise a website order id / number. Returns null when it isn't a
 * plausible reference (wrong type, empty, too long, odd characters).
 */
export function normalizeOrderRef(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  const ref = value.trim();
  if (!ref || ref.length > MAX_ORDER_REF_LENGTH) return null;
  return ORDER_REF_RE.test(ref) ? ref : null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `task` was created for one of `refs`. */
export function taskMatchesOrderRefs(
  task: { title?: string | null; description?: string | null },
  refs: readonly string[],
): boolean {
  const title = task.title ?? "";
  const description = task.description ?? "";
  return refs.some((ref) => {
    const r = escapeRegExp(ref);
    const inDescription = new RegExp(`(^|\\n)Order ID: ${r}\\s*($|\\n)`).test(description);
    const inTitle = new RegExp(`#${r}(?![A-Za-z0-9._:/-])`).test(title);
    return inDescription || inTitle;
  });
}
