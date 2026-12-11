/**
 * Job stages and how they map to the website's order-item statuses.
 * The one place this mapping lives in the CRM (bridge plan §1.1); the
 * website keeps its own copy in server/integrations/crm/statusMap.ts.
 */

export const JOB_STAGES = [
  "new",
  "awaiting_client",
  "docs_received",
  "preparing",
  "review",
  "filed",
  "closed",
  "cancelled",
] as const;

export type JobStage = (typeof JOB_STAGES)[number];

/** Statuses the website understands for an order item. */
export type WebsiteItemStatus = "placed" | "in_progress" | "completed" | "rejected";

export interface StageInfo {
  label: string;
  /** Short explanation for tooltips and the drawer. */
  hint: string;
  /** Status sent to the website; null = not sent (website has no equivalent). */
  websiteStatus: WebsiteItemStatus | null;
  /** Tailwind classes for the stage chip. */
  tone: string;
}

export const STAGE_INFO: Record<JobStage, StageInfo> = {
  new: {
    label: "New",
    hint: "Paid, not started",
    websiteStatus: "placed",
    tone: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  awaiting_client: {
    label: "Awaiting client",
    hint: "Waiting for documents or information from the client",
    websiteStatus: "rejected", // shown to the client as "Action Required"
    tone: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  docs_received: {
    label: "Docs received",
    hint: "Client sent everything",
    websiteStatus: "in_progress",
    tone: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  preparing: {
    label: "Preparing",
    hint: "Staff preparing the filing (Tally / Winman)",
    websiteStatus: "in_progress",
    tone: "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  },
  review: {
    label: "Review",
    hint: "Team Leader reviewing",
    websiteStatus: "in_progress",
    tone: "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300",
  },
  filed: {
    label: "Filed",
    hint: "Submitted on the government portal",
    websiteStatus: "in_progress",
    tone: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  },
  closed: {
    label: "Closed",
    hint: "Work done",
    websiteStatus: "completed",
    tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  cancelled: {
    label: "Cancelled",
    hint: "Cancelled or refunded",
    websiteStatus: null,
    tone: "border-muted-foreground/30 bg-muted text-muted-foreground",
  },
};

/** Stages that count as finished (not overdue, not in "open" counts). */
export const FINISHED_STAGES: readonly JobStage[] = ["closed", "cancelled"];

export const MAX_STAGE_REASON_LENGTH = 500;

export function isJobStage(value: unknown): value is JobStage {
  return typeof value === "string" && (JOB_STAGES as readonly string[]).includes(value);
}

export function websiteStatusFor(stage: JobStage): WebsiteItemStatus | null {
  return STAGE_INFO[stage].websiteStatus;
}

export type StageChangeCheck =
  | { ok: true; reason: string | null; ackWaived?: string }
  | { ok: false; error: string };

export const MAX_ACK_WAIVER_LENGTH = 500;

/**
 * Recorded on a job closed with no acknowledgement file (11 Dec 2026: the
 * acknowledgement step was removed; closing needs nothing). The database
 * still wants a file or a reason on a closed job (094), so this fills it.
 */
export const NO_ACK_NEEDED = "Closed without an acknowledgement (not needed)";
/** Same, when the website marked the order completed. */
export const NO_ACK_WEBSITE = "Marked completed on the website";

/**
 * Rules for moving a job to `to`:
 *   - `closed` needs nothing (11 Dec 2026). With no acknowledgement file,
 *     `ackWaived` is the reason to record: the one given, or NO_ACK_NEEDED;
 *   - `awaiting_client` needs a short reason, which the client sees;
 *   - moving to the stage it's already in is rejected (nothing to do).
 * Any other move is allowed, including re-opening a closed job, so
 * staff can correct mistakes. Returns the cleaned reason.
 */
export function checkStageChange(args: {
  from: JobStage;
  to: unknown;
  hasAcknowledgement: boolean;
  reason?: unknown;
  /** Why the job can close without an acknowledgement (migration 094). */
  closeWithoutAck?: unknown;
}): StageChangeCheck {
  const { from, to, hasAcknowledgement } = args;
  if (!isJobStage(to)) return { ok: false, error: "Unknown stage" };
  if (to === from) return { ok: false, error: `The job is already in ${STAGE_INFO[to].label}` };

  if (to === "closed" && !hasAcknowledgement) {
    if (args.closeWithoutAck === undefined || args.closeWithoutAck === null) {
      return { ok: true, reason: null, ackWaived: NO_ACK_NEEDED };
    }
    const why = typeof args.closeWithoutAck === "string" ? args.closeWithoutAck.replace(/\s+/g, " ").trim() : "";
    if (!why) return { ok: true, reason: null, ackWaived: NO_ACK_NEEDED };
    if (why.length > MAX_ACK_WAIVER_LENGTH) {
      return { ok: false, error: `Keep the reason under ${MAX_ACK_WAIVER_LENGTH} characters` };
    }
    return { ok: true, reason: null, ackWaived: why };
  }

  if (to === "awaiting_client") {
    const reason = typeof args.reason === "string" ? args.reason.replace(/\s+/g, " ").trim() : "";
    if (!reason) {
      return { ok: false, error: "Say what you need from the client (they will see this)" };
    }
    if (reason.length > MAX_STAGE_REASON_LENGTH) {
      return { ok: false, error: `Keep the reason under ${MAX_STAGE_REASON_LENGTH} characters` };
    }
    return { ok: true, reason };
  }

  return { ok: true, reason: null };
}

/** A job is overdue when its due date has passed and it isn't finished. */
export function isJobOverdue(
  job: { stage: JobStage; due_date: string | null },
  todayIso: string,
): boolean {
  return !!job.due_date && job.due_date < todayIso && !FINISHED_STAGES.includes(job.stage);
}
