import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Extra lines in a task's history (`action_item_events`, migration 060).
 *
 * The database trigger already logs created / status / assignee / due /
 * priority / title changes. These rows add the *why* for things the
 * trigger can't know: created from a website order, completed because the
 * client uploaded documents, a comment, and so on.
 *
 * History is never allowed to break the action that caused it: errors are
 * logged and returned, never thrown. Write with the service-role client
 * (the table has no insert policy for signed-in users).
 *
 * Replaces the old writes to `action_item_history`, a table that never
 * existed on production.
 */

export type TaskEventName =
  | "comment_added"
  | "created_from_order"
  | "created_from_quotation_followup"
  | "created_from_recurrence"
  | "completed_by_document_upload"
  /** The task's job was closed / cancelled (src/lib/jobs/follow-up.ts). */
  | "completed_with_job"
  | "cancelled_with_job"
  /** Why the due date moved: from_value = reason code, to_value = note (src/lib/due-change.ts). */
  | "due_reason"
  /** Tasks -> Team -> Audit: a Team Leader/owner ticked or cleared "Audited" (migration 099). */
  | "audited"
  | "audit_cleared";

export interface TaskEventRow {
  action_item_id: string;
  account_id: string;
  actor_id: string | null;
  event: TaskEventName;
  from_value?: string | null;
  /** Short, human-readable detail shown in the task's history. */
  to_value?: string | null;
}

const MAX_VALUE = 200;

export async function logTaskEvents(admin: SupabaseClient, rows: TaskEventRow[]): Promise<string | null> {
  if (rows.length === 0) return null;
  const clean = rows.map((r) => ({
    action_item_id: r.action_item_id,
    account_id: r.account_id,
    actor_id: r.actor_id,
    event: r.event,
    from_value: r.from_value ? r.from_value.slice(0, MAX_VALUE) : null,
    to_value: r.to_value ? r.to_value.slice(0, MAX_VALUE) : null,
  }));
  try {
    const { error } = await admin.from("action_item_events").insert(clean);
    if (error) {
      console.error("[task-events] could not write history:", error.message);
      return error.message;
    }
    return null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[task-events] could not write history:", msg);
    return msg;
  }
}
