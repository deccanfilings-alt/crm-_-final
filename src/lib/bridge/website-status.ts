import type { JobStage } from "@/lib/jobs/stages";
import type { WebsiteStatus } from "./events";

/**
 * What a website item status change does to a CRM job
 * (docs/bridge-events.md §4.3).
 *
 *   placed       -> new
 *   rejected     -> awaiting_client (with a reason)
 *   in_progress  -> preparing, unless already preparing / review / filed
 *   completed    -> closed (11 Dec 2026: the acknowledgement step was
 *                   removed; before, it moved to filed + an "upload the
 *                   acknowledgement" task)
 *
 * Closed and cancelled jobs are never changed.
 */
export interface WebsiteStatusEffect {
  /** Stage to move to, or null to leave the stage alone. */
  to: JobStage | null;
  /** Reason to store (awaiting_client only). */
  reason: string | null;
  /** Create the "upload the acknowledgement" task. Always false since 11 Dec 2026. */
  ackTask: boolean;
}

export const DEFAULT_REJECT_REASON = "Action required on the website";

const LATER_THAN_PREPARING: readonly JobStage[] = ["preparing", "review", "filed"];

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
      return { to: "closed", reason: null, ackTask: false };
  }
}
