/**
 * What follows when a job finishes or changes hands (docs/work-assignment.md,
 * "Jobs and their tasks"):
 *   - a job closed: its open tasks are completed;
 *   - a job cancelled: its open tasks are cancelled;
 *   each logged in the task's history.
 *   - a job given to someone (by a person or automatically from a website
 *     order): they get a notification, unless they gave it to themselves.
 *
 * Never throws: the job change already happened. Errors are logged and
 * returned. Use the service-role client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logTaskEvents } from "@/lib/tasks/events";
import { insertNotifications } from "@/lib/notifications/insert";

const OPEN_TASK = ["todo", "in_progress", "review"];

export async function finishJobTasks(
  admin: SupabaseClient,
  args: {
    accountId: string;
    jobIds: string[];
    outcome: "closed" | "cancelled";
    actorId: string | null;
    /** Shown in the task history, e.g. the job's service. */
    label?: string | null;
  },
): Promise<{ count: number; error: string | null }> {
  if (args.jobIds.length === 0) return { count: 0, error: null };
  const now = new Date().toISOString();
  const update =
    args.outcome === "closed"
      ? { status: "completed", completed_at: now, updated_at: now }
      : { status: "cancelled", cancelled_at: now, cancel_reason: "The job was cancelled", updated_at: now };
  try {
    const { data, error } = await admin
      .from("action_items")
      .update(update)
      .eq("account_id", args.accountId)
      .in("job_id", args.jobIds)
      .in("status", OPEN_TASK)
      .select("id");
    if (error) {
      console.error("[jobs] could not finish the job's tasks:", error.message);
      return { count: 0, error: error.message };
    }
    const rows = (data ?? []) as Array<{ id: string }>;
    await logTaskEvents(
      admin,
      rows.map((t) => ({
        action_item_id: t.id,
        account_id: args.accountId,
        actor_id: args.actorId,
        event: args.outcome === "closed" ? ("completed_with_job" as const) : ("cancelled_with_job" as const),
        to_value: args.label ?? null,
      })),
    );
    return { count: rows.length, error: null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[jobs] could not finish the job's tasks:", msg);
    return { count: 0, error: msg };
  }
}

export interface JobAssignedNotice {
  jobId: string;
  assigneeId: string;
  service: string;
  client?: string | null;
  /** Who gave it; null when automatic (a website order). */
  actorId: string | null;
  actorName?: string | null;
}

export async function notifyJobsAssigned(
  admin: SupabaseClient,
  accountId: string,
  notices: JobAssignedNotice[],
): Promise<string | null> {
  const rows = notices
    .filter((n) => n.assigneeId && n.assigneeId !== n.actorId)
    .map((n) => ({
      account_id: accountId,
      user_id: n.assigneeId,
      type: "job_assigned",
      title: `New job: ${n.service}`.slice(0, 200),
      body: [
        n.client ? `Client: ${n.client}` : null,
        n.actorId ? `Assigned by ${n.actorName || "a teammate"}` : "Assigned to you automatically: you handle this client",
      ]
        .filter(Boolean)
        .join(" • ")
        .slice(0, 500),
      link: `/jobs?job=${n.jobId}`,
      read: false,
      created_at: new Date().toISOString(),
    }));
  if (rows.length === 0) return null;
  try {
    const { error } = await insertNotifications(admin, rows);
    if (error) console.error("[jobs] could not send the assignment notice:", error.message);
    return error?.message ?? null;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[jobs] could not send the assignment notice:", msg);
    return msg;
  }
}

/** A person's display name for notices, or null. */
export async function actorName(admin: SupabaseClient, userId: string): Promise<string | null> {
  try {
    const { data } = await admin.from("profiles").select("full_name").eq("user_id", userId).maybeSingle();
    return (data as { full_name?: string | null } | null)?.full_name ?? null;
  } catch {
    return null;
  }
}
