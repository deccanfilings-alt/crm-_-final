/**
 * Changing a due date needs a reason (docs/work-assignment.md, "Due date changes").
 * Used by tasks (PATCH /api/action-items/:id) and jobs (PATCH /api/jobs/:id).
 *
 * A reason is needed when a date that was already set moves to another date
 * or is cleared. Setting the first date needs none, and neither does changing
 * only a task's time on the same day.
 */

export const DUE_CHANGE_REASONS = [
  { value: "client_delay", label: "Client delay" },
  { value: "documents_pending", label: "Documents pending" },
  { value: "portal_issue", label: "Portal issue" },
  { value: "workload", label: "Workload" },
  /** A government extension (Tasks -> Compliance calendar). */
  { value: "govt_extension", label: "Govt extension" },
  { value: "other", label: "Other" },
] as const;

export type DueChangeReason = (typeof DUE_CHANGE_REASONS)[number]["value"];

export const MAX_DUE_NOTE = 200;

export function dueReasonLabel(value: string | null | undefined): string {
  return DUE_CHANGE_REASONS.find((r) => r.value === value)?.label ?? (value || "No reason");
}

/** True when moving `from` to `to` needs a reason. */
export function needsDueReason(from: string | null | undefined, to: string | null | undefined): boolean {
  return !!from && (to ?? null) !== from;
}

export interface DueChange {
  reason: DueChangeReason;
  note: string | null;
}

/** Reads `due_reason` and `due_note` from a request body. */
export function parseDueChange(reason: unknown, note: unknown): DueChange | { error: string } {
  if (typeof reason !== "string" || !DUE_CHANGE_REASONS.some((r) => r.value === reason)) {
    return { error: "Pick a reason for changing the due date" };
  }
  if (note !== undefined && note !== null && typeof note !== "string") {
    return { error: "The note must be text" };
  }
  const clean = typeof note === "string" ? note.trim().slice(0, MAX_DUE_NOTE) || null : null;
  if (reason === "other" && !clean) return { error: "Add a note when the reason is Other" };
  return { reason: reason as DueChangeReason, note: clean };
}

/** One line for history: `Client delay: "waiting for Form 16"`. */
export function describeDueReason(reason: string | null | undefined, note: string | null | undefined): string {
  return `${dueReasonLabel(reason)}${note ? `: "${note}"` : ""}`;
}
