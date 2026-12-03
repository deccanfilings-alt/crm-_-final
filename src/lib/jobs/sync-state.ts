import { websiteStatusFor, type JobStage } from "./stages";

/**
 * Whether a job agrees with the website (docs/bridge-events.md §12), for
 * the "Synced / Sync failed" badge. Pure: used by the screen and the
 * nightly check.
 */

/** Does the job agree with the website's status for its item? */
export function isInStep(stage: JobStage, websiteStatus: string | null): boolean {
  if (stage === "cancelled") return true; // the website has no cancelled status
  if (websiteStatusFor(stage) === websiteStatus) return true;
  // Website says completed; the CRM is waiting for the acknowledgement.
  return websiteStatus === "completed" && stage === "filed";
}

export type SyncTone = "ok" | "pending" | "error";

export interface SyncState {
  tone: SyncTone;
  label: string;
  detail: string | null;
}

export function jobSyncState(job: {
  stage: JobStage;
  website_item_id: number | null;
  last_website_status: string | null;
  last_synced_at: string | null;
  sync_error: string | null;
}): SyncState | null {
  if (!job.website_item_id) return null; // not a website order item
  if (job.sync_error) {
    const retrying = job.sync_error.startsWith("Retrying");
    return { tone: "error", label: retrying ? "Sync failed (retrying)" : "Sync failed", detail: job.sync_error };
  }
  // Nothing sent from the CRM yet (or the website link isn't on): no badge.
  if (!job.last_synced_at) return null;
  if (isInStep(job.stage, job.last_website_status)) {
    return { tone: "ok", label: "Synced", detail: null };
  }
  return { tone: "pending", label: "Syncing…", detail: null };
}
