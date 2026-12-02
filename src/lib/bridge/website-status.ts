import type { JobStage } from "@/lib/jobs/stages";
import type { WebsiteStatus } from "./events";

/**
 * What a website item status change does to a CRM job
 * (docs/bridge-events.md §4.3).
 *
 *   placed       -> new
 *   rejected     -> awaiting_client (with a reason)
 *   in_progress  -> preparing, unless already preparing / review / filed
 *   completed    -> filed (if earlier) + a task to upload the
 *                   acknowledgement; only the acknowledgement closes a job
 *
 * Closed and cancelled jobs are never changed.
 */
export interface WebsiteStatusEffect {
  /** Stage to move to, or null to leave the stage alone. */
  to: JobStage | null;
  /** Reason to store (awaiting_client only). */
  reason: string | null;
  /** Create the "upload the acknowledgement" task. */
  ackTask: boolean;
}

export const DEFAULT_REJECT_REASON = "Action required on the website";

const LATER_THAN_PREPARING: readonly JobStage[] = ["preparing", "review", "filed"];
const BEFORE_FILED: readonly JobStage[] = ["new", "awaiting_client", "docs_received", "preparing", "review"];

export function websiteStatusEffect(
  current: JobStage,
  status: WebsiteStatus,
  reason: string | null,
): WebsiteStatusEffect {
  const none = { to: null, reason: null, ackTask: false };
  if (current === "closed" || current === "cancelled") return none;

  switch (status) {
    case "placed":
      return current === "new" ? none : { to: "new", reason: null, ackTask: false };
    case "rejected":
      return { to: "awaiting_client", reason: reason?.trim() || DEFAULT_REJECT_REASON, ackTask: false };
    case "in_progress":
      return LATER_THAN_PREPARING.includes(current) ? none : { to: "preparing", reason: null, ackTask: false };
    case "completed":
      return { to: BEFORE_FILED.includes(current) ? "filed" : null, reason: null, ackTask: true };
  }
}
